"use client";

import { Avatar, Skeleton, Stack, Tooltip, Typography } from "@mui/material";
import NextLink from "next/link";
import { resolveImageSrc } from "@/components/Avatar/ImageDisplay";
import { holdersLabel } from "./holdersLabel";

export interface CommunityBadgeProps {
  id?: string;
  name?: string;
  imageUrl?: string | null;
  isOfficial?: boolean;
  /** A BigInt field: the subgraph sends it as a string. */
  holdersCount?: number | string | null;
  loading?: boolean;
}

export function CommunityBadge({
  id,
  name,
  imageUrl,
  isOfficial,
  holdersCount,
  loading,
}: CommunityBadgeProps) {
  const avatar = (
    <Avatar
      src={
        resolveImageSrc(imageUrl) ??
        (isOfficial ? "/official-badge.svg" : "/badge.svg")
      }
      alt={name}
      sx={{ width: 52, height: 52 }}
      slotProps={{
        img: { referrerPolicy: "no-referrer" },
      }}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).src = isOfficial
          ? "/official-badge.svg"
          : "/badge.svg";
      }}
    />
  );

  return (
    <Stack
      spacing={0.875}
      alignItems="flex-start"
      justifyContent="center"
      data-testid={loading ? undefined : "community-badge"}
      data-badge-id={loading ? undefined : id}
      sx={{
        width: "100%",
        minHeight: 134,
        px: 2,
        py: 1.75,
        borderRadius: "12px",
        backgroundColor: "background.paperDark",
        border: 1,
        borderColor: "border.card",
        overflow: "hidden",
      }}
    >
      {loading ? (
        <Skeleton
          variant="circular"
          width={52}
          height={52}
          sx={{ flexShrink: 0 }}
        />
      ) : (
        <NextLink
          href={`/badges/${id}`}
          style={{ display: "flex", flexShrink: 0 }}
        >
          {avatar}
        </NextLink>
      )}

      {loading ? (
        <Skeleton width={80} height={14} />
      ) : (
        <Tooltip title={name ?? "Badge Name"} placement="bottom">
          <NextLink
            href={`/badges/${id}`}
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              maxWidth: "100%",
            }}
          >
            <Typography
              component="span"
              variant="body2"
              sx={{
                fontSize: 14,
                color: "text.primary",
                fontWeight: 500,
                textAlign: "left",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {name}
            </Typography>
          </NextLink>
        </Tooltip>
      )}

      {loading ? (
        <Skeleton width={60} height={12} />
      ) : (
        <Typography
          variant="caption"
          sx={{
            fontSize: 11,
            color: "success.contrastText",
            lineHeight: "18px",
          }}
        >
          {holdersLabel(holdersCount)}
        </Typography>
      )}
    </Stack>
  );
}
