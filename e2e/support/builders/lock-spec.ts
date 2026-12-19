import {
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  numberToHex,
  padHex,
  parseEventLogs,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { SocietyVipManagerABI } from "../../../src/abis/SocietyVipManager";
import { contracts } from "../../../src/consts/contracts";
import { tokens } from "../../../src/consts/tokens";
import { BADGES_ADDRESS } from "../../env/hermetic";
import type { Chain } from "../chain/chain";
import vipManagerTierBytecode from "../chain/vip-manager-tier-bytecode.json";
import { approveAs, tokenBalance } from "./auction-tokens";
import { upsert, type OverlayOp } from "./entities";

/**
 * Lock SPEC on the local fork: the VIP manager's tier amounts, SPEC on a
 * wallet, a lock made earlier, time travel past its end, and the lock
 * history as the subgraph would report it.
 *
 * SPEC and a lock belong to the owner WALLET, not to the Society account:
 * the page reads `useAccount().address` for the balance, the lock and the
 * history, and the wallet itself sends approve, lock, upgradeTier and unlock.
 */
export const VIP_MANAGER_ADDRESS: Address = contracts.vipManager.sepolia;
export const SPEC_TOKEN_ADDRESS: Address = tokens.spec.sepolia;
/** What the page assumes (src/components/LockSpec/consts.ts). */
export const SPEC_DECIMALS = 18;
export const SECONDS_PER_YEAR = BigInt(365 * 24 * 60 * 60);

/** Tier numbers accepted by SocietyVipManager.lock() and upgradeTier(). */
export const VIP_TIER_ID = {
  bronze: BigInt(1),
  silver: BigInt(2),
  gold: BigInt(3),
} as const;

// EIP-1967 implementation storage slot: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1)
const ERC1967_IMPLEMENTATION_SLOT: Hex =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
// Deterministic non-precompile address where ensureTierVipManager places the
// compiled tier-based SocietyVipManager runtime bytecode on the local Anvil fork.
const TIER_VIP_IMPL_ADDRESS: Address = getAddress("0x0000000000000000000000000000000051b771e7");

// Default tier configuration seeded when upgrading the legacy Sepolia fork proxy
// to the tier-based SocietyVipManager implementation (storage slots verified
// against solc 0.8.28 build-info storageLayout for contracts/Accounts/SocietyVipManager.sol).
const SEEDED_VIP_CONFIG = {
  bronzeBadgeId: BigInt(14),
  silverBadgeId: BigInt(15),
  goldBadgeId: BigInt(16),
  bronzeAmount: parseUnits("100", SPEC_DECIMALS),
  silverAmount: parseUnits("1000", SPEC_DECIMALS),
  goldAmount: parseUnits("10000", SPEC_DECIMALS),
} as const;

/**
 * Ensures VIP_MANAGER_ADDRESS on the local Anvil fork runs the tier-based
 * SocietyVipManager implementation.
 *
 * Once the Sepolia fork block includes the freshly deployed tier-based
 * SocietyVipManager, MAX_LOCK_DURATION() succeeds directly and this helper
 * returns immediately as a no-op. Until then (e.g. fork block 12112800 with
 * the legacy amount-based implementation), it installs the compiled tier-based
 * implementation bytecode via Anvil and initializes its verified storage slots
 * (0: badges, 1: stakingToken, 2-4: badge IDs, 5-7: tier amounts, 8-10: cleared
 * mapping base slots).
 */
export async function ensureTierVipManager(chain: Chain): Promise<void> {
  const vip = { address: VIP_MANAGER_ADDRESS, abi: SocietyVipManagerABI } as const;

  try {
    const maxDuration = await chain.public.readContract({ ...vip, functionName: "MAX_LOCK_DURATION" });
    if (maxDuration > BigInt(0)) return;
  } catch {
    // Legacy amount-based implementation on the Sepolia fork has no MAX_LOCK_DURATION().
  }

  await chain.anvil.setCode({
    address: TIER_VIP_IMPL_ADDRESS,
    bytecode: vipManagerTierBytecode.deployedBytecode as Hex,
  });

  const writes: Array<[Hex, Hex]> = [
    [ERC1967_IMPLEMENTATION_SLOT, padHex(TIER_VIP_IMPL_ADDRESS, { size: 32 })],
    [numberToHex(0, { size: 32 }), padHex(BADGES_ADDRESS, { size: 32 })],
    [numberToHex(1, { size: 32 }), padHex(SPEC_TOKEN_ADDRESS, { size: 32 })],
    [numberToHex(2, { size: 32 }), numberToHex(SEEDED_VIP_CONFIG.bronzeBadgeId, { size: 32 })],
    [numberToHex(3, { size: 32 }), numberToHex(SEEDED_VIP_CONFIG.silverBadgeId, { size: 32 })],
    [numberToHex(4, { size: 32 }), numberToHex(SEEDED_VIP_CONFIG.goldBadgeId, { size: 32 })],
    [numberToHex(5, { size: 32 }), numberToHex(SEEDED_VIP_CONFIG.bronzeAmount, { size: 32 })],
    [numberToHex(6, { size: 32 }), numberToHex(SEEDED_VIP_CONFIG.silverAmount, { size: 32 })],
    [numberToHex(7, { size: 32 }), numberToHex(SEEDED_VIP_CONFIG.goldAmount, { size: 32 })],
    [numberToHex(8, { size: 32 }), numberToHex(BigInt(0), { size: 32 })],
    [numberToHex(9, { size: 32 }), numberToHex(BigInt(0), { size: 32 })],
    [numberToHex(10, { size: 32 }), numberToHex(BigInt(0), { size: 32 })],
  ];
  for (const [index, value] of writes) {
    await chain.anvil.setStorageAt({ address: VIP_MANAGER_ADDRESS, index, value });
  }

  const [stakingToken, bronze, maxDuration, emptyLock] = await Promise.all([
    chain.public.readContract({ ...vip, functionName: "stakingToken" }),
    chain.public.readContract({ ...vip, functionName: "bronzeAmount" }),
    chain.public.readContract({ ...vip, functionName: "MAX_LOCK_DURATION" }),
    chain.public.readContract({ ...vip, functionName: "locks", args: [zeroAddress] }),
  ]);

  if (
    !isAddressEqual(stakingToken, SPEC_TOKEN_ADDRESS) ||
    bronze !== SEEDED_VIP_CONFIG.bronzeAmount ||
    maxDuration <= BigInt(0) ||
    emptyLock[0] !== BigInt(0) ||
    emptyLock[1] !== BigInt(0) ||
    emptyLock[2] !== BigInt(0)
  ) {
    throw new Error(
      `ensureTierVipManager verification failed: stakingToken=${stakingToken}, bronze=${bronze}, maxDuration=${maxDuration}, emptyLock=[${emptyLock.join(",")}]`,
    );
  }
}

export type LockParameters = {
  /** SPEC to lock for each tier, as the contract has them now. */
  bronze: bigint;
  silver: bigint;
  gold: bigint;
  /** The shortest lock the contract takes, in seconds. */
  minDuration: bigint;
  /** The longest lock the contract takes, in seconds. */
  maxDuration: bigint;
};

export async function lockParameters(chain: Chain): Promise<LockParameters> {
  const vip = { address: VIP_MANAGER_ADDRESS, abi: SocietyVipManagerABI } as const;
  const [bronze, silver, gold, minDuration, maxDuration] = await Promise.all([
    chain.public.readContract({ ...vip, functionName: "bronzeAmount" }),
    chain.public.readContract({ ...vip, functionName: "silverAmount" }),
    chain.public.readContract({ ...vip, functionName: "goldAmount" }),
    chain.public.readContract({ ...vip, functionName: "MIN_LOCK_DURATION" }),
    chain.public.readContract({ ...vip, functionName: "MAX_LOCK_DURATION" }),
  ]);
  return { bronze, silver, gold, minDuration, maxDuration };
}

/** The wallet's SPEC. */
export function specBalance(chain: Chain, holder: Address): Promise<bigint> {
  return tokenBalance(chain, SPEC_TOKEN_ADDRESS, holder);
}

/** Makes the wallet hold exactly `amount` SPEC (written into the token's storage on the fork). */
export function giveSpec(chain: Chain, holder: Address, amount: bigint): Promise<void> {
  return chain.setErc20Balance(SPEC_TOKEN_ADDRESS, holder, amount);
}

/** The wallet's lock in the VIP manager: nothing locked is tierId 0, amount 0. */
export async function currentLock(
  chain: Chain,
  wallet: Address,
): Promise<{ tierId: bigint; amount: bigint; unlockTime: bigint }> {
  const [tierId, amount, unlockTime] = await chain.public.readContract({
    address: VIP_MANAGER_ADDRESS,
    abi: SocietyVipManagerABI,
    functionName: "locks",
    args: [wallet],
  });
  return { tierId, amount, unlockTime };
}

/** lock(tierId, duration): the call "Approve and Lock" ends with. */
export function lockCall(tierId: bigint, durationSeconds: bigint): Hex {
  return encodeFunctionData({ abi: SocietyVipManagerABI, functionName: "lock", args: [tierId, durationSeconds] });
}

/** upgradeTier(newTierId): the call "Approve and Upgrade to <Tier>" ends with. */
export function upgradeTierCall(newTierId: bigint): Hex {
  return encodeFunctionData({ abi: SocietyVipManagerABI, functionName: "upgradeTier", args: [newTierId] });
}

/** unlock(): the call "CLAIM ... SPEC" makes. */
export function unlockCall(): Hex {
  return encodeFunctionData({ abi: SocietyVipManagerABI, functionName: "unlock", args: [] });
}

/** The locks a transaction made in the VIP manager (its TokensLocked events). */
export function locksIn(
  receipt: TransactionReceipt,
): { user: Address; tierId: bigint; amount: bigint; unlockTime: bigint }[] {
  return parseEventLogs({
    abi: SocietyVipManagerABI,
    eventName: "TokensLocked",
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, VIP_MANAGER_ADDRESS)),
  }).map((log) => ({
    user: log.args.user,
    tierId: log.args.tierId,
    amount: log.args.amount,
    unlockTime: log.args.unlockTime,
  }));
}

/** The tier upgrades a transaction made in the VIP manager (its TierUpgraded events). */
export function upgradesIn(
  receipt: TransactionReceipt,
): { user: Address; newTierId: bigint; newAmount: bigint; unlockTime: bigint }[] {
  return parseEventLogs({
    abi: SocietyVipManagerABI,
    eventName: "TierUpgraded",
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, VIP_MANAGER_ADDRESS)),
  }).map((log) => ({
    user: log.args.user,
    newTierId: log.args.newTierId,
    newAmount: log.args.newAmount,
    unlockTime: log.args.unlockTime,
  }));
}

/** What a transaction gave back from the VIP manager (its TokensUnlocked events). */
export function unlocksIn(receipt: TransactionReceipt): { user: Address; amount: bigint }[] {
  return parseEventLogs({
    abi: SocietyVipManagerABI,
    eventName: "TokensUnlocked",
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, VIP_MANAGER_ADDRESS)),
  }).map((log) => ({ user: log.args.user, amount: log.args.amount }));
}

export type SeededLock = {
  /** The lock transaction. */
  hash: Hex;
  tierId: bigint;
  amount: bigint;
  /** Block time of the lock. */
  lockedAt: bigint;
  unlockTime: bigint;
};

function tierAmountFor(tiers: LockParameters, tierId: bigint): bigint {
  if (tierId === VIP_TIER_ID.bronze) return tiers.bronze;
  if (tierId === VIP_TIER_ID.silver) return tiers.silver;
  if (tierId === VIP_TIER_ID.gold) return tiers.gold;
  throw new Error(`Unknown VIP tier id: ${tierId}`);
}

/**
 * A lock the wallet made earlier: gives it the tier's SPEC on top of what it
 * holds, approves the VIP manager and calls lock(tierId, duration), all as the
 * wallet (impersonated). The wallet's SPEC balance is afterwards what it was.
 */
export async function lockAs(
  chain: Chain,
  wallet: Address,
  input: { tierId: bigint; durationSeconds: bigint },
): Promise<SeededLock> {
  const tiers = await lockParameters(chain);
  const amount = tierAmountFor(tiers, input.tierId);
  const held = await specBalance(chain, wallet);
  await giveSpec(chain, wallet, held + amount);
  await approveAs(chain, SPEC_TOKEN_ADDRESS, wallet, VIP_MANAGER_ADDRESS, amount);
  const receipt = await chain.sendAs(wallet, {
    to: VIP_MANAGER_ADDRESS,
    data: lockCall(input.tierId, input.durationSeconds),
  });
  const [locked] = locksIn(receipt);
  if (!locked) throw new Error("Seeding failed: lock() emitted no TokensLocked event");
  const { timestamp } = await chain.public.getBlock({ blockNumber: receipt.blockNumber });
  return {
    hash: receipt.transactionHash,
    tierId: locked.tierId,
    amount: locked.amount,
    lockedAt: timestamp,
    unlockTime: locked.unlockTime,
  };
}

/**
 * Moves the chain's clock past `timestamp` and mines a block there.
 *
 * THERE IS NO WAY BACK. The local chain is never reverted (see "No revert"
 * in e2e/README.md), so every block after this call, in this test and in
 * everything that runs on the same stack later, is that far in the future.
 * Returns the new block time.
 */
export async function travelPast(chain: Chain, timestamp: bigint): Promise<bigint> {
  const { timestamp: now } = await chain.public.getBlock();
  if (now <= timestamp) {
    await chain.anvil.increaseTime({ seconds: Number(timestamp - now) + 60 });
  }
  await chain.anvil.mine({ blocks: 1 });
  const { timestamp: after } = await chain.public.getBlock();
  if (after <= timestamp) throw new Error(`The chain is at ${after} after time travel; expected past ${timestamp}`);
  return after;
}

/**
 * One row of the lock history as the subgraph would index it. The fake does
 * not follow the VIP manager, so a test builds the row from a transaction
 * that happened (lockAs(), or the receipt of the page's own write). `id` is
 * the transaction's hash; `user` is the WALLET.
 */
export function lockTransaction(input: {
  id: Hex;
  user: Address;
  type: "lock" | "claim";
  amount: bigint;
  /** Null for a claim. */
  lockDate: bigint | null;
  unlockDate: bigint;
}): OverlayOp {
  return upsert("LockTransaction", input.id, {
    userAddress: input.user.toLowerCase(),
    user: null,
    type: input.type,
    amount: String(input.amount),
    lockDate: input.lockDate === null ? null : String(input.lockDate),
    unlockDate: String(input.unlockDate),
  });
}
