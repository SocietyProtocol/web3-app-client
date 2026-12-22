"use client";

import { Button, Stack, Theme, Tooltip, Typography } from "@mui/material";
import { ConnectButtonSkeleton } from "./ConnectButtonSkeleton";
import { connectButtonView } from "./connectButtonView";
import { useWagmiReady } from "@/atoms/wagmiReady";
import type { SxProps } from "@mui/system";
import type { ButtonPropsVariantOverrides } from "@mui/material/Button";
import { OverridableStringUnion } from "@mui/types";
import { ConnectButton as RainbowConnectButton } from "@rainbow-me/rainbowkit";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ErrorIcon from "@mui/icons-material/Error";
import { UserAvatar } from "../Avatar/UserAvatar";
import { useUserQuery } from "@/data/users/useUserQuery";
import { mergeSx } from "@/utils/sx";
import { useAccount } from "wagmi";

interface ConnectButtonProps {
  sx?: SxProps<Theme>;
  fullWidth?: boolean;
  variant?: OverridableStringUnion<
    "text" | "outlined" | "contained",
    ButtonPropsVariantOverrides
  >;
}

export const ConnectButton = ({
  sx,
  fullWidth,
  variant,
}: ConnectButtonProps) => {
  const { address } = useAccount();
  const wagmiReady = useWagmiReady();
  const { data, isLoading } = useUserQuery(address);

  return (
    <RainbowConnectButton.Custom>
      {({
        account,
        chain,
        openAccountModal,
        openChainModal,
        mounted,
        openConnectModal,
      }) => {
        const view = connectButtonView({
          mounted,
          wagmiReady,
          hasAccount: !!account,
          userLoading: isLoading,
        });

        if (view === "skeleton") {
          return <ConnectButtonSkeleton fullWidth={fullWidth} sx={sx} />;
        }

        if (view === "connect") {
          return (
            <Button
              variant={variant || "outlined"}
              onClick={openConnectModal}
              data-testid="wallet-connect"
              sx={sx}
              fullWidth={fullWidth}
            >
              <Typography component="span" whiteSpace="nowrap">
                Connect
                <Typography
                  component="span"
                  sx={{
                    display: { xs: "none", sm: "inline" },
                  }}
                >
                  {" "}
                  Wallet
                </Typography>
              </Typography>
            </Button>
          );
        }

        if (!account) {
          return null;
        }

        return (
          <Tooltip
            title={
              chain?.unsupported ? "Wrong network — click to switch" : undefined
            }
            arrow
          >
            <Button
              variant={variant || "wallet"}
              onClick={chain?.unsupported ? openChainModal : openAccountModal}
              data-testid="wallet-account-button"
              sx={mergeSx(
                sx,
                chain?.unsupported && {
                  border: (theme) => `1px solid ${theme.palette.error.dark}`,
                },
              )}
              fullWidth={fullWidth}
            >
              <Stack
                direction="row"
                alignItems="center"
                flexGrow={1}
                minWidth={0}
                spacing={{ xs: 0.5, sm: 0.75, md: 1 }}
              >
                {/* Not <Avatar>: it would ask for this same User query
                    with an observer of its own, and a new observer on a
                    failed query fetches it again on mount, which puts this
                    button back into its skeleton, and so on forever. */}
                <UserAvatar
                  address={account.address}
                  imageUrl={data?.imageUrl}
                  size={26}
                  loading={isLoading}
                />
                <Typography
                  component="span"
                  whiteSpace="nowrap"
                  flexGrow={1}
                  textAlign="left"
                  minWidth={0}
                  overflow="hidden"
                  textOverflow="ellipsis"
                  title={data?.name || undefined}
                  sx={{
                    fontFamily: "var(--font-inter), sans-serif",
                    fontSize: { xs: "0.75rem", sm: "0.875rem", md: "1rem" },
                    fontWeight: data?.name ? 700 : 400,
                    color: "text.primary",
                  }}
                >
                  {data?.name || account.displayName}
                </Typography>
                {chain?.unsupported ? (
                  <ErrorIcon
                    sx={{
                      ml: { xs: 0, sm: 0.5 },
                      fontSize: { xs: "1rem", sm: "1.25rem", md: "1.5rem" },
                      color: "error.dark",
                    }}
                  />
                ) : (
                  <ExpandMoreIcon
                    fontSize="small"
                    sx={{
                      ml: { xs: 0, sm: 0.5 },
                      fontSize: { xs: "1rem", sm: "1.25rem", md: "1.5rem" },
                    }}
                  />
                )}
              </Stack>
            </Button>
          </Tooltip>
        );
      }}
    </RainbowConnectButton.Custom>
  );
};
