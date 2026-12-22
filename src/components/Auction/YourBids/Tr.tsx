"use client";

import { Box, styled } from "@mui/material";

export const Tr = styled(Box)(({ theme }) => ({
  display: "grid",
  gridTemplateColumns: "1fr 1fr 1fr 200px",
  minHeight: 45,
  padding: theme.spacing(0.75, 1),
  alignItems: "center",
  gap: theme.spacing(1),
  [theme.breakpoints.down("md")]: {
    gridTemplateColumns: "1fr",
    padding: theme.spacing(2, 1),
    gap: theme.spacing(2),
    borderBottom: `1px solid ${theme.palette.border.area}`,
  },
  [theme.breakpoints.down("sm")]: {
    gap: theme.spacing(1),
  },
}));
