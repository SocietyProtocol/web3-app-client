import { Stack, Button, Grid, Skeleton } from "@mui/material";
import { useOutpostAccount } from "@/hooks/useOutpostAccount";
import { useMemo, useState } from "react";
import { AccountDetailsEdit } from "./AccountDetailsEdit";
import { AccountSkeleton } from "./AccountSkeleton";
import { AccountSetupProvider } from "./AccountSetupContext";
import { AccountStat } from "./AccountStat";
import { UserCard } from "../User/UserCard";
import { ProfileDataCard } from "../ProfileDataCard/ProfileDataCard";
import { ProfileDataCardSkeleton } from "../ProfileDataCard/ProfileDataCardSkeleton";
import { Address } from "viem";
import { BadgeCard } from "../Badges/BadgeCard";
import { BadgesModal } from "../Badges/BadgesModal";
import { ContentGuard } from "../Bubbles/ContentGuard";
import { parseAsBoolean, useQueryState } from "nuqs";
import { useChainVar } from "@/hooks/useChainVar";
import { tokens } from "@/consts/tokens";
import { useFullBalanceOf } from "@/hooks/erc20/useFullBalance";
import { FormattedNumber } from "../FormattedNumber/FormattedNumber";
import { CardRow } from "../Cards/CardRow";
import { Page } from "../Page/Page";
import { useUserQuery } from "@/data/users/useUserQuery";
import { isEqualCaseInsensitive, truncateAddress } from "@/utils/string";
import { useLegacyAccounts } from "../shared/useLegacyAccounts";
import { canEditProfile, showEditForm } from "./profileEditing";
import { useBadgeTotalSupplies } from "@/data/badges/useBadgeQuantities";
import { useProfileBadges } from "@/data/users/useProfileBadges";

interface AccountDetailsProps {
  address?: Address;
  readonly?: boolean;
}

export const AccountDetails = ({ address, readonly }: AccountDetailsProps) => {
  const { address: accountAddress, ownerAddress } = useOutpostAccount();
  const overrideAddress = address || accountAddress;
  const legacy = useLegacyAccounts();

  const isOwnProfile =
    !address ||
    (!!accountAddress && isEqualCaseInsensitive(address, accountAddress));

  // SPEC, VIP locks and auction bids stay on the wallet (E). For the
  // connected member read the owner wallet; for others only when the legacy
  // map knows it.
  const specHolder = isOwnProfile
    ? (ownerAddress ?? overrideAddress)
    : (legacy.ownerOf(overrideAddress) ?? overrideAddress);
  const specHeldElsewhere =
    !!specHolder &&
    !!overrideAddress &&
    !isEqualCaseInsensitive(specHolder, overrideAddress);

  const { data, isLoading } = useUserQuery(overrideAddress);

  const username = useMemo(
    () =>
      data?.name ??
      (overrideAddress ? truncateAddress(overrideAddress) : "Unknown user"),
    [data?.name, overrideAddress],
  );

  const tokenAddress = useChainVar(tokens.spec);

  const {
    rawBalance: specRawBalance,
    symbol: specSymbol,
    decimals: specDecimals,
    isLoading: isSpecBalanceLoading,
  } = useFullBalanceOf({
    address: specHolder,
    tokenAddress,
  });

  // Badges granted before the migration may still be on the owner wallet
  // (and VIP tiers always are): the profile shows those too.
  const {
    badges: profileBadges,
    onWalletOnly: badgesOnWallet,
    balances: badgeBalances,
    isLoading: areBadgesLoading,
  } = useProfileBadges(
    overrideAddress,
    specHeldElsewhere ? specHolder : undefined,
  );
  const badgesCount = profileBadges.length;

  const badgeIds = useMemo(
    () => profileBadges.map((badge) => badge.id),
    [profileBadges],
  );
  const { supplies: badgeSupplies } = useBadgeTotalSupplies(badgeIds);

  const communityCount = data?.communities?.length;

  const [editRequested, setIsEditing] = useQueryState(
    "edit",
    parseAsBoolean.withDefault(false).withOptions({
      history: "push",
    }),
  );
  const editAccess = {
    readonly,
    profileAddress: address,
    societyAddress: accountAddress,
  };
  const canEdit = canEditProfile(editAccess);
  // `?edit=true` on a profile the viewer cannot edit shows the profile.
  const isEditing = showEditForm({ ...editAccess, editRequested });

  const [isBadgesModalOpen, setIsBadgesModalOpen] = useState(false);

  const toggleEditing = () => {
    setIsEditing((prev) => !prev);
  };

  const handleOpenBadgesModal = () => {
    setIsBadgesModalOpen(true);
  };

  const handleCloseBadgesModal = () => {
    setIsBadgesModalOpen(false);
  };

  if (!overrideAddress) {
    return null;
  }

  if (isLoading) {
    return <AccountSkeleton />;
  }

  return (
    <Page
      title={`${username}'s Profile`}
      rightAction={
        // Lock SPEC button for next phase.
        // !readonly && !isEditing ? (
        //   <Button
        //     variant="contained"
        //     component={Link}
        //     href="/profile/lock-spec"
        //   >
        //     Lock SPEC →
        //   </Button>
        // ) : undefined
        undefined
      }
    >
      {isEditing ? (
        <ContentGuard requireNetwork showBackButton>
          <AccountSetupProvider>
            <AccountDetailsEdit
              onCancel={toggleEditing}
              onSave={toggleEditing}
            />
          </AccountSetupProvider>
        </ContentGuard>
      ) : (
        <Stack spacing={{ xs: 2, sm: 5 }} data-testid="profile-details">
          {/* Stats and Profile Cards */}
          <Grid
            container
            columns={{
              xs: 2,
              md: 4,
            }}
            spacing={{ xs: 2, sm: 3 }}
            overflow="hidden"
          >
            <AccountStat
              label="Total Balance"
              value={
                <FormattedNumber
                  value={specRawBalance.data}
                  suffix={specSymbol.data}
                  scaleDownDecimals={specDecimals.data}
                  component="span"
                  maxDecimals={2}
                  compact
                />
              }
              loading={isSpecBalanceLoading}
              tooltip={
                specHeldElsewhere
                  ? "Total SPEC token balance of the wallet that owns this Society address."
                  : "Total SPEC token balance."
              }
              caption={
                specHeldElsewhere && specHolder ? (
                  <span title={specHolder}>
                    {isOwnProfile ? "held by your wallet" : "held by wallet"}{" "}
                    {truncateAddress(specHolder, 4)}
                  </span>
                ) : undefined
              }
            />

            <AccountStat
              label="Communities"
              value={
                <FormattedNumber
                  value={communityCount}
                  component="span"
                  maxDecimals={2}
                  compact
                />
              }
              loading={isLoading}
              tooltip="Number of communities you are a member of."
            />

            <AccountStat
              label="Badges"
              value={
                <FormattedNumber
                  value={badgesCount}
                  component="span"
                  maxDecimals={2}
                  compact
                />
              }
              loading={isLoading || areBadgesLoading}
              tooltip={
                badgesOnWallet.size > 0
                  ? "Number of badges you have earned, including those still held by the wallet that owns this Society address."
                  : "Number of badges you have earned."
              }
              caption={
                badgesOnWallet.size > 0 && specHolder ? (
                  <span title={specHolder} data-testid="badges-on-wallet">
                    {badgesOnWallet.size} held by{" "}
                    {isOwnProfile ? "your wallet" : "wallet"}{" "}
                    {truncateAddress(specHolder, 4)}
                  </span>
                ) : undefined
              }
            />
          </Grid>
          {/* Profile and Data Cards */}
          <Grid
            container
            columns={{
              xs: 1,
              sm: 2,
            }}
            spacing={{
              xs: 2,
              sm: 3,
            }}
            overflow="hidden"
          >
            <UserCard
              imageUrl={data?.imageUrl}
              bio={data?.bio}
              name={username}
              id={overrideAddress}
            >
              {canEdit && (
                <Button
                  onClick={toggleEditing}
                  variant="outlined"
                  size="small"
                  sx={{ width: { xs: "100%", sm: "auto" } }}
                >
                  Edit
                </Button>
              )}
            </UserCard>

            {isLoading ? (
              <ProfileDataCardSkeleton />
            ) : (
              <ProfileDataCard
                address={overrideAddress}
                profileId={data?.profile?.id}
                readonly={readonly}
              />
            )}
          </Grid>

          <CardRow
            title={
              <>
                Badges held by {username} (
                {isLoading || areBadgesLoading ? (
                  <Skeleton
                    variant="text"
                    width={20}
                    sx={{ display: "inline-block" }}
                  />
                ) : (
                  badgesCount
                )}
                )
              </>
            }
            loading={isLoading || areBadgesLoading}
            testId="profile-badges"
            items={profileBadges}
            renderItem={(badge) => (
              <BadgeCard
                id={badge.id}
                name={badge.name}
                imageUrl={badge.imageUrl}
                isOfficial={badge.isOfficial}
                isCommunity={badge.isCommunity}
                community={badge.community}
                creatorAddress={badge.creatorAddress}
                uri={badge.uri}
                loading={badge.loading}
                count={badgeBalances.get(badge.id)}
                total={badgeSupplies.get(badge.id)}
              />
            )}
            noneFoundText="No badges found"
            andMoreText="And {count} more badges..."
            viewAllText="View All Badges"
            viewAllOnClick={handleOpenBadgesModal}
          />

          <BadgesModal
            open={isBadgesModalOpen}
            onClose={handleCloseBadgesModal}
            username={username}
            badges={profileBadges}
            balances={badgeBalances}
            supplies={badgeSupplies}
          />
        </Stack>
      )}
    </Page>
  );
};
