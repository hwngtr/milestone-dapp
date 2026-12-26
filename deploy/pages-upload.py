#!/usr/bin/env python3
"""Deploy a built Pages dist via the Cloudflare API, using a `cf` OAuth token.

Replicates wrangler's Pages Direct Upload sequence:
  upload-token -> check-missing -> assets/upload -> upsert-hashes
  -> deployments create (multipart: manifest, branch, ...)
Requires a decrypted cf OAuth session at $CF_OAUTH_FILE (default /tmp/.cf-oauth.json),
extracted from ~/.config/cloudflare/config/default.enc via the keyring.
"""
import base64, json, os, subprocess, sys, urllib.request

ACCOUNT = "cc885ee90aa0a043b3921c4fc79ff6d0"
BASE = "https://api.cloudflare.com/client/v4"
AUTH_FILE = os.environ.get("CF_OAUTH_FILE", "/tmp/.cf-oauth.json")

def req(path, token, method="GET", body=None, headers=None):
    h = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    if headers: h.update(headers)
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, headers=h, method=method)
    with urllib.request.urlopen(r, timeout=60) as resp:
        return json.load(resp)

def multipart(fields, files):
    """fields: list[(name, str)]; files: list[(name, filename, bytes, ctype)]"""
    boundary = "----milestone-" + os.urandom(8).hex()
    out = b""
    for name, value in fields:
        out += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode()
    for name, filename, data, ctype in files:
        out += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"; "
                f"filename=\"{filename}\"\r\nContent-Type: {ctype}\r\n\r\n").encode() + data + b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return boundary, out

def main():
    project, dist = sys.argv[1], sys.argv[2]
    branch = os.environ.get("PAGES_BRANCH", "main")
    token = json.load(open(AUTH_FILE))["oauth_token"]

    jwt = req(f"/accounts/{ACCOUNT}/pages/projects/{project}/upload-token", token)["result"]["jwt"]
    import blake3
    entries = []
    for root, _, names in os.walk(dist):
        for name in sorted(names):
            full = os.path.join(root, name)
            rel = os.path.relpath(full, dist).replace(os.sep, "/")
            data = open(full, "rb").read()
            ext = name.rsplit(".", 1)[1] if "." in name else ""
            # wrangler hash: BLAKE3(base64(file bytes) + extension), first 32 hex chars
            h = blake3.blake3(base64.b64encode(data) + ext.encode()).hexdigest()[:32]
            entries.append((rel, full, h, data, ext))
    print(f"{len(entries)} files")

    missing = req("/pages/assets/check-missing", jwt, method="POST",
                  body={"hashes": [e[2] for e in entries]})["result"]
    print("missing:", len(missing))
    for rel, full, h, data, ext in entries:
        if h not in missing:
            continue
        boundary, payload = multipart([], [])
        # single-file upload per request (safe; 10 files)
        req_bytes = urllib.request.Request(
            BASE + "/pages/assets/upload",
            data=json.dumps([{"key": h, "value": base64.b64encode(data).decode(),
                              "metadata": {"contentType": "application/octet-stream"},
                              "base64": True}]).encode(),
            headers={"Authorization": f"Bearer {jwt}", "Content-Type": "application/json"},
            method="POST")
        with urllib.request.urlopen(req_bytes, timeout=60) as resp:
            json.load(resp)
    print("assets uploaded")
    req("/pages/assets/upsert-hashes", jwt, method="POST",
        body={"hashes": [e[2] for e in entries]})
    print("hashes upserted")

    # Deployment create as multipart (manifest, branch, plus optional _redirects).
    fields = [("manifest", json.dumps({f"/{e[0]}": e[2] for e in entries})),
              ("branch", branch)]
    files = []
    for fname, ctype in (("_redirects", "text/plain"), ("_routes.json", "application/json")):
        p = os.path.join(dist, fname)
        if os.path.exists(p):
            files.append((fname, fname, open(p, "rb").read(), ctype))
    boundary, payload = multipart(fields, files)
    r = urllib.request.Request(
        f"{BASE}/accounts/{ACCOUNT}/pages/projects/{project}/deployments",
        data=payload,
        headers={"Authorization": f"Bearer {token}",
                 "Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST")
    with urllib.request.urlopen(r, timeout=120) as resp:
        dep = json.load(resp)["result"]
    print("deployment:", dep["id"], dep["url"], dep["latest_stage"]["status"])

if __name__ == "__main__":
    main()
