"use client";

import {
  Avatar,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import { Hex } from "viem";
import { resolveImageSrc } from "@/components/Avatar/ImageDisplay";
import { GasEstimation } from "@/components/Transaction/GasEstimation";
import { TransactionButton } from "@/components/Transaction/TransactionButton";
import { truncateAddress } from "@/utils/string";
import type { WriteRouteKind } from "@/lib/payment-label";

export interface RevokeMemberDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  memberAddress: Hex;
  memberName?: string | null;
  memberImageUrl?: string | null;
  memberBadgeImageUrl?: string | null;
  isLoading: boolean;
  disabled?: boolean;
  routeKind?: WriteRouteKind;
  gas?: bigint;
  gasLoading?: boolean;
  gasError?: boolean;
}

export function RevokeMemberDialog({
  open,
  onClose,
  onConfirm,
  memberAddress,
  memberName,
  memberImageUrl,
  memberBadgeImageUrl,
  isLoading,
  disabled = false,
  routeKind,
  gas,
  gasLoading,
  gasError,
}: RevokeMemberDialogProps) {
  const shortAddress = truncateAddress(memberAddress, 6);
  const avatarSrc =
    resolveImageSrc(memberImageUrl ?? memberBadgeImageUrl) ?? "/badge.svg";

  return (
    <Dialog
      open={open}
      onClose={isLoading ? undefined : onClose}
      fullWidth
      maxWidth="xs"
      aria-labelledby="revoke-member-dialog-title"
      slotProps={{
        paper: {
          sx: {
            maxWidth: 480,
            width: "100%",
            borderRadius: "16px",
            backgroundColor: "background.page",
            backgroundImage: "none",
            p: { xs: 2, sm: 3 },
          },
        },
      }}
    >
      <DialogTitle
        id="revoke-member-dialog-title"
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          p: 0,
          mb: 2.5,
          fontSize: (theme) => theme.typography.pxToRem(18),
          fontWeight: 700,
          color: "text.primary",
        }}
      >
        Revoke Member Badge
        <IconButton
          onClick={onClose}
          disabled={isLoading}
          size="small"
          aria-label="close"
          sx={{ color: "text.secondary" }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ p: 0 }}>
        <Stack spacing={2.5}>
          {/* Member summary */}
          <Stack
            direction="row"
            spacing={1.5}
            alignItems="center"
            sx={{
              px: 1.5,
              py: 1.25,
              minHeight: 56,
              borderRadius: "8px",
              backgroundColor: "#1a1a1a",
            }}
          >
            <Avatar
              src={avatarSrc}
              alt={memberName ?? shortAddress}
              sx={{ width: 36, height: 36, flexShrink: 0 }}
              slotProps={{
                img: {
                  referrerPolicy: "no-referrer",
                  onError: (e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = "/badge.svg";
                  },
                },
              }}
            >
              {memberName ? memberName.charAt(0).toUpperCase() : undefined}
            </Avatar>
            <Stack spacing={0.25} sx={{ minWidth: 0 }}>
              <Typography
                sx={{
                  fontSize: (theme) => theme.typography.pxToRem(13),
                  fontWeight: 500,
                  color: "primary.main",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {memberName ? `${memberName} (${shortAddress})` : shortAddress}
              </Typography>
              <Typography
                sx={{
                  fontSize: (theme) => theme.typography.pxToRem(12),
                  color: "text.secondary",
                }}
              >
                Member Badge · Soulbound
              </Typography>
            </Stack>
          </Stack>

          {/* Irreversible warning */}
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1,
              px: 1.5,
              py: 1.25,
              minHeight: 52,
              borderRadius: "8px",
              backgroundColor: "rgba(255, 123, 123, 0.08)",
              border: "1px solid #ff7b7b",
            }}
          >
            <ErrorOutlineIcon
              sx={{ color: "#ff7b7b", fontSize: 18, flexShrink: 0 }}
            />
            <Typography
              sx={{
                fontSize: (theme) => theme.typography.pxToRem(13),
                color: "#ff7b7b",
              }}
            >
              This action is irreversible. The badge will be burned.
            </Typography>
          </Box>
        </Stack>
        <GasEstimation
          routeKind={routeKind}
          value={gas}
          isLoading={gasLoading}
          isError={gasError}
          sx={{ mt: 1.5 }}
        />
      </DialogContent>

      <DialogActions sx={{ p: 0, mt: 2.5, gap: 1.5 }}>
        <Button
          variant="outlined"
          onClick={onClose}
          disabled={isLoading}
          sx={{
            flex: 1,
            height: 44,
            borderRadius: "22px",
            borderColor: "#4d4d4d",
            color: "#b3b3b3",
            textTransform: "none",
            "&:hover": {
              borderColor: "text.primary",
              color: "text.primary",
            },
          }}
        >
          Cancel
        </Button>
        <Box sx={{ flex: 1, "& > .MuiStack-root": { width: "100%" } }}>
          <TransactionButton
            variant="contained"
            color="error"
            fullWidth
            disabled={disabled}
            loading={isLoading}
            loadingText="Revoking..."
            onClick={onConfirm}
            sx={{
              height: 44,
              borderRadius: "22px",
              backgroundColor: "#ff7b7b",
              color: "primary.contrastText",
              textTransform: "none",
              "&:hover": {
                backgroundColor: "#ff9f9f",
              },
            }}
          >
            Confirm Revoke
          </TransactionButton>
        </Box>
      </DialogActions>
    </Dialog>
  );
}
