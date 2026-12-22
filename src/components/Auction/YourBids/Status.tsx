"use client";

import { styled, Typography } from "@mui/material";

export const Status = styled(Typography)<{
  status: "Placed" | "Pending" | "Cancelled";
}>(({ theme, status }) => ({
  fontSize: "12px",
  fontWeight: 600,
  lineHeight: 1,
  color:
    status === "Placed"
      ? "#37ffdb"
      : status === "Pending"
        ? "#e8663d"
        : theme.palette.error.light,
}));
