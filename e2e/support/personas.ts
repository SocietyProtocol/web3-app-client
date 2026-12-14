import { encodeFunctionData, type Address, type HDAccount } from "viem";
import { SocietyProtocolBadgesABI } from "../../src/abis/SocietyProtocolBadges";
import { BADGES_ADDRESS, GOVERNOR_BADGE } from "../env/hermetic";
import type { S3Fake } from "./backends/s3";
import type { SubgraphFake } from "./backends/subgraph";
import { seedCommunity, type SeededCommunity } from "./builders/community-detail-seed";
import type { Chain } from "./chain/chain";

/**
 * Personas: the kinds of user a scenario starts from.
 *
 * Every persona is a fresh key (see wallet/keys.ts) with a single EOA
 * address, plus the state that kind of user has, written to the local chain
 * by real contract calls. The subgraph fake follows the chain, so the same
 * state is in its answers: a persona never needs a separate overlay for what
 * it did on chain.
 *
 * | Persona              | State |
 * |----------------------|-------|
 * | new                  | nothing: no ETH, no profile |
 * | newFunded            | `new`, and the wallet holds 10 ETH |
 * | member               | a profile on the wallet, 0 ETH |
 * | fundedMember         | `member`, and the wallet holds 10 ETH |
 * | governor             | `fundedMember` that holds the Governor badge |
 * | badgeMinter          | `fundedMember` that may mint `badge`, a badge that already has one holder (`holder`) |
 * | officialBadgeCreator | `fundedMember` that holds OFFICIAL_BADGE_CREATOR_ROLE |
 * | communityManager     | `fundedMember` that manages `community`, created on chain through the registry |
 * | contractWallet, eip7702: not implemented yet |
 *
 * Note on communityManager: the fake does not follow the CommunityRegistry,
 * so the Community entity is an overlay (builders/community-detail-seed.ts)
 * and lasts for the test that made the persona.
 */
export type PersonaKind =
  | "new"
  | "newFunded"
  | "member"
  | "fundedMember"
  | "governor"
  | "badgeMinter"
  | "communityManager"
  | "officialBadgeCreator"
  | "contractWallet"
  | "eip7702";

export type PersonaOptions = {
  /** Profile name; a unique one is made up when left out. */
  name?: string;
  bio?: string;
};

export type Persona = {
  kind: PersonaKind;
  /** The wallet key. Only for the local fork. */
  account: HDAccount;
  /** The member's wallet address (`account.address`). */
  address: Address;
  /** Set for personas with a profile. */
  profile?: { badgeId: bigint; name: string; bio: string; uri: string };
  /** badgeMinter: the badge this persona may mint. */
  badge?: { id: bigint; name: string };
  /** badgeMinter: a member that already holds `badge`. */
  holder?: Persona;
  /** communityManager: the community this persona manages. */
  community?: SeededCommunity;
};

export type PersonaDeps = {
  chain: Chain;
  s3: S3Fake;
  subgraph: SubgraphFake;
  /** A fresh test key; a different one on every call. */
  nextAccount: () => HDAccount;
};

const WALLET_ETH = 10;

const NOT_IMPLEMENTED: Partial<Record<PersonaKind, string>> = {
  contractWallet: "needs the wallet fixture's contract-wallet mode (address override and a 1271 mock)",
  eip7702: "needs anvil_setCode with a 0xef0100 delegation; nobody has tried it",
};

function uniqueSuffix(address: Address) {
  return address.slice(2, 8).toLowerCase();
}

async function createProfile(
  deps: PersonaDeps,
  persona: Persona,
  options: PersonaOptions,
  { funded }: { funded: boolean },
) {
  const name = options.name ?? `E2E Member ${uniqueSuffix(persona.address)}`;
  const bio = options.bio ?? "Created by the browser test suite.";
  const { uri } = await deps.s3.putJson({ name, bio, imageUrl: null, timestamp: new Date().toISOString() });
  // Seed by calling createProfile directly from the persona's EOA.
  await deps.chain.sendFromAccount(
    persona.account,
    {
      to: BADGES_ADDRESS,
      data: encodeFunctionData({ abi: SocietyProtocolBadgesABI, functionName: "createProfile", args: [uri] }),
    },
    { restoreBalance: !funded },
  );
  if (funded) {
    await deps.chain.setBalance(persona.address, WALLET_ETH);
  }
  const badgeId = await deps.chain.profileBadgeId(persona.address);
  if (badgeId === BigInt(0)) throw new Error(`Seeding failed: ${persona.address} has no profile badge`);
  persona.profile = { badgeId, name, bio, uri };
}

async function createMintableBadge(deps: PersonaDeps, persona: Persona) {
  const profileBadge = persona.profile!.badgeId;
  const name = `E2E Badge ${uniqueSuffix(persona.address)}`;
  const { uri } = await deps.s3.putJson({ name, description: "A badge made for one browser test.", imageUrl: null });
  // Minters, transferers and burners are badge ids: the persona's own
  // profile badge means "this member".
  const id = await deps.chain.createBadge({
    creator: persona.address,
    name,
    uri,
    minters: [profileBadge],
    burners: [profileBadge],
  });
  persona.badge = { id, name };
}

/**
 * Builds a persona and its state. Used through the `persona` and `actor`
 * fixtures; see e2e/fixtures.ts.
 */
export async function createPersona(
  deps: PersonaDeps,
  kind: PersonaKind,
  options: PersonaOptions = {},
): Promise<Persona> {
  const reason = NOT_IMPLEMENTED[kind];
  if (reason) throw new Error(`Persona "${kind}" is not implemented yet: it ${reason}.`);

  const account = deps.nextAccount();
  const persona: Persona = {
    kind,
    account,
    address: account.address,
  };

  switch (kind) {
    case "new":
      break;
    case "newFunded":
      await deps.chain.setBalance(persona.address, WALLET_ETH);
      break;
    case "member":
      await createProfile(deps, persona, options, { funded: false });
      break;
    case "fundedMember":
      await createProfile(deps, persona, options, { funded: true });
      break;
    case "governor":
      await createProfile(deps, persona, options, { funded: true });
      await deps.chain.mintBadge({ badgeId: GOVERNOR_BADGE, to: persona.address });
      break;
    case "officialBadgeCreator":
      await createProfile(deps, persona, options, { funded: true });
      await deps.chain.grantBadgesRole("OFFICIAL_BADGE_CREATOR_ROLE", persona.address);
      break;
    case "communityManager":
      await createProfile(deps, persona, options, { funded: true });
      persona.community = await seedCommunity(deps, { manager: persona.address });
      break;
    case "badgeMinter": {
      const [holder] = await Promise.all([
        createPersona(deps, "member"),
        createProfile(deps, persona, options, { funded: true }).then(() => createMintableBadge(deps, persona)),
      ]);
      await deps.chain.writeBadgesAs(persona.address, "mint", [holder.address, persona.badge!.id, BigInt(1), "0x"]);
      persona.holder = holder;
      break;
    }
    default:
      throw new Error(`Unknown persona "${kind}"`);
  }

  // Make the subgraph fake catch up, so the first page load already sees the seed.
  await deps.subgraph.sync();
  return persona;
}
