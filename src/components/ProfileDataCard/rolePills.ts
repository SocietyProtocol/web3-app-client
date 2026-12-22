import { ProtocolRole } from "../../../.graphclient";

export interface RolePillConfig {
  role: Exclude<ProtocolRole, "NONE">;
  label: string;
  backgroundColor: string;
  color: string;
}

export const PROTOCOL_ROLE_PILLS: Record<
  Exclude<ProtocolRole, "NONE">,
  RolePillConfig
> = {
  GOVERNOR: {
    role: "GOVERNOR",
    label: "Governor",
    backgroundColor: "#9674c2",
    color: "#e4cfff",
  },
  CORE_TEAM: {
    role: "CORE_TEAM",
    label: "Core Team",
    backgroundColor: "#008c73",
    color: "#2bffd9",
  },
  MODERATOR: {
    role: "MODERATOR",
    label: "Moderator",
    backgroundColor: "#7a7a7a",
    color: "#cacaca",
  },
  CONTRIBUTOR: {
    role: "CONTRIBUTOR",
    label: "Contributor",
    backgroundColor: "#454545",
    color: "#cacaca",
  },
  ADVISOR: {
    role: "ADVISOR",
    label: "Advisor",
    backgroundColor: "#126291",
    color: "#c8e1f0",
  },
};

export function getRolePills(
  protocolRoles?: readonly (ProtocolRole | string)[] | null,
): RolePillConfig[] {
  if (!protocolRoles || protocolRoles.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const pills: RolePillConfig[] = [];

  for (const role of protocolRoles) {
    if (!role || role === "NONE" || seen.has(role)) {
      continue;
    }
    const config = PROTOCOL_ROLE_PILLS[role as Exclude<ProtocolRole, "NONE">];
    if (config) {
      seen.add(role);
      pills.push(config);
    }
  }

  return pills;
}
