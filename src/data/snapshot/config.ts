import { env } from "@/lib/env";
import { snapshotSpaceConfig } from "@/lib/snapshot/config";
import type { SnapshotSpaceConfig, SnapshotSpaceKey } from "@/lib/snapshot/types";

const overrides = {
  hubUrl: env.snapshotHubUrl,
  sequencerUrl: env.snapshotSequencerUrl,
};

/**
 * The two Snapshot spaces of the governance page. A space is undefined when
 * its link has no "#/s:<id>" or "#/s-tn:<id>" fragment or an endpoint override is invalid;
 * the page then hides its proposal list and keeps the plain Snapshot links.
 * This is the only file of the Snapshot feature that reads env.
 */
export const snapshotSpaces: Record<SnapshotSpaceKey, SnapshotSpaceConfig | undefined> = {
  governance: snapshotSpaceConfig("governance", env.snapshotUrl, overrides),
  spec: snapshotSpaceConfig("spec", env.snapshotSpecUrl, overrides),
};
