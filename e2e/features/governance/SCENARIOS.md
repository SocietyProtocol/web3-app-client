# Governance: scenarios

One row per scenario. A test's title starts with the row's ID. Add a row here in the same pull
request that adds the feature or the test, and fill in the "Test" column when the row is automated.

- **Persona:** LO logged out, NEW fresh wallet without a profile, MEM member with a profile, LEG legacy
  wallet, MGR community manager, BM badge minter / burner / transferer, OBC official badge creator,
  GOV Governor badge holder, CW contract wallet. See `e2e/support/personas.ts` for what exists.
- **Needs:** W wallet connected, S signature, U sponsored user operation, T wallet transaction,
  R role, G subgraph, C chain read, I IPFS pin. (UF, "the Light Account pays its own gas", no longer
  exists: such writes are now paid by the owner wallet through the account, which is a T.)
- **Tag:** `@smoke`, `@core` or `@edge`.

In the "Test" column, **unverified** marks tests that were written without being run and carry the
`@unverified` tag (see "Unverified specs" in `e2e/README.md`).

The rows were imported from the planning inventory, which was read from the app before the
owner-pays routing change. Rows marked "review" describe the old behaviour ("needs ~X ETH",
a self-funded user operation): re-read `src/lib/outpost-routing.ts` before automating them.

| ID | Scenario | Persona | Needs | Tag | Test |
|---|---|---|---|---|---|
| L1 | /governance renders markdown and both Snapshot buttons with the configured URLs, opening in a new tab | LO | – | @smoke | `governance/governance-page.spec.ts`: the text and its links are compared with `/api/copywriting/governance`; a click opens a second tab |
| L2 | **B3**: the denominator on every Governor chip equals on-chain `totalSupply` of the Governor badge, not a constant | LO | G C | @smoke | `governance/governance.spec.ts` |
| L3 | **B4**: each Governor shows "n / total · p%"; p equals n/total to 2 decimals; percentages sum to about 100 | LO | G C | @smoke | `governance/governance.spec.ts` (seeds a Governor with three units) |
| L4 | **B3/B4** after a mint or burn of the Governor badge: denominator and percentages change on reload | BM (a member holding the Governor badge's minter badge) | W T G C R | @core | `governance/governance.spec.ts`: the mint goes through the app's Mint tab, the burn is made on chain |
| L5 | "View All Governors" modal; "No governors found" empty state | LO | G | @edge | `governance/governance.spec.ts`: the empty state. The modal is walked by L2 and L3. |
| L6 | Total-supply read fails, or is still loading: chip shows the count only, no "NaN%" | LO | G C | @edge | `governance/governance.spec.ts`: two tests, one holds the read back, one makes it fail |
| L7 | Community Governance tab placeholder with social links | LO | G | @edge | `governance/governance-page.spec.ts`: a community from a subgraph overlay, by the tab and by `?tab=governance` |
| L8 | A Governor whose Society account is not deployed votes For on an active proposal: one `eth_signTypedData_v4` (LightAccount / 2 / 11155111 / verifyingContract = S) by the wallet; the POSTed envelope has address = from = S, domain {snapshot, 0.1.4}, uint32 types, choice 1, reason "", app society-outpost, an EIP-6492 signature; `verifyHash` on chain is true for S and false for a changed timestamp; the panel shows the vote | GOV (S not deployed) | W S C | @core | `governance/snapshot-voting.spec.ts`, **unverified** |
| L9 | As L8 with S deployed first: the signature is still EIP-6492 wrapped and `verifyHash` is true | GOV | W S C | @core | `governance/snapshot-voting.spec.ts`, **unverified** |
| L10 | Shutter proposal: the wasm is fetched from the app's origin as application/wasm; the choice is lowercase hex ciphertext with the string types, reason ""; `verifyHash` is true | GOV | W S C | @core | `governance/snapshot-voting.spec.ts`, **unverified** |
| L11 | Wallet on mainnet: the vote switches it to Sepolia before it signs; a refused switch asks for no signature and POSTs nothing | GOV | W S C | @edge | `governance/snapshot-voting.spec.ts`, **unverified** |
| L12 | A cancelled signature: "Signature cancelled.", no toast, no POST, and a retry succeeds; the sequencer answering "no voting power": the mapped alert and the buttons enabled again | GOV | W S C | @edge | `governance/snapshot-voting.spec.ts`, **unverified** |
| L13 | vp(S) 0 and vp(wallet) 1: "powerOnOldWallet", no choice buttons, a link to the proposal on Snapshot, nothing signed or POSTed; vp 0 for both: "noPower" | MEM | W | @edge | `governance/snapshot-voting.spec.ts`, **unverified**: two proposals in one visit, one per state |
| L14 | The hub does not know the space: "aren't available" with links; the hub cannot be reached: Retry, while the Governors list and both L1 buttons stay; a space on network 1: read-only. Snapshot requests only ever go to `*.snapshot.invalid`, no page errors | LO | – | @edge | `governance/snapshot-voting.spec.ts`, **unverified**: three tests |

L8 to L14 talk to a fake Snapshot hub and sequencer (`e2e/support/backends/snapshot.ts`, installed per page
with `page.route`); the tested build points both at `*.snapshot.invalid`, so nothing reaches Snapshot. The
vote's signature is checked with viem against the local chain, as the sequencer would check it on Sepolia.
