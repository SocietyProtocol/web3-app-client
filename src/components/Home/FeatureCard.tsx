"use client";

import { Box, Stack, SxProps, Theme, Typography } from "@mui/material";
import { ReactNode } from "react";
import { mergeSx } from "@/utils/sx";

export interface FeatureCardProps {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  highlighted?: boolean;
  sx?: SxProps<Theme>;
  children?: ReactNode;
}

export const FeatureCard = ({
  icon,
  title,
  description,
  actions,
  highlighted = false,
  sx,
  children,
}: FeatureCardProps) => {
  return (
    <Box
      sx={mergeSx(
        {
          backgroundColor: "background.page",
          border: (theme) =>
            `1px solid ${
              highlighted
                ? theme.palette.warning.light
                : theme.palette.border.bubble
            }`,
          borderRadius: "38px",
          padding: 3,
          display: "flex",
          flexDirection: "column",
          gap: "30px",
          minHeight: { md: 390 },
          transition: "border-color 0.2s ease",
        },
        sx,
      )}
    >
      <Stack spacing={3}>
        <Box sx={{ width: 20, height: 20, opacity: 0.85 }}>{icon}</Box>

        <Typography
          variant="h5"
          component="h3"
          sx={{
            color: "primary.main",
            fontFamily: "var(--font-space-grotesk), sans-serif",
            fontWeight: 400,
            fontSize: { xs: "1.5rem", md: "2rem" },
            lineHeight: 1.15,
          }}
        >
          {title}
        </Typography>

        <Typography
          sx={{
            color: "text.secondary",
            fontFamily: "var(--font-inter), sans-serif",
            fontSize: { xs: "1rem", md: "1.25rem" },
            lineHeight: 1.35,
          }}
        >
          {description}
        </Typography>
      </Stack>

      {(actions || children) && (
        <Stack sx={{ mt: "auto" }} spacing={1.75}>
          {actions}
          {children}
        </Stack>
      )}
    </Box>
  );
};
