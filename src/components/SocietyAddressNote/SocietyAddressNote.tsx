import { Typography, SxProps, Theme } from "@mui/material";
import { Address } from "viem";
import { truncateAddress } from "@/utils/string";

/**
 * Shown next to a member's own Society address (their smart account). The
 * app never moves tokens or ETH out of it: SPEC, VIP locks and auction bids
 * all stay on the wallet. Anything sent to the Society address can only be
 * recovered by hand (a call from the owner wallet, paying gas), so the
 * address is not one to give out for payments.
 */
export const SocietyAddressNote = ({
  ownerAddress,
  sx,
}: {
  ownerAddress: Address;
  sx?: SxProps<Theme>;
}) => (
  <Typography
    variant="caption"
    color="text.secondary"
    component="div"
    data-testid="society-address-note"
    sx={sx}
  >
    Your Outpost identity. Do not send tokens or ETH to it: send them to your
    wallet{" "}
    <span title={ownerAddress} style={{ fontFamily: "monospace" }}>
      {truncateAddress(ownerAddress)}
    </span>
    .
  </Typography>
);
