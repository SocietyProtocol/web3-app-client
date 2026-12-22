"use client";

import { Box, Button, Stack, Typography } from "@mui/material";
import { Hex } from "viem";
import { LiveRelativeTime } from "@/components/Common/LiveRelativeTime";
import { UserHandle } from "@/components/User/UserHandle";
import { useBurnBadgeMutation } from "@/components/Badges/BurnBadge/useBurnBadgeMutation";
import { Tr } from "./Tr";
import { CommunityMember } from "@/data/community-members/types";
import { useMemo, useState } from "react";
import { CopyButton } from "@/components/CopyButton/CopyButton";
import { useBadgeBalanceOf } from "@/data/badges/useBadgeBalanceOf";
import { burnAllBadgeArgs } from "@/components/Badges/badgeAmount";
import { RevokeMemberDialog } from "./RevokeMemberDialog";

interface CommunityMemberRowProps {
  member: CommunityMember;
  isManager: boolean;
  memberBadgeId?: string;
  memberBadgeImageUrl?: string | null;
  striped?: boolean;
}

export function CommunityMemberRow({
  member,
  isManager,
  memberBadgeId,
  memberBadgeImageUrl,
  striped = false,
}: CommunityMemberRowProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Revoking burns every copy the member holds, so they stop being a member.
  const { data: memberBalance } = useBadgeBalanceOf(
    memberBadgeId && isManager ? (member.user.id as Hex) : undefined,
    memberBadgeId,
  );

  const burnBadge = useBurnBadgeMutation(
    useMemo(
      () => ({
        args:
          memberBadgeId && isManager
            ? burnAllBadgeArgs({
                id: BigInt(memberBadgeId),
                holder: member.user.id as Hex,
                balance: memberBalance,
              })
            : undefined,
        successMessage: `Badge revoked from ${member.user.name ?? member.user.id}`,
        onSuccess: () => setConfirmOpen(false),
      }),

      [
        memberBadgeId,
        isManager,
        member.user.id,
        member.user.name,
        memberBalance,
      ],
    ),
  );

  return (
    <>
      <Tr
        isManager={isManager}
        striped={striped}
        role="row"
        data-testid="community-member-row"
        data-address={member.user.id.toLowerCase()}
      >
        <Stack role="cell" direction="row" alignItems="center" gap={1}>
          <UserHandle
            id={member.user.id as Hex}
            name={member.user.name}
            bio={member.user.bio}
            imageUrl={member.user.imageUrl}
            highlightYou
            showPreview
            size="medium"
            link
          />

          <CopyButton
            textToCopy={member.user.id as Hex}
            tooltipText="Copy address"
          />
        </Stack>

        <Box role="cell">
          {member.joinActivity.timestamp ? (
            <LiveRelativeTime
              timestamp={member.joinActivity.timestamp}
              sx={{
                color: "text.primary",
                fontSize: (theme) => theme.typography.pxToRem(12),
                fontWeight: 500,
              }}
            />
          ) : (
            <Typography
              sx={{
                color: "text.secondary",
                fontSize: (theme) => theme.typography.pxToRem(14),
              }}
            >
              -
            </Typography>
          )}
        </Box>

        {isManager && (
          <Stack role="cell" alignItems="flex-end">
            <Button
              variant="text"
              color="error"
              size="small"
              disableRipple
              disabled={!memberBadgeId || !memberBalance || burnBadge.isLoading}
              onClick={() => setConfirmOpen(true)}
              sx={{
                minWidth: 0,
                "&&": {
                  px: 0,
                  py: 0,
                },
                justifyContent: "flex-end",
                textTransform: "none",
                "&:hover": {
                  backgroundColor: "transparent",
                  textDecoration: "underline",
                },
              }}
            >
              {burnBadge.isLoading ? "Revoking..." : "Revoke"}
            </Button>
          </Stack>
        )}
      </Tr>

      {isManager && (
        <RevokeMemberDialog
          open={confirmOpen}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => burnBadge.execute()}
          memberAddress={member.user.id as Hex}
          memberName={member.user.name}
          memberImageUrl={member.user.imageUrl}
          memberBadgeImageUrl={memberBadgeImageUrl}
          isLoading={burnBadge.isLoading}
          disabled={!memberBadgeId || !memberBalance}
          routeKind={burnBadge.routeKind}
          gas={burnBadge.gas}
          gasLoading={burnBadge.gasLoading}
          gasError={burnBadge.gasError}
        />
      )}
    </>
  );
}
