"use client";

import { Box, Stack, Typography } from "@mui/material";
import { MarkdownRenderer } from "../MarkdownRenderer/MarkdownRenderer";

export const CommonQuestions = () => {
  return (
    <Box
      sx={{
        mt: { xs: 6, md: "33px" },
        py: { xs: 4, md: 5 },
        maxWidth: 880,
        marginX: "auto",
      }}
    >
      <Box sx={{ maxWidth: 600, marginX: "auto" }}>
        <Stack spacing={2} sx={{ pb: 3 }}>
          <Typography
            variant="h4"
            component="h2"
            sx={{
              color: "primary.100",
              fontFamily: "var(--font-inter), sans-serif",
              fontWeight: 400,
              fontSize: { xs: "1.75rem", md: "2.25rem" },
              lineHeight: 1.15,
            }}
          >
            Common Questions
          </Typography>
          <Typography
            sx={{
              color: "primary.main",
              fontFamily: "var(--font-inter), sans-serif",
              fontWeight: 400,
              fontSize: "1rem",
              lineHeight: "24px",
            }}
          >
            Here&apos;s a quick overview of Society Protocol
          </Typography>
        </Stack>

        <MarkdownRenderer
          src="/api/copywriting/home-faqs"
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            "& .MuiAccordion-root": {
              background: "transparent",
              boxShadow: "none",
              border: "1px solid rgba(255, 255, 255, 0.5)",
              borderRadius: 0,
              padding: 3,
              margin: 0,
              "&:last-of-type": {
                border: "1px solid rgba(255, 255, 255, 0.5)",
                margin: 0,
              },
              "&:before": {
                display: "none",
              },
              "&.Mui-expanded": {
                margin: 0,
              },
            },
            "& .MuiAccordion-heading": {
              margin: 0,
              fontFamily: "var(--font-inter), sans-serif",
              fontSize: "1.125rem",
              lineHeight: "24px",
            },
            "& .MuiAccordionSummary-root": {
              padding: 0,
              minHeight: "unset",
              gap: 3,
              "&.Mui-expanded": {
                minHeight: "unset",
              },
            },
            "& .MuiAccordionSummary-content": {
              margin: 0,
              "& > *": {
                fontFamily: "var(--font-inter), sans-serif",
                fontSize: "1.125rem",
                fontWeight: 700,
                lineHeight: "24px",
                color: "primary.100",
              },
              "&.Mui-expanded": {
                margin: 0,
              },
            },
            "& .MuiAccordionSummary-expandIconWrapper": {
              width: 24,
              height: 24,
              flexShrink: 0,
              "& .MuiSvgIcon-root": {
                width: 24,
                height: 24,
                fontSize: "1.5rem",
                color: "common.white",
              },
            },
            "& .MuiAccordion-region .MuiBox-root": {
              padding: 0,
              paddingTop: "10px",
            },
            "& p": {
              fontFamily: "var(--font-inter), sans-serif",
              fontSize: "1rem",
              fontWeight: 400,
              lineHeight: "24px",
              color: "text.primary",
              margin: 0,
              "&:not(:last-of-type)": {
                mb: 1.5,
              },
            },
            "& a": {
              color: "primary.main",
            },
          }}
        />
      </Box>
    </Box>
  );
};
