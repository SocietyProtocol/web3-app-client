import { Box, Skeleton, Stack, Typography } from "@mui/material";
import { Avatar } from "../Avatar/Avatar";
import { OptionalLink } from "../OptionalLink/OptionalLink";
import { useMemo } from "react";
import { useAccount } from "wagmi";
import { isEqualCaseInsensitive } from "@/utils/string";
import { UserTagProps } from "./types";
import { UserCardPaper } from "./components";

export const UserTag = ({
  imageUrl,
  name,
  id,
  bio,
  loading = false,
  link = true,
  highlightYou,
}: UserTagProps) => {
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
    <Box
      data-testid={loading ? "user-tag-skeleton" : "user-tag"}
      sx={{
        minWidth: 214,
        width: "100%",
        flex: 0,
      }}
    >
      <OptionalLink
        href={url}
        style={{
          textDecoration: "none",
          display: "block",
          width: "100%",
        }}
      >
        <UserCardPaper
          highlight={highlightYou && isConnectedUser}
          elevation={1}
          size="small"
          sx={{
            px: 1.5,
            py: 1,
            width: "100%",
            minHeight: 74,
            display: "flex",
            alignItems: "center",
          }}
        >
          <Stack
            direction="row"
            spacing={1.5}
            alignItems="center"
            sx={{
              width: "100%",
              minWidth: 0,
              overflow: "hidden",
            }}
          >
            {/* Avatar and Name Section */}

            <Avatar
              userImageUrl={imageUrl}
              address={id}
              size={42}
              loading={loading}
              sx={{ flexShrink: 0 }}
            />

            <Stack
              spacing={0.5}
              sx={{
                minWidth: 0,
                flex: 1,
                overflow: "hidden",
              }}
            >
              {/* Name */}
              {loading ? (
                <Skeleton width={100} />
              ) : (
                <Typography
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
                  title={name ?? undefined}
                >
                  {name}
                </Typography>
              )}

              <Typography
                variant="body2"
                sx={{
                  whiteSpace: "nowrap",
                  color: "text.primary",
                  opacity: 0.6,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  lineHeight: 1.25,
                  fontSize: (theme) => theme.typography.pxToRem(12),
                }}
              >
                {loading ? <Skeleton variant="text" width={150} /> : bio}
              </Typography>
            </Stack>
          </Stack>
        </UserCardPaper>
      </OptionalLink>
    </Box>
  );
};
