import { describe, expect, it } from "vitest";
import { canEditProfile, showEditForm } from "./profileEditing";

const wallet = "0x9ba704115f0ed3a431a025ffa0525fdd1d507c3c";
const other = "0x1111111111111111111111111111111111111111";

describe("canEditProfile", () => {
  it("allows editing the member's own profile on /profile", () => {
    expect(canEditProfile({ connectedAddress: wallet })).toBe(true);
  });

  it("allows editing when the page shows the connected wallet", () => {
    expect(
      canEditProfile({
        profileAddress: wallet.toUpperCase(),
        connectedAddress: wallet,
      }),
    ).toBe(true);
  });

  it("never edits on a read-only page", () => {
    expect(canEditProfile({ readonly: true, connectedAddress: wallet })).toBe(
      false,
    );
    expect(
      canEditProfile({
        readonly: true,
        profileAddress: wallet,
        connectedAddress: wallet,
      }),
    ).toBe(false);
    expect(canEditProfile({ readonly: true, profileAddress: other })).toBe(
      false,
    );
  });

  it("does not edit someone else's profile", () => {
    expect(
      canEditProfile({ profileAddress: other, connectedAddress: wallet }),
    ).toBe(false);
  });

  it("does not edit a shown profile without a connected wallet", () => {
    expect(canEditProfile({ profileAddress: other })).toBe(false);
  });
});

describe("showEditForm", () => {
  it("shows the form on /profile when ?edit=true", () => {
    expect(showEditForm({ editRequested: true, connectedAddress: wallet })).toBe(
      true,
    );
  });

  it("does not show the form without ?edit=true", () => {
    expect(
      showEditForm({ editRequested: false, connectedAddress: wallet }),
    ).toBe(false);
  });

  it("ignores ?edit=true on a read-only page", () => {
    expect(
      showEditForm({
        editRequested: true,
        readonly: true,
        profileAddress: other,
        connectedAddress: wallet,
      }),
    ).toBe(false);
    expect(
      showEditForm({
        editRequested: true,
        readonly: true,
        profileAddress: other,
      }),
    ).toBe(false);
  });

  it("ignores ?edit=true on someone else's profile", () => {
    expect(
      showEditForm({
        editRequested: true,
        profileAddress: other,
        connectedAddress: wallet,
      }),
    ).toBe(false);
  });
});
