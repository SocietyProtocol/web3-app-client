import { useCallback } from "react";
import { Box, IconButton, Stack, Typography, TextField } from "@mui/material";
import CancelIcon from "@mui/icons-material/Cancel";
import ContentPasteIcon from "@mui/icons-material/ContentPaste";
import { useSnackbar } from "notistack";
import { useAccount } from "wagmi";
import { Controller } from "react-hook-form";
import { AvatarInput } from "./AvatarInput";
import { truncateAddress } from "@/utils/string";
import { useAccountSetup } from "./AccountSetupContext";

export const AccountInfoStep = () => {
  const {
    form,
    getServerFieldError,
    reset,
    referralCode,
    setReferralCode,
    referralError,
    isValidatingReferral,
  } = useAccountSetup();
  const { address } = useAccount();
  const { enqueueSnackbar } = useSnackbar();

  const handlePasteReferral = useCallback(async () => {
    if (!navigator?.clipboard?.readText) {
      enqueueSnackbar("Clipboard access is not available in this browser.", {
        variant: "error",
      });
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      setReferralCode(text.trim());
    } catch {
      enqueueSnackbar("Unable to read from clipboard. Please paste manually.", {
        variant: "error",
      });
    }
  }, [enqueueSnackbar, setReferralCode]);

  const handleClearReferral = useCallback(() => {
    setReferralCode("");
  }, [setReferralCode]);

  return (
    <Stack spacing={{ xs: 2, sm: 3 }} data-testid="onboarding-form">
      {/* Account Details Header */}
      <Typography variant="h6">
        Account details {address && truncateAddress(address)}
      </Typography>

      {/* Avatar Section */}
      <Controller
        name="imageUrl"
        control={form.control}
        render={({ field, fieldState }) => {
          const serverError = getServerFieldError("imageUrl");
          const error = fieldState.error?.message || serverError;
          const onChange = (value: string | null) => {
            field.onChange(value);
            reset();
          };

          return (
            <AvatarInput
              value={field.value ?? null}
              onChange={onChange}
              error={Boolean(error)}
              helperText={error}
            />
          );
        }}
      />

      {/* Name Field */}
      <Box>
        <Typography
          variant="body1"
          sx={{ mb: { xs: 1, sm: 2 }, fontWeight: 500 }}
        >
          Choose a name
        </Typography>
        <Controller
          name="name"
          control={form.control}
          render={({ field, fieldState }) => {
            const serverError = getServerFieldError("name");
            const error = fieldState.error?.message || serverError;
            const onChange = (value: string) => {
              field.onChange(value);
              reset();
            };
            return (
              <TextField
                fullWidth
                placeholder="Name / Nickname"
                {...field}
                onChange={(e) => onChange(e.target.value)}
                error={Boolean(error)}
                helperText={
                  error || `${(form.watch("name") || "").length}/100 characters`
                }
                slotProps={{
                  htmlInput: { "data-testid": "onboarding-name-input" },
                }}
              />
            );
          }}
        />
      </Box>

      {/* Bio Field */}
      <Box>
        <Typography
          variant="body1"
          sx={{ mb: { xs: 1, sm: 2 }, fontWeight: 500 }}
        >
          Write a short bio
        </Typography>
        <Controller
          name="bio"
          control={form.control}
          render={({ field, fieldState }) => {
            const serverError = getServerFieldError("bio");
            const error = fieldState.error?.message || serverError;
            const onChange = (value: string) => {
              field.onChange(value);
              reset();
            };
            return (
              <TextField
                fullWidth
                multiline
                rows={4}
                placeholder="Tell us more about you."
                {...field}
                onChange={(e) => onChange(e.target.value)}
                error={Boolean(error)}
                helperText={
                  error || `${(form.watch("bio") || "").length}/500 characters`
                }
                slotProps={{
                  htmlInput: { "data-testid": "onboarding-bio-input" },
                }}
              />
            );
          }}
        />
      </Box>

      {/* Optional Referral Code Field */}
      <Box>
        <Typography
          variant="body1"
          sx={{ mb: { xs: 1, sm: 2 }, fontWeight: 500 }}
        >
          Referral code (optional)
        </Typography>
        <TextField
          fullWidth
          size="small"
          placeholder="Paste a referral code from an existing member"
          value={referralCode}
          onChange={(e) => setReferralCode(e.target.value)}
          error={Boolean(referralError)}
          helperText={
            referralError ||
            (isValidatingReferral
              ? "Validating referral code..."
              : "Optional: enter a referral code issued for your wallet to create your profile without paying gas.")
          }
          slotProps={{
            htmlInput: { "data-testid": "onboarding-referral-input" },
            input: {
              endAdornment: referralCode ? (
                <IconButton
                  size="small"
                  onClick={handleClearReferral}
                  title="Clear"
                >
                  <CancelIcon fontSize="small" sx={{ color: "error.main" }} />
                </IconButton>
              ) : (
                <IconButton
                  size="small"
                  onClick={handlePasteReferral}
                  title="Paste"
                >
                  <ContentPasteIcon fontSize="small" />
                </IconButton>
              ),
            },
          }}
        />
      </Box>
    </Stack>
  );
};
