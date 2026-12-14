import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import { circularInvitationPairs } from "./circularInvitation";

const myWallet = getAddress("0x00000000000000000000000000000000000000a1");
const friendWallet = getAddress("0x00000000000000000000000000000000000000b2");

describe("circularInvitationPairs", () => {
  it("checks whether my address already invited the code inviter", () => {
    expect(
      circularInvitationPairs({
        address: myWallet,
        codeInviter: friendWallet,
      }),
    ).toEqual([[myWallet, friendWallet]]);
  });

  it("accepts lowercase and checksum-less addresses", () => {
    expect(
      circularInvitationPairs({
        address: myWallet.toLowerCase(),
        codeInviter: friendWallet.toLowerCase(),
      }),
    ).toEqual([[myWallet, friendWallet]]);
  });

  it("returns nothing without a valid address or code inviter", () => {
    expect(circularInvitationPairs({ address: myWallet })).toEqual([]);
    expect(
      circularInvitationPairs({ address: myWallet, codeInviter: "0x1234" }),
    ).toEqual([]);
    expect(circularInvitationPairs({ codeInviter: friendWallet })).toEqual([]);
  });
});
