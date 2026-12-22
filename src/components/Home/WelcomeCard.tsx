"use client";

import { Box, Stack, Typography } from "@mui/material";
import NorthEastIcon from "@mui/icons-material/NorthEast";
import Image from "next/image";
import Link from "next/link";

export interface WelcomeCardProps {
  learnMoreUrl?: string;
}

export const WelcomeCard = ({ learnMoreUrl }: WelcomeCardProps) => {
  return (
    <Box
      sx={{
        width: "100%",
        height: "100%",
        minHeight: { xs: 260, md: 288 },
        borderRadius: "38px",
        border: (theme) => `1px solid ${theme.palette.border.bubble}`,
        backgroundColor: "background.page",
        padding: 3,
        display: "flex",
        flexDirection: "column",
        gap: "10px",
      }}
    >
      <Box
        sx={{
          position: "relative",
          width: 32,
          height: 32,
          flexShrink: 0,
        }}
      >
        <Image
          src="/logo/logo-icon-dark.svg"
          alt="Society Protocol"
          fill
          style={{ objectFit: "contain" }}
        />
      </Box>

      <Typography
        variant="h4"
        component="h2"
        sx={{
          color: "primary.main",
          fontFamily: "var(--font-space-grotesk), sans-serif",
          fontWeight: 400,
          fontSize: { xs: "2rem", md: "2.375rem" },
          lineHeight: 1.1,
        }}
      >
        Welcome
      </Typography>

      <Stack spacing={1.75} sx={{ flexGrow: 1, maxWidth: 364 }}>
        <Stack spacing={0.25}>
          <Typography
            sx={{
              color: "text.secondary",
              fontFamily: "var(--font-inter), sans-serif",
              fontSize: { xs: "1rem", md: "1.125rem" },
              lineHeight: 1.35,
            }}
          >
            We&apos;re building the coordination layer for a new kind of society.
          </Typography>
          <Typography
            sx={{
              color: "text.secondary",
              fontFamily: "var(--font-inter), sans-serif",
              fontSize: { xs: "1rem", md: "1.125rem" },
              lineHeight: 1.35,
            }}
          >
            This is where your contribution gets recorded — verifiably,
            permanently, yours.
          </Typography>
        </Stack>

        {learnMoreUrl && (
          <Box
            component={Link}
            href={learnMoreUrl}
            target="_blank"
            rel="noopener noreferrer"
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.5,
              color: "primary.main",
              textDecoration: "none",
              fontFamily: "var(--font-space-grotesk), sans-serif",
              fontWeight: 400,
              fontSize: "0.75rem",
              lineHeight: "24px",
              letterSpacing: "normal",
              width: "fit-content",
              "&:hover": {
                opacity: 0.8,
              },
            }}
          >
            Learn About Society Protocol
            <NorthEastIcon sx={{ fontSize: 14 }} />
          </Box>
        )}
      </Stack>
    </Box>
  );
};
