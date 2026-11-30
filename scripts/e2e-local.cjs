const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdir } = require("node:fs/promises");
const net = require("node:net");
const { createRequire } = require("node:module");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const WEB = path.join(ROOT, "apps/web");
const requireWeb = createRequire(path.join(WEB, "package.json"));
const { chromium } = requireWeb("playwright-core");
let RPC_PORT;
let WEB_PORT;
let RPC_URL;
let WEB_URL;
const EVIDENCE_DIR = path.join(ROOT, ".audit/full-functional-audit-2026-11-28");
const DEPLOYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const CREATOR_ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const DONOR_ACCOUNT = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const OTHER_ACCOUNT = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const PREVIEW = process.env.E2E_PREVIEW === "1";
const SMOKE_ONLY = process.env.E2E_SMOKE_ONLY === "1";

const children = [];
let browser;
let outputLog = "";

const start = (command, args, options = {}) => {
  const child = spawn(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  child.stdout.on("data", (chunk) => {
    outputLog += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    outputLog += chunk.toString();
  });
  return child;
};

const stopChildren = async () => {
  for (const child of children.reverse()) {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
    }
  }
  await Promise.all(
    children.map((child) =>
      child.exitCode === null
        ? new Promise((resolve) => child.once("exit", resolve))
        : Promise.resolve(),
    ),
  );
};

const run = async (command, args, options = {}) => {
  const child = spawn(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  if (code !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited ${code}\n${stdout}\n${stderr}`);
  }
  return stdout;
};

const rpc = async (method, params = []) => {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json();
  if (body.error) {
    throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  }
  return body.result;
};

const waitFor = async (predicate, label, timeoutMs = 30000) => {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
};

const waitForRpc = () => waitFor(async () => (await rpc("eth_chainId")) === "0x7a69", "Anvil RPC");

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });

const waitForWeb = () =>
  waitFor(async () => {
    const response = await fetch(WEB_URL);
    return response.ok;
  }, "Vite");

const advanceTime = async (seconds) => {
  await rpc("evm_increaseTime", [seconds]);
  await rpc("evm_mine");
};

const screenshot = async (page, name, fullPage = false) => {
  await page.screenshot({
    path: path.join(EVIDENCE_DIR, `${name}.png`),
    fullPage,
  });
};

const installControlledProvider = ({
  rpcUrl,
  account,
  chainId,
  rejectWrites,
  clipboardDenied,
  alternateAccount,
}) => {
  let activeAccount = account;
  let activeChainId = chainId;
  let rejectWritesEnabled = rejectWrites;
  let failRpc = false;
  let revertWrites = false;
  let campaign = null;
  let switchOnNextAccounts = false;
  let requestId = 0;
  const listeners = new Map();

  const emit = (event, payload) => {
    for (const listener of listeners.get(event) ?? []) {
      listener(payload);
    }
  };
  const providerError = (error) => {
    const failure = new Error(error?.message ?? "The test RPC request failed.");
    if (error?.code !== undefined) {
      failure.code = error.code;
    }
    if (error?.data !== undefined) {
      failure.data = error.data;
    }
    return failure;
  };
  const proxyRpc = async (method, params = []) => {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++requestId,
        method,
        params,
      }),
    });
    const body = await response.json();
    if (body.error) {
      throw providerError(body.error);
    }
    return body.result;
  };
  const setAccount = (nextAccount) => {
    activeAccount = nextAccount;
    emit("accountsChanged", [activeAccount]);
  };
  const setChain = (nextChainId) => {
    activeChainId = Number(nextChainId);
    emit("chainChanged", `0x${activeChainId.toString(16)}`);
  };

  window.__walletSetAccount = setAccount;
  window.__walletSetChain = setChain;
  window.__walletSetRejectWrites = (value) => {
    rejectWritesEnabled = value;
  };
  window.__walletSetFailRpc = (value) => {
    failRpc = value;
  };
  window.__walletSetRevertWrites = (value) => {
    revertWrites = value;
  };
  window.__walletSetCampaign = (value) => {
    campaign = value;
  };
  window.__walletSwitchOnNextAccounts = () => {
    switchOnNextAccounts = true;
  };

  window.ethereum = {
    isMetaMask: true,
    on: (event, listener) => {
      const current = listeners.get(event) ?? [];
      current.push(listener);
      listeners.set(event, current);
    },
    removeListener: (event, listener) => {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((item) => item !== listener),
      );
    },
    request: async ({ method, params = [] }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") {
        if (switchOnNextAccounts) {
          switchOnNextAccounts = false;
          setAccount(alternateAccount);
        }
        return [activeAccount];
      }
      if (method === "eth_chainId") {
        return `0x${activeChainId.toString(16)}`;
      }
      if (method === "net_version") {
        return String(activeChainId);
      }
      if (method === "wallet_switchEthereumChain") {
        setChain(Number.parseInt(params[0]?.chainId ?? "0x0", 16));
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        setChain(Number.parseInt(params[0]?.chainId ?? "0x0", 16));
        return null;
      }
      if (method === "eth_sendTransaction") {
        if (failRpc) {
          const error = new Error("The test RPC is unavailable.");
          error.code = -32000;
          throw error;
        }
        if (rejectWritesEnabled) {
          const error = new Error("The test wallet rejected the request.");
          error.code = 4001;
          throw error;
        }
        const transaction = params[0] ?? {};
        const forwarded = revertWrites
          ? {
              ...transaction,
              from: activeAccount,
              to: campaign,
              data: "0xdeadbeef",
              value: "0x0",
              gas: transaction.gas ?? "0x10000",
            }
          : { ...transaction, from: activeAccount };
        return proxyRpc(method, [forwarded]);
      }
      return proxyRpc(method, params);
    },
  };

  if (clipboardDenied) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("Clipboard permission denied");
        },
      },
    });
  }
};

const newWalletPage = async (
  browser,
  {
    account = CREATOR_ACCOUNT,
    chainId = 31337,
    rejectWrites = false,
    clipboardDenied = false,
    viewport = { width: 1440, height: 1000 },
  } = {},
) => {
  const page = await browser.newPage({ viewport });
  await page.addInitScript(installControlledProvider, {
    rpcUrl: RPC_URL,
    account,
    chainId,
    rejectWrites,
    clipboardDenied,
    alternateAccount: OTHER_ACCOUNT,
  });
  return page;
};

const click = async (page, name, exact = true) => {
  await page.getByRole("button", { name, exact }).click();
};

const waitForConfirmed = async (page) => {
  await page.locator(".transaction-confirmed").waitFor({ timeout: 30000 });
  assert.match(await page.locator(".transaction-confirmed").innerText(), /confirmed/i);
};

const castCall = async (address, signature, args = []) =>
  (
    await run(path.join(process.env.HOME, ".foundry/bin/cast"), [
      "call",
      address,
      signature,
      ...args,
      "--rpc-url",
      RPC_URL,
    ])
  )
    .trim()
    .split(/\s+/)[0];

const castBalance = async (address) =>
  (
    await run(path.join(process.env.HOME, ".foundry/bin/cast"), [
      "balance",
      address,
      "--rpc-url",
      RPC_URL,
    ])
  )
    .trim()
    .split(/\s+/)[0];

const waitForChainValue = async (address, signature, expected, label, args = []) =>
  waitFor(async () => (await castCall(address, signature, args)) === expected, label);

const waitForBalance = async (address, expected, label) =>
  waitFor(async () => (await castBalance(address)) === expected, label);

const holdClick = async (page, name) => {
  const button = page.getByRole("button", { name, exact: true });
  await button.waitFor();
  await button.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = await button.boundingBox();
  assert.ok(box, `${name} must have a bounding box`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1350);
  await page.mouse.up();
};

const activateHoldWithKeyboard = async (page, name) => {
  const button = page.getByRole("button", { name, exact: true });
  await button.focus();
  await page.keyboard.press("Enter");
};

const holdCancelsOnWindowBlur = async (page, name) => {
  const button = page.getByRole("button", { name, exact: true });
  await button.waitFor();
  await button.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = await button.boundingBox();
  assert.ok(box, `${name} must have a bounding box`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForTimeout(1350);
  await page.mouse.move(0, 0);
  await page.mouse.up();
};

const waitForWallet = async (page, account) => {
  const label = `${account.slice(0, 6)}…${account.slice(-4)}`;
  await page.locator(".wallet-identity").getByText(label, { exact: true }).waitFor();
};

const selectWallet = async (page, account) => {
  await page.evaluate((nextAccount) => window.__walletSetAccount(nextAccount), account);
  await waitForWallet(page, account);
};

const dismissTransactionFeedback = async (page) => {
  const dismiss = page.getByRole("button", { name: "Dismiss", exact: true });
  if ((await dismiss.count()) > 0) {
    await dismiss.click();
    await page.locator(".transaction-feedback").waitFor({ state: "detached" });
  }
};

const openCampaign = async (page, title) => {
  await click(page, `Open campaign ${title}`);
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
};

const createCampaign = async (page, factoryAddress, title) => {
  await selectWallet(page, CREATOR_ACCOUNT);
  const before = Number(await castCall(factoryAddress, "campaignCount()(uint256)"));
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Goal in ETH", { exact: true }).fill("10");
  await click(page, "+1d");
  await page.getByLabel("Challenge window in days", { exact: true }).fill("1");
  await page.getByLabel("Milestone amounts in ETH", { exact: true }).fill("4, 3, 3");
  await click(page, "Create campaign");
  await waitForConfirmed(page);
  await waitForChainValue(
    factoryAddress,
    "campaignCount()(uint256)",
    String(before + 1),
    `${title} creation`,
  );
  const address = await castCall(factoryAddress, "campaignAt(uint256)(address)", [String(before)]);
  await openCampaign(page, title);
  return { address, index: before, title };
};

const contribute = async (page, campaign, amount) => {
  await selectWallet(page, DONOR_ACCOUNT);
  await page.getByLabel("Contribution in ETH", { exact: true }).fill(amount);
  await click(page, "Contribute");
  const expected = amount === "10" ? "10000000000000000000" : "1000000000000000000";
  await waitForChainValue(
    campaign,
    "totalRaised()(uint256)",
    expected,
    `contribution of ${amount} ETH`,
  );
  await waitForConfirmed(page);
};

const activateCampaign = async (page, campaign, title, expectedStatus = "2") => {
  await advanceTime(86401);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openCampaign(page, title);
  await selectWallet(page, DONOR_ACCOUNT);
  await click(page, "Finalize outcome");
  await waitForChainValue(campaign, "status()(uint8)", expectedStatus, `${title} outcome`);
  await waitForConfirmed(page);
};

const deliverMilestone = async (page, campaign, milestoneId, note) => {
  await selectWallet(page, CREATOR_ACCOUNT);
  await page.getByLabel(`Evidence note or CID for milestone ${milestoneId + 1}`).fill(note);
  await page
    .locator(".evidence-hasher-row")
    .filter({ has: page.locator(`#evidence-note-${milestoneId}`) })
    .getByRole("button", { name: "Hash to 0x", exact: true })
    .click();
  const hash = page.locator(`#evidence-${milestoneId}`);
  await page.waitForFunction(
    (id) => /^0x[0-9a-f]{64}$/i.test(document.querySelector(`#evidence-${id}`)?.value ?? ""),
    milestoneId,
  );
  await page
    .locator(".milestone-action-form")
    .filter({ has: page.locator(`#evidence-${milestoneId}`) })
    .getByRole("button", { name: "Deliver with evidence hash", exact: true })
    .click();
  await waitForChainValue(
    campaign,
    `milestoneStatus(uint8)(uint8)`,
    "1",
    `milestone ${milestoneId} delivery`,
    [String(milestoneId)],
  );
  await waitForConfirmed(page);
};

const releaseMilestone = async (page, campaign, title, milestoneId) => {
  await advanceTime(86401);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openCampaign(page, title);
  await selectWallet(page, DONOR_ACCOUNT);
  await click(page, "Release");
  await waitForChainValue(
    campaign,
    `milestoneStatus(uint8)(uint8)`,
    "3",
    `milestone ${milestoneId} release`,
    [String(milestoneId)],
  );
  await waitForConfirmed(page);
};

const liveLifecycle = async (page, factoryAddress) => {
  await page.bringToFront();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  await page.getByText("Creation deposit:", { exact: false }).waitFor();
  await selectWallet(page, CREATOR_ACCOUNT);

  const completed = await createCampaign(page, factoryAddress, "Integration completed campaign");
  await contribute(page, completed.address, "10");
  await activateCampaign(page, completed.address, "Integration completed campaign");
  await deliverMilestone(page, completed.address, 0, "ipfs://completed-milestone-0");
  await releaseMilestone(page, completed.address, "Integration completed campaign", 0);
  await deliverMilestone(page, completed.address, 1, "ipfs://completed-milestone-1");
  await releaseMilestone(page, completed.address, "Integration completed campaign", 1);
  await deliverMilestone(page, completed.address, 2, "ipfs://completed-milestone-2");
  await releaseMilestone(page, completed.address, "Integration completed campaign", 2);
  await waitForChainValue(completed.address, "status()(uint8)", "4", "campaign completion");
  await selectWallet(page, CREATOR_ACCOUNT);
  await click(page, "Withdraw creator credit");
  await waitForChainValue(
    completed.address,
    "creatorWithdrawableAmount()(uint256)",
    "0",
    "creator withdrawal",
  );
  await waitForConfirmed(page);
  await screenshot(page, "live-released-and-withdrawn", true);

  await page.getByRole("button", { name: "Back to ledger" }).click();
  const canceled = await createCampaign(page, factoryAddress, "Integration canceled campaign");
  await contribute(page, canceled.address, "10");
  await activateCampaign(page, canceled.address, "Integration canceled campaign");
  await deliverMilestone(page, canceled.address, 0, "ipfs://canceled-milestone-0");
  await releaseMilestone(page, canceled.address, "Integration canceled campaign", 0);
  await deliverMilestone(page, canceled.address, 1, "ipfs://canceled-milestone-1");
  await selectWallet(page, DONOR_ACCOUNT);
  await holdCancelsOnWindowBlur(page, "Object");
  assert.equal(await castCall(canceled.address, "status()(uint8)"), "2");
  await holdClick(page, "Object");
  await waitForChainValue(canceled.address, "status()(uint8)", "3", "later milestone veto");
  await waitForConfirmed(page);
  await screenshot(page, "live-canceled-after-release", true);

  await selectWallet(page, DONOR_ACCOUNT);
  const canceledBalanceBeforeRefund = await castBalance(canceled.address);
  await activateHoldWithKeyboard(page, "Claim refund");
  await waitForChainValue(
    canceled.address,
    "contributionOf(address)(uint256)",
    "0",
    "full donor refund after later veto",
    [DONOR_ACCOUNT],
  );
  await waitForBalance(
    canceled.address,
    (BigInt(canceledBalanceBeforeRefund) - 10_000_000_000_000_000_000n).toString(),
    "canceled campaign pays the full 10 ETH refund",
  );
  await waitForConfirmed(page);

  await page.getByRole("button", { name: "Back to ledger" }).click();
  const failed = await createCampaign(page, factoryAddress, "Integration failed campaign");
  await contribute(page, failed.address, "1");
  await activateCampaign(page, failed.address, "Integration failed campaign", "1");
  await selectWallet(page, DONOR_ACCOUNT);
  const failedBalanceBeforeRefund = await castBalance(failed.address);
  await activateHoldWithKeyboard(page, "Claim refund");
  await waitForChainValue(
    failed.address,
    "contributionOf(address)(uint256)",
    "0",
    "failed campaign refund",
    [DONOR_ACCOUNT],
  );
  await waitForBalance(
    failed.address,
    (BigInt(failedBalanceBeforeRefund) - 1_000_000_000_000_000_000n).toString(),
    "failed campaign returns the donor principal",
  );
  await waitForConfirmed(page);
  await screenshot(page, "live-failed-refunded", true);
};

const webglFallbackSmoke = async (campaign) => {
  const fallbackBrowser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    chromiumSandbox: true,
    headless: true,
    args: ["--disable-gpu", "--disable-webgl", "--disable-webgpu"],
  });
  try {
    const page = await fallbackBrowser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
    await openCampaign(page, campaign.title);
    await page.locator('[data-stage-fallback="true"]').waitFor({ timeout: 30000 });
    assert.equal(await page.locator(".escrow-stage-webgl").isVisible(), false);
    assert.equal(await page.locator(".escrow-stage-dot-grid").isVisible(), true);
    assert.equal(await page.locator(".escrow-stage-fallback").isVisible(), true);
    assert.deepEqual(errors, [], "WebGL fallback page errors");
    await screenshot(page, "webgl-fallback", true);
  } finally {
    await fallbackBrowser.close();
  }
};

const walletErrorFlows = async (browser, factoryAddress) => {
  const page = await newWalletPage(browser, {
    account: DONOR_ACCOUNT,
    clipboardDenied: true,
    viewport: { width: 1280, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("[Milestone MetaMask]")) {
      errors.push(message.text());
    }
  });

  await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  await page.getByText("Creation deposit:", { exact: false }).waitFor();
  const campaign = await createCampaign(page, factoryAddress, "Integration wallet errors");
  await selectWallet(page, DONOR_ACCOUNT);

  await page.evaluate(() => {
    window.__walletSetRejectWrites(true);
    window.__walletSetChain(1);
  });
  await page.locator(".network-warning").waitFor();
  assert.match(await page.locator(".network-warning").innerText(), /This app reads Anvil integration/);
  await screenshot(page, "wallet-wrong-network", true);
  await page
    .getByRole("alert")
    .getByRole("button", { name: "Switch to configured network" })
    .click();
  await page.locator(".network-warning").waitFor({ state: "detached" });
  await waitForWallet(page, DONOR_ACCOUNT);

  await page.getByLabel("Contribution in ETH", { exact: true }).fill("1");
  await click(page, "Contribute");
  await page.locator(".transaction-rejected").waitFor({ timeout: 30000 });
  assert.match(await page.locator(".transaction-rejected").innerText(), /wallet rejected/i);
  assert.equal(await castCall(campaign.address, "totalRaised()(uint256)"), "0");
  await screenshot(page, "wallet-rejected", true);
  await dismissTransactionFeedback(page);

  await page.evaluate((address) => {
    window.__walletSetCampaign(address);
    window.__walletSetRejectWrites(false);
    window.__walletSetRevertWrites(true);
  }, campaign.address);
  await click(page, "Contribute");
  await page.locator(".transaction-reverted").waitFor({ timeout: 30000 });
  assert.match(await page.locator(".transaction-reverted").innerText(), /reverted/i);
  assert.equal(await castCall(campaign.address, "totalRaised()(uint256)"), "0");
  await screenshot(page, "wallet-reverted", true);
  await dismissTransactionFeedback(page);

  await page.evaluate(() => {
    window.__walletSetRevertWrites(false);
    window.__walletSetFailRpc(true);
  });
  await click(page, "Contribute");
  await page.locator(".transaction-failed").waitFor({ timeout: 30000 });
  assert.match(await page.locator(".transaction-failed").innerText(), /could not complete in MetaMask/i);
  assert.equal(await castCall(campaign.address, "totalRaised()(uint256)"), "0");
  await screenshot(page, "wallet-failed-rpc", true);
  await dismissTransactionFeedback(page);

  await page.evaluate(() => {
    window.__walletSetFailRpc(false);
    window.__walletSwitchOnNextAccounts();
  });
  await click(page, "Contribute");
  await waitForWallet(page, OTHER_ACCOUNT);
  await page.waitForFunction(() => document.querySelector(".transaction-feedback") === null);
  assert.equal(await castCall(campaign.address, "totalRaised()(uint256)"), "0");
  await screenshot(page, "wallet-account-changed", true);

  const copyButton = page.getByRole("button", { name: /^Copy factory / }).first();
  await copyButton.click();
  await page.getByText("Copy failed. Select and copy manually.", { exact: true }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: /^Copy failed for factory address/ }).count(),
    1,
  );
  await screenshot(page, "clipboard-denied", true);
  assert.deepEqual(errors, [], "wallet error-flow browser errors");
  await page.close();
};

const assertAccessibleNames = async (page) => {
  const unnamed = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button")).filter((button) => {
      const label =
        button.getAttribute("aria-label") ??
        button.textContent ??
        button.getAttribute("title") ??
        "";
      return label.trim() === "";
    }),
  );
  assert.deepEqual(unnamed, [], "every button must have an accessible name");
};

const smokeScenarios = async (page, campaign, errors) => {
  await page.getByRole("button", { name: "Back to ledger" }).click();
  await screenshot(page, "live-ledger-desktop", true);
  await openCampaign(page, campaign.title);
  await page.locator('[data-stage-ready="true"]').waitFor({ timeout: 30000 });
  assert.equal(await page.locator(".escrow-stage-webgl").isVisible(), true);
  assert.equal(await page.locator(".escrow-stage-fallback").isVisible(), false);
  const stageBounds = await page.locator(".escrow-stage-wrap").boundingBox();
  const dotBounds = await page.locator(".escrow-stage-dot-grid").boundingBox();
  assert.ok(stageBounds && dotBounds);
  assert.ok(Math.abs(dotBounds.width - stageBounds.width) <= 2);
  assert.ok(Math.abs(dotBounds.height - stageBounds.height) <= 2);
  await page.mouse.click(
    stageBounds.x + stageBounds.width / 2,
    stageBounds.y + stageBounds.height / 2,
  );
  await page.waitForTimeout(120);
  await screenshot(page, "live-detail-desktop", true);

  const shortcutsButton = page.getByRole("button", { name: "Keyboard shortcuts" });
  await shortcutsButton.click();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "Close keyboard shortcuts",
  );
  await page.keyboard.press("Tab");
  assert.equal(
    await page.evaluate(() =>
      document.querySelector(".shortcuts-panel")?.contains(document.activeElement),
    ),
    true,
    "Tab must keep focus inside the shortcuts dialog",
  );
  await page.keyboard.press("Escape");
  await page.locator(".shortcuts-panel").waitFor({ state: "detached" });
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "Keyboard shortcuts",
  );

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await assertAccessibleNames(page);
  await screenshot(page, "live-detail-mobile-reduced-motion", true);
  assert.equal(await page.locator(".escrow-stage-webgl").isVisible(), false);
  assert.equal(await page.locator(".escrow-stage-dot-grid").isVisible(), true);
  assert.equal(await page.locator(".escrow-stage-fallback").isVisible(), true);

  await page.setViewportSize({ width: 320, height: 740 });
  await page.waitForTimeout(200);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    false,
    "live campaign detail must not overflow at 320px",
  );
  await screenshot(page, "live-detail-320px", true);

  await page.getByRole("button", { name: "Switch to warm paper theme" }).click();
  await page.waitForTimeout(200);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    false,
    "paper theme must not overflow at 320px",
  );
  await screenshot(page, "live-detail-320px-paper", true);

  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.waitForTimeout(200);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    false,
    "live campaign detail must not overflow at 200% root font size",
  );
  await screenshot(page, "live-detail-320px-200-percent", true);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });

  assert.deepEqual(errors, [], "browser console and page errors");
};

const main = async () => {
  RPC_PORT = await freePort();
  WEB_PORT = await freePort();
  while (WEB_PORT === RPC_PORT) {
    WEB_PORT = await freePort();
  }
  RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
  WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
  await mkdir(EVIDENCE_DIR, { recursive: true });
  start(path.join(process.env.HOME, ".foundry/bin/anvil"), [
    "--host",
    "127.0.0.1",
    "--port",
    String(RPC_PORT),
    "--silent",
  ]);
  await waitForRpc();

  const deployment = await run(path.join(process.env.HOME, ".foundry/bin/forge"), [
    "script",
    "deploy/DeployFactory.s.sol",
    "--rpc-url",
    RPC_URL,
    "--broadcast",
    "--private-key",
    DEPLOYER_KEY,
    "-vvv",
  ]);
  const factoryMatches = [...deployment.matchAll(/CampaignFactory:\s+(0x[0-9a-fA-F]{40})/g)];
  const factoryAddress = factoryMatches.at(-1)?.[1];
  assert.ok(factoryAddress, "forge must print the deployed factory address");
  const deploymentBlock = await rpc("eth_blockNumber");
  const webEnv = {
    ...process.env,
    VITE_RPC_URL: RPC_URL,
    VITE_CHAIN_ID: "31337",
    VITE_FACTORY_ADDRESS: factoryAddress,
    VITE_DEPLOYMENT_BLOCK: BigInt(deploymentBlock).toString(),
    VITE_NETWORK_NAME: "Anvil integration",
  };

  if (PREVIEW) {
    await run("pnpm", ["--dir", WEB, "build"], { cwd: ROOT, env: webEnv });
  }

  start(
    "pnpm",
    [
      "--dir",
      WEB,
      "exec",
      "vite",
      PREVIEW ? "preview" : "dev",
      "--host",
      "127.0.0.1",
      "--port",
      String(WEB_PORT),
      "--strictPort",
    ],
    {
      env: webEnv,
    },
  );
  await waitForWeb();

  browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    chromiumSandbox: true,
    headless: true,
  });
  const page = SMOKE_ONLY
    ? await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    : await newWalletPage(browser);
  if (SMOKE_ONLY) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        errors.push(message.text());
      }
    });
    await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
    await page.getByText("The ledger is empty.", { exact: false }).waitFor();
    assert.equal(Number(await castCall(factoryAddress, "campaignCount()(uint256)")), 0);
    await page
      .getByRole("button", {
        name: `Copy factory address ${factoryAddress.toLowerCase()}`,
        exact: true,
      })
      .first()
      .waitFor();
    await assertAccessibleNames(page);
    assert.deepEqual(errors, [], "production browser console and page errors");
    await screenshot(page, "production-ledger", true);
    console.log(`Production smoke passed. Factory: ${factoryAddress}`);
  } else {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        errors.push(message.text());
      }
    });
    await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
    await page.getByText("The ledger is empty.", { exact: false }).waitFor();
    assert.equal(Number(await castCall(factoryAddress, "campaignCount()(uint256)")), 0);
    await assertAccessibleNames(page);
    await screenshot(page, "empty-ledger-desktop", true);
    await page.setViewportSize({ width: 390, height: 844 });
    await screenshot(page, "empty-ledger-mobile", true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const visualCampaign = await createCampaign(
      page,
      factoryAddress,
      "Integration visual campaign",
    );
    console.log("Empty ledger verified before live campaign creation.");

    await smokeScenarios(page, visualCampaign, errors);
    await webglFallbackSmoke(visualCampaign);
    await liveLifecycle(page, factoryAddress);
    console.log(
      "Live lifecycle passed: create, contribute, finalize, deliver, release, completion, withdrawal, objection, cancellation, and refund.",
    );
    assert.deepEqual(errors, [], "live lifecycle browser console and page errors");
    await walletErrorFlows(browser, factoryAddress);
    console.log("Wallet, resilience, accessibility, and visual checks passed.");
    console.log(`E2E lifecycle passed. Factory: ${factoryAddress}`);
  }
};

main()
  .catch(async (error) => {
    console.error(error);
    if (browser) {
      for (const context of browser.contexts()) {
        for (const page of context.pages()) {
          await screenshot(page, "failure", true).catch(() => {});
          console.error(
            await page
              .locator("body")
              .innerText()
              .catch(() => ""),
          );
        }
      }
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) {
      await browser.close();
    }
    await stopChildren();
    await mkdir(EVIDENCE_DIR, { recursive: true });
    require("node:fs").writeFileSync(path.join(EVIDENCE_DIR, "e2e-services.log"), outputLog);
  });
