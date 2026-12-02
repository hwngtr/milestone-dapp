type AbiSignature = `function ${string}` | `event ${string}`

const defineAbi = <const T extends ReadonlyArray<AbiSignature>>(abi: T): T =>
  abi

/** Human-readable Campaign ABI shared only with the viem adapter. */
export const campaignAbi = defineAbi([
  'function status() view returns (uint8)',
  'function goal() view returns (uint96)',
  'function deadline() view returns (uint64)',
  'function challengeWindow() view returns (uint32)',
  'function lockedDeposit() view returns (uint96)',
  'function totalRaised() view returns (uint256)',
  'function creator() view returns (address)',
  'function contributionOf(address donor) view returns (uint256)',
  'function milestoneCount() view returns (uint8)',
  'function milestoneView(uint8 milestoneId) view returns (uint96 amount, uint40 deliveredAt, uint64 windowEndsAt, uint96 objectionWeight, uint256 quorum, uint8 milestoneStatus)',
  'function hasObjected(uint8 milestoneId, address donor) view returns (bool)',
  'function creatorWithdrawableAmount() view returns (uint256)',
  'function contribute() payable',
  'function deliver(uint8 milestoneId, bytes32 evidenceHash)',
  'function object(uint8 milestoneId)',
  'function release(uint8 milestoneId)',
  'function finalizeOutcome()',
  'function claimRefund()',
  'function withdraw()',
  'event Contributed(address indexed donor, uint256 amount, uint256 totalRaised)',
  'event MilestoneDelivered(uint8 indexed milestoneId, bytes32 evidenceHash, uint64 windowEndsAt)',
  'event MilestoneObjected(uint8 indexed milestoneId, address indexed donor, uint256 weight)',
  'event MilestoneVetoed(uint8 indexed milestoneId, uint256 objectionWeight)',
  'event CampaignCanceled(uint8 indexed milestoneId, uint256 refundableTotal)',
  'event MilestoneReleased(uint8 indexed milestoneId, uint256 amount)',
  'event RefundClaimed(address indexed donor, uint256 amount)',
  'event Withdrawn(address indexed payee, uint256 amount)',
  'event CampaignFailed(uint256 totalRaised)',
  'event CampaignActivated(uint256 totalRaised)',
  'event CampaignCompleted(uint256 totalPaidToCreator)',
])

/** Human-readable CampaignFactory ABI shared only with the viem adapter. */
export const factoryAbi = defineAbi([
  'function creationDeposit() view returns (uint96)',
  'function campaignCount() view returns (uint256)',
  'function campaignAt(uint256 index) view returns (address)',
  'function createCampaign(string title, string metadataURI, uint96 goal, uint64 deadline, uint96[] milestoneAmounts, uint32 challengeWindow) payable returns (address campaign)',
  'event CampaignCreated(address indexed campaign, address indexed creator, string title, uint96 goal, uint64 deadline, uint256 creationDeposit)',
])
