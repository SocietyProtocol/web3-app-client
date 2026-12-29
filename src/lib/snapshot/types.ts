import type { Address, Hex } from "viem";
export type SnapshotSpaceKey = "governance" | "spec";
export interface SnapshotSpaceConfig { key: SnapshotSpaceKey; spaceId: string; linkUrl: string; linkOrigin: string; hubGraphqlUrl: string; sequencerUrl: string }
export interface HubSpace { id: string; name: string; network: string; voting: { privacy: string | null; type: string | null } | null }
export interface HubProposal { id: string; title: string; start: number; end: number; snapshot: string; state: "pending" | "active" | "closed" | string; type: string; privacy: string; choices: string[]; scores: number[]; scores_total: number; scores_state: string; votes: number; network: string; author: string; created: number }
export interface HubVp { vp: number; vp_state: string }
export interface HubVote { id: string; voter: string; created: number; choice: unknown; vp: number }
export interface VoteEnvelope { address: Address; sig: Hex; data: { domain: { name: "snapshot"; version: "0.1.4" }; types: Record<string, readonly { name: string; type: string }[]>; message: SnapshotVoteMessage } }
export interface SnapshotVoteMessage { from: Address; space: string; timestamp: number; proposal: string; choice: number | Hex; reason: ""; app: string; metadata: "{}" }
