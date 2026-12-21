import { Address, getAddress, isAddress } from "viem";

/**
 * The `hasInvited[inviter][invitee]` pair that means the connected address
 * already invited the person whose referral code it is about to accept.
 */
export const circularInvitationPairs = (input: {
  address?: string;
  codeInviter?: string;
}): [inviter: Address, invitee: Address][] => {
  const valid = (value?: string): value is string =>
    !!value && isAddress(value, { strict: false });
  if (!valid(input.address) || !valid(input.codeInviter)) return [];

  return [
    [
      getAddress(input.address.toLowerCase()),
      getAddress(input.codeInviter.toLowerCase()),
    ],
  ];
};
