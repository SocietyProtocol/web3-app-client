"use client";

import Image from "next/image";
import Link from "next/link";
import { Box, Button, Stack, Typography } from "@mui/material";

export const SpecTokenCtaCard = () => (
  <Box
    data-testid="spec-token-cta-card"
    sx={{
      width: { xs: "100%", lg: 270 },
      flexShrink: 0,
      minHeight: { lg: 286 },
      borderRadius: "38px",
      bgcolor: "background.page",
      border: (theme) => `1px solid ${theme.palette.border.bubble}`,
      p: 3,
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      gap: 3,
    }}
  >
    <Stack spacing={1.25} alignItems="flex-start">
      <Image
        src="/logo/logo-icon-dark.svg"
        alt="Society Protocol"
        width={32}
        height={32}
      />
      <Typography
        variant="h4"
        component="h2"
        sx={{
          color: "primary.main",
          fontSize: "2.375rem",
          fontWeight: 400,
          lineHeight: 1.05,
        }}
      >
        SPEC
      </Typography>
    </Stack>

    <Button
      component={Link}
      href="/profile/lock-spec"
      variant="contained"
      fullWidth
      sx={{
        borderRadius: "50px",
        bgcolor: "#FFFFFF",
        color: "#09090B",
        border: "none",
        fontSize: "0.9375rem",
        fontWeight: 500,
        lineHeight: "24px",
        py: 1.5,
        px: 2,
        textTransform: "none",
        whiteSpace: "nowrap",
        "&:hover": {
          bgcolor: "rgba(255, 255, 255, 0.9)",
        },
      }}
    >
      Join the Community
    </Button>
  </Box>
);
