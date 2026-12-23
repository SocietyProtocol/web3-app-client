import {
  Avatar,
  Chip,
  Link,
  Paper,
  Skeleton,
  Stack,
  styled,
  Typography,
} from "@mui/material";
import { Logo } from "../icons/Logo";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import { Hex } from "viem";
import { BadgeData } from "../../data/badges/types";
import { OptionalLink } from "../OptionalLink/OptionalLink";
import { OfficialChip } from "./OfficialChip";
import { CommunityChip } from "./CommunityChip";
import { IndividualChip } from "./IndividualChip";
import { UserHandle } from "../User/UserHandle";
import { resolveImageSrc } from "@/components/Avatar/ImageDisplay";
import { formatBadgeCount } from "@/data/badges/quantity";

export interface BadgeCardProps extends Partial<BadgeData> {
  loading?: boolean;
  readonly?: boolean;
  /**
   * How many of this badge the viewed account holds (ERC-1155 balance).
   * Shown with `total` as an "X / N" counter at the bottom of the card for
   * every badge, since any badge can be minted to the same account twice.
   * Both `count` and `total` must be provided.
   */
  count?: bigint;
  /** Total supply of this badge. */
  total?: bigint;
}

type BadgeOutline = "official" | "community" | "individual";

const StyledBadgeCard = styled(Paper, {
  shouldForwardProp: (prop) => prop !== "outline",
})<{
  outline?: BadgeOutline;
}>(({ theme, outline }) => ({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: theme.spacing(1),
  padding: theme.spacing(1),
  borderRadius: 8,
  boxShadow: "none",
  width: "100%",
  minHeight: "200px",

  background: theme.palette.background.page,
  border: `1px solid ${theme.palette.border.card}`,

  ...(outline === "official" && {
    border: "none",
    ...theme.mixins.borderGradient("8px", "officialBlue"),
    ...theme.mixins.backgroundGradient("135deg", "officialBlue"),
  }),

  ...(outline === "community" && {
    border: `1px solid ${theme.palette.success.main}`,
  }),

  ...(outline === "individual" && {
    border: `1px solid ${theme.palette.silver.light}`,
  }),
}));

export const BadgeCard = ({
  id,
  name,
  isOfficial,
  isCommunity,
  community,
  createdBy,
  uri,
  loading = false,
  imageUrl,
  readonly = false,
  count,
  total,
}: BadgeCardProps) => {
  const showCounter = count !== undefined && total !== undefined;
  const isIndividual = !isOfficial && !isCommunity;
  const outline: BadgeOutline | undefined = loading
    ? undefined
    : isOfficial
      ? "official"
      : isCommunity
        ? "community"
        : "individual";
  return (
    <StyledBadgeCard
      outline={outline}
      // For browser tests: one card per badge, addressed by its id.
      data-testid="badge-card"
      data-badge-id={loading ? undefined : id}
    >
      {/* Badge ID and Official Label */}
      <Stack
        width="100%"
        p={0.5}
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        position="relative"
        sx={{ flexShrink: 0 }}
      >
        {loading ? (
          <Skeleton width={50} />
        ) : (
          <Chip
            color={isOfficial ? "officialBlue" : "default"}
            label={`ID: #${id}`}
            size="small"
            sx={{
              fontSize: (theme) => theme.typography.pxToRem(10),
              letterSpacing: "2%",
              height: 18,
              minWidth: 58,
              "& .MuiChip-label": {
                px: 1.5,
                lineHeight: "18px",
              },
            }}
          />
        )}

        {isOfficial && !loading && (
          <Logo
            sx={{
              position: "absolute",
              left: "50%",
              transform: "translateX(-50%)",
              fontSize: 20,
              color: "text.primary",
            }}
          />
        )}

        {loading ? (
          <Skeleton width={50} />
        ) : isCommunity ? (
          <CommunityChip isOfficial={isOfficial} />
        ) : isOfficial ? (
          <OfficialChip />
        ) : (
          isIndividual && <IndividualChip />
        )}
      </Stack>

      {/* Badge Image */}
      {loading ? (
        <Skeleton
          variant="circular"
          width={52}
          height={52}
          sx={{
            flexShrink: 0,
          }}
        />
      ) : (
        <OptionalLink
          href={readonly ? undefined : `/badges/${id}`}
          style={{
            flexShrink: 0,
            display: "inline-flex",
          }}
        >
          <Avatar
            src={
              resolveImageSrc(imageUrl) ??
              (isOfficial ? "/official-badge.svg" : "/badge.svg")
            }
            alt={name}
            sx={{ width: 52, height: 52, flexShrink: 0 }}
            slotProps={{
              img: { referrerPolicy: "no-referrer" },
            }}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = isOfficial
                ? "/official-badge.svg"
                : "/badge.svg";
            }}
          />
        </OptionalLink>
      )}

      {/* Title */}
      {loading ? (
        <Skeleton width="80%" />
      ) : (
        <OptionalLink
          href={readonly ? undefined : `/badges/${id}`}
          style={{
            width: "100%",
            maxWidth: "185px",
            flexShrink: 0,
            textDecoration: "none",
          }}
        >
          <Typography
            component="span"
            variant="body2"
            sx={{
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "normal",
              overflowWrap: "anywhere",
              fontWeight: 700,
              lineHeight: "18px",
              color: "text.primary",
              textAlign: "center",
              minHeight: 36,
            }}
            title={name}
          >
            {name}
          </Typography>
        </OptionalLink>
      )}

      {/* Created By */}
      {loading ? (
        <Skeleton variant="text" width={70} height={10} />
      ) : (
        createdBy?.id && (
          <Stack
            width="100%"
            p={0.5}
            direction="row"
            spacing={0.5}
            alignItems="center"
            justifyContent="center"
            sx={{ flexShrink: 0 }}
          >
            <Typography
              component="span"
              sx={{
                color: "text.primary",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                fontWeight: 500,
                fontSize: (theme) => theme.typography.pxToRem(10),
              }}
            >
              CREATED BY
            </Typography>
            {createdBy?.id ? (
              <UserHandle
                id={createdBy.id as Hex}
                name={createdBy.name}
                bio={createdBy.bio}
                imageUrl={createdBy.imageUrl}
                size="small"
                highlightYou
                showPreview
                link={!readonly}
              />
            ) : (
              "Unknown"
            )}
          </Stack>
        )
      )}

      {/* Metadata URL */}
      {loading ? (
        <Skeleton variant="text" width="90%" height={10} />
      ) : (
        uri && (
          <Link
            href={uri}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              textDecoration: "none",
              width: "100%",
              textAlign: "center",
              flexShrink: 0,
            }}
          >
            <Typography
              component="span"
              sx={{
                lineHeight: 1,
                color: "text.primary",
                fontSize: "0.75rem",
              }}
            >
              View Metadata
            </Typography>
            <OpenInNewIcon
              sx={{ fontSize: 16, verticalAlign: "middle", ml: 0.5 }}
            />
          </Link>
        )
      )}

      {/* Held amount over total supply (e.g. 2 / 15) */}
      {!loading && showCounter && (
        <Chip
          data-testid="badge-card-amount"
          // Exact numbers behind the label: units held and the total supply.
          data-count={count.toString()}
          data-total={total.toString()}
          label={formatBadgeCount(count, total)}
          size="small"
          sx={{
            mt: "auto",
            flexShrink: 0,
            fontSize: (theme) => theme.typography.pxToRem(10),
            height: 18,
            "& .MuiChip-label": {
              px: 1.5,
              lineHeight: "18px",
            },
          }}
        />
      )}
    </StyledBadgeCard>
  );
};
