import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { lightAccountAddress } from "@/lib/smart-account";

// RecipientAddressHints only calls custom hooks, so with them mocked it is
// called as a plain function and the hints in its element tree are read
// (react-dom/server cannot be used here; see CardRow.test.tsx).
const hooks = vi.hoisted(() => ({
  useExistingUserIds: vi.fn(),
  useUserQuery: vi.fn(),
}));

vi.mock("@/data/users/useExistingUserIds", () => ({
  useExistingUserIds: hooks.useExistingUserIds,
}));
vi.mock("@/data/users/useUserQuery", () => ({
  useUserQuery: hooks.useUserQuery,
}));
vi.mock("@/hooks/useOutpostAccount", () => ({
  useOutpostAccount: () => ({ address: undefined }),
}));
vi.mock("./useLegacyAccounts", () => ({
  useLegacyAccounts: () => ({ ownerOf: () => undefined }),
}));
vi.mock("wagmi", () => ({
  useBytecode: vi.fn(),
  useTransactionCount: vi.fn(),
}));

const { RecipientAddressHints } = await import("./RecipientAddressHints");

const address = (index: number) =>
  `0x${index.toString(16).padStart(40, "0")}` as const;

/** The hint elements, with the props each one is given. */
const hintsOf = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
  if (Array.isArray(node)) return node.flatMap(hintsOf);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  if ("societyAddress" in node.props) return [node];
  return hintsOf(node.props.children as ReactNode);
};

const render = (addresses: string[], allowReplace?: boolean) =>
  RecipientAddressHints({ addresses, onReplace: () => {}, allowReplace });

describe("RecipientAddressHints", () => {
  beforeEach(() => {
    hooks.useExistingUserIds.mockReset();
    hooks.useUserQuery.mockReset();
  });

  it("looks up the Light Accounts of all its hints together, not one User each", () => {
    const addresses = [1, 2, 3, 4, 5, 6].map(address);
    const societyOf = (index: number) => lightAccountAddress(address(index));
    hooks.useExistingUserIds.mockReturnValue({
      data: [societyOf(2).toLowerCase()],
    });

    const hints = hintsOf(render(addresses));

    expect(hooks.useExistingUserIds).toHaveBeenCalledTimes(1);
    expect(hooks.useExistingUserIds).toHaveBeenCalledWith(
      [1, 2, 3, 4, 5].map(societyOf),
      { enabled: true },
    );
    expect(hooks.useUserQuery).not.toHaveBeenCalled();
    expect(hints.map((hint) => hint.props.societyUserExists)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });

  it("does not look up when Replace is not offered", () => {
    hooks.useExistingUserIds.mockReturnValue({ data: undefined });

    const hints = hintsOf(render([address(1)], false));

    expect(hooks.useExistingUserIds).toHaveBeenCalledWith(
      [lightAccountAddress(address(1))],
      { enabled: false },
    );
    expect(hints.map((hint) => hint.props.societyUserExists)).toEqual([false]);
  });
});
