import { Skeleton, Stack, Tooltip, Typography } from "@mui/material";
import { AddressDisplay as AddressDisplay } from "../AddressDisplay/AddressDisplay";
import { UserCardProps } from "./types";
import { UserCardPaper } from "./components";
import { UserAvatar } from "../Avatar/UserAvatar";
import { OptionalLink } from "../OptionalLink/OptionalLink";
import { useAccount } from "wagmi";
import { useMemo } from "react";
import { isEqualCaseInsensitive } from "@/utils/string";
import { Hex } from "viem";

export const UserCard = ({
  imageUrl,
  name,
  id,
  bio,
  children,
  showAddress = false,
  readonly = false,
  loading = false,
  size = "large",
  highlightYou = false,
  link = false,
  testId,
}: UserCardProps) => {
  const { address: connectedAddress } = useAccount();

  const isConnectedUser = useMemo(
    () =>
      !!id &&
      !!connectedAddress &&
      isEqualCaseInsensitive(id, connectedAddress),
    [id, connectedAddress],
  );

  const url = useMemo(() => {
    if (!link) return false;

    if (isConnectedUser) {
      return `/profile`;
    }

    return id ? `/user/${id.toLowerCase()}` : false;
  }, [isConnectedUser, id, link]);

  return (
    <OptionalLink
      href={url}
      aria-label={
        (name ?? id) ? `User profile link for ${name ?? id}` : undefined
      }
    >
      <UserCardPaper
        elevation={1}
        size={size}
        highlight={highlightYou && isConnectedUser}
        data-testid={testId}
        data-address={testId && !loading ? id?.toLowerCase() : undefined}
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          px: size === "large" ? 1.5 : 1,
          py: size === "large" ? 2 : 1,
          overflow: "hidden",
        }}
      >
        <Stack
          spacing={size === "large" ? 2 : 1}
          alignItems="center"
          sx={{
            width: "100%",
          }}
        >
          {/* Avatar and Name Section */}

          <UserAvatar
            imageUrl={imageUrl}
            address={id}
            size={size === "large" ? 54 : 36}
            loading={loading}
            sx={{ flexShrink: 0 }}
          />

          {/* Name */}
          {loading ? (
            <Skeleton width={100} />
          ) : (
            <Tooltip title={name ?? undefined} arrow>
              <Typography
                component="span"
                variant="body2"
                sx={{
                  fontWeight: 700,
                  lineHeight: 1.2,
                  color: "text.primary",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  maxWidth: "100%",
                }}
              >
                {name}
              </Typography>
            </Tooltip>
          )}

          {/* Address */}
          {showAddress &&
            (id && !loading ? (
              <AddressDisplay
                address={id as Hex}
                showCopy={!readonly && !link}
                showLink={!readonly && !link}
                truncate
                size="small"
              />
            ) : (
              <Skeleton variant="text" width={100} />
            ))}

          {size === "large" && (
            <Typography
              variant="body2"
              sx={{
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                textAlign: "center",
                px: 0.5,
                width: "100%",
                fontSize: (theme) => theme.typography.pxToRem(12),
                lineHeight: 1.4,
                color: "text.primary",
                opacity: 0.7,
              }}
            >
              {loading ? <Skeleton variant="text" width={150} /> : bio}
            </Typography>
          )}

          {children}
        </Stack>
      </UserCardPaper>
    </OptionalLink>
  );
};
