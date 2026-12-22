"use client";

import {
  Box,
  Stack,
  Avatar,
  Chip,
  Typography,
  Button,
  Skeleton,
  Link,
} from "@mui/material";
import { useAccount } from "wagmi";
import { Logo } from "../icons/Logo";
import { useBadge } from "../../data/badges/useBadge";
import { Dispatch, SetStateAction, useMemo } from "react";
import { OfficialChip } from "./OfficialChip";
import { CommunityChip } from "./CommunityChip";
import { UserTag } from "../User/UserTag";
import { BadgePermissions } from "./BadgePermissions";
import { BadgeManagers } from "./BadgeManagers";
import { getBadgePermissions } from "../../data/badges/utils";
import { BadgeActions } from "./BadgeActions";
import {
  handleBadgeImageError,
  resolveBadgeImageSrc,
} from "./officialBadgeImage";
import { BadgeEditProvider } from "./BadgeEdit/BadgeEditContext";
import { BadgeDetailsEdit } from "./BadgeEdit/BadgeDetailsEdit";
import { ContentGuard } from "../Bubbles/ContentGuard";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import { UserList } from "../User/UserList";
import {
  useBadgeHolderBalances,
  useBadgeTotalSupplies,
} from "@/data/badges/useBadgeQuantities";
import { HolderAmountChip } from "./HolderAmountChip";
import { badgeCreatorTag } from "./badgeCreator";
import { useWagmiReady } from "@/atoms/wagmiReady";

export interface BadgeDetailsProps {
  id: string;
  isEditing: boolean;
  setIsEditing: Dispatch<SetStateAction<boolean>>;
}

export const BadgeDetails = ({
  id,
  isEditing,
  setIsEditing,
}: BadgeDetailsProps) => {
  const wagmiReady = useWagmiReady();
  const { address: userAddress } = useAccount();

  const { data, isLoading } = useBadge(id);

  const showLoader = !wagmiReady || isLoading;

  const holders = useMemo(() => data?.badge?.holders ?? [], [data]);
  const holderIds = useMemo(() => holders.map((holder) => holder.id), [holders]);
  const { balances: holderBalances } = useBadgeHolderBalances(id, holderIds);
  const { supplies } = useBadgeTotalSupplies([id]);
  const totalSupply = supplies.get(id);

  const isManager = useMemo(
    () =>
      Boolean(
        userAddress &&
          data?.badge?.managers?.some(
            (manager) =>
              manager.id.toLowerCase() === userAddress.toLowerCase(),
          ),
      ),
    [data?.badge?.managers, userAddress],
  );

  // The creator comes with the badge (createdBy): no second request.
  const creator = useMemo(() => badgeCreatorTag(data?.badge), [data?.badge]);

  const { canMint, canBurn, canTransfer } = useMemo(
    () =>
      data?.badge && userAddress
        ? getBadgePermissions(data?.badge, userAddress)
        : { canMint: false, canBurn: false, canTransfer: false },
    [data?.badge, userAddress],
  );

  const toggleEditing = () => {
    setIsEditing((prev) => !prev);
  };

  const handleSaveEdit = async () => {
    toggleEditing();
  };

  if (isEditing && isManager) {
    return (
      <Box
        sx={{
          p: { xs: 2, sm: 3 },
          width: "100%",
          overflow: "hidden",
        }}
      >
        <ContentGuard requireNetwork showBackButton>
          <BadgeEditProvider badgeId={id}>
            <BadgeDetailsEdit
              onCancel={toggleEditing}
              onSave={handleSaveEdit}
            />
          </BadgeEditProvider>
        </ContentGuard>
      </Box>
    );
  }

  return (
    <Stack
      spacing={{ xs: 3, md: 3.5 }}
      sx={{
        py: { xs: 2, md: 3 },
        px: { xs: 2, sm: 0 },
        width: "100%",
        alignItems: { xs: "center", sm: "flex-start" },
        position: "relative",
      }}
    >
      {/* Badge Image */}
      <Box sx={{ mt: { xs: 2, md: 3 } }}>
        {showLoader ? (
          <Skeleton
            variant="circular"
            sx={{
              width: { xs: 80, sm: 100, md: 120 },
              height: { xs: 80, sm: 100, md: 120 },
              flexShrink: 0,
            }}
          />
        ) : (
          <Avatar
            src={resolveBadgeImageSrc(
              data?.badge?.imageUrl,
              data?.badge?.name,
              data?.badge?.isOfficial,
            )}
            alt={data?.badge?.name ?? "Badge Image"}
            slotProps={{
              img: { referrerPolicy: "no-referrer" },
            }}
            onError={(e) => {
              handleBadgeImageError(
                e.currentTarget as HTMLImageElement,
                data?.badge?.name,
                data?.badge?.isOfficial,
              );
            }}
            sx={{
              width: { xs: 80, sm: 100, md: 120 },
              height: { xs: 80, sm: 100, md: 120 },
            }}
          />
        )}
      </Box>

      {/* Badge ID, Official/Community Label */}
      <Stack
        direction="row"
        alignItems="center"
        justifyContent={{ xs: "center", sm: "flex-start" }}
        spacing={{ xs: 1, sm: 1.5 }}
        flexWrap="wrap"
        sx={{ gap: { xs: 1, sm: 1.5 } }}
      >
        <Chip
          color={data?.badge?.isOfficial ? "officialBlue" : "default"}
          label={`ID: #${id}`}
          size="small"
          sx={{
            height: { xs: 20, sm: 22 },
            fontSize: { xs: "0.7rem", sm: "0.75rem" },
          }}
        />

        {data?.badge?.isOfficial && (
          <>
            <Logo
              sx={{
                fontSize: { xs: "0.875rem", sm: "1.25rem" },
                color: "text.primary",
              }}
            />
            <OfficialChip size="medium" />
          </>
        )}
        {data?.badge?.isCommunity && <CommunityChip size="medium" />}
      </Stack>

      {/* Badge Name */}
      <Typography
        component="h1"
        variant="h4"
        sx={{
          fontSize: { xs: "1.5rem", sm: "2.0625rem" },
          fontWeight: 400,
          lineHeight: 1.15,
          color: "primary.main",
          textAlign: { xs: "center", sm: "left" },
          px: { xs: 2, sm: 0 },
          wordBreak: "break-word",
          overflow: "hidden",
          textOverflow: "ellipsis",

          maxWidth: {
            xs: "100%",
            sm: "80%",
            md: 640,
            lg: 800,
            xl: 1000,
          },
        }}
      >
        {showLoader ? <Skeleton width={150} /> : data?.badge?.name}
      </Typography>

      {/* Badge Description */}
      <Typography
        variant="body1"
        color="text.secondary"
        sx={{
          textAlign: { xs: "center", sm: "left" },
          px: { xs: 2, sm: 0 },
          maxWidth: { xs: "100%", sm: 560 },
          wordBreak: "break-word",
          fontStyle: data?.badge?.description ? "normal" : "italic",
        }}
      >
        {showLoader ? (
          <Skeleton width={280} />
        ) : (
          data?.badge?.description || "No description provided"
        )}
      </Typography>

      {/* IPFS Metadata Link */}
      {data?.badge?.uri && (
        <Link
          href={data.badge.uri}
          target="_blank"
          rel="noopener noreferrer"
          variant="body2"
          color="text.primary"
          sx={{
            mt: -1,
            display: "inline-flex",
            alignItems: "center",
            gap: 0.5,
          }}
        >
          View Metadata <OpenInNewIcon sx={{ fontSize: 16 }} />
        </Link>
      )}

      {/* Creator Handle and Manage Button */}
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={{ xs: 2, sm: 4 }}
        alignItems="center"
        justifyContent={{ xs: "center", sm: "flex-start" }}
        data-testid="badge-creator"
      >
        {creator && (
          <UserTag
            id={creator.id}
            loading={showLoader}
            name={creator.name}
            imageUrl={creator.imageUrl}
            bio={creator.bio}
            link
          />
        )}
        {isManager && (
          <Button
            variant="outlined"
            color="primary"
            size="small"
            onClick={() => setIsEditing(true)}
            sx={{
              textTransform: "none",
              fontWeight: 600,
              width: { xs: "100%", sm: 160 },
              maxWidth: { xs: 300, sm: 160 },
            }}
          >
            Manage
          </Button>
        )}
      </Stack>

      {/* Permissions */}
      <Stack
        spacing={1.5}
        sx={{
          width: "100%",
          maxWidth: 575,
        }}
      >
        <BadgePermissions
          label="Who can Mint:"
          tooltip="Holders of this badge have permission to mint new badges."
          isLoading={showLoader}
          permissionBadges={data?.badge?.minters}
        />
        <BadgePermissions
          label="Who can Burn:"
          tooltip="Holders of this badge have permission to burn badges."
          isLoading={showLoader}
          permissionBadges={data?.badge?.burners}
        />
        <BadgePermissions
          label="Who can Transfer:"
          tooltip="Holders of this badge have permission to transfer badges."
          isLoading={showLoader}
          permissionBadges={data?.badge?.transferers}
        />
        <BadgeManagers
          label="Who can Manage:"
          tooltip="Managers can mint and burn this badge, and update its settings."
          loading={showLoader}
          managers={data?.badge?.managers}
        />
        <Box paddingTop={4}>
          <BadgeActions
            id={id}
            loading={showLoader}
            canMint={canMint}
            canBurn={canBurn}
            canTransfer={canTransfer}
          />
        </Box>
      </Stack>

      {/* Holders Section */}
      <UserList
        title="Holders"
        testId="badge-holders"
        modalTitle={`Holders of ${data?.badge?.name ?? "Badge"}`}
        users={holders}
        renderUserExtra={(user) => {
          const count = holderBalances.get(user.id.toLowerCase());
          return count === undefined ? null : (
            <HolderAmountChip count={count} total={totalSupply} />
          );
        }}
        loading={showLoader}
        noUsersFoundText="No holders found"
        viewAllButtonText="View All Holders"
        andMoreText="And {count} more holders..."
        enableSearch
        enableSort
      />
    </Stack>
  );
};
