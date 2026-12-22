"use client";

import React from "react";
import { Box, Skeleton, Stack } from "@mui/material";

export const HomeSkeleton: React.FC = () => {
  return (
    <Box sx={{ pt: { xs: 6, md: 8 } }}>
      <Skeleton
        variant="text"
        width="85%"
        sx={{
          fontSize: { xs: "1.75rem", sm: "2.125rem", md: "2.375rem" },
          mb: { xs: 4, md: "44px" },
        }}
      />

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr",
            md: "minmax(0, 454fr) minmax(0, 520fr)",
          },
          gap: 3,
          alignItems: "start",
          mb: { xs: 4, md: "33px" },
        }}
      >
        <Skeleton
          variant="rounded"
          sx={{
            height: { xs: 260, md: 288 },
            borderRadius: "38px",
          }}
        />

        <Stack spacing={1.5} sx={{ py: { xs: 1, md: 3 } }}>
          <Skeleton variant="text" width="40%" sx={{ fontSize: "1.125rem" }} />
          <Skeleton variant="text" width="95%" />
          <Skeleton variant="text" width="100%" />
          <Skeleton variant="text" width="88%" />
        </Stack>
      </Box>

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr",
            sm: "repeat(2, minmax(0, 1fr))",
            lg: "repeat(3, minmax(0, 1fr))",
          },
          gap: { xs: 2.5, md: "33px" },
        }}
      >
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <Skeleton
            key={i}
            variant="rounded"
            sx={{
              height: { xs: 280, md: 390 },
              borderRadius: "38px",
            }}
          />
        ))}
      </Box>

      <Box
        sx={{
          mt: { xs: 6, md: "33px" },
          py: { xs: 4, md: 5 },
          maxWidth: 600,
          marginX: "auto",
        }}
      >
        <Stack spacing={2} sx={{ pb: 3 }}>
          <Skeleton
            variant="text"
            width="55%"
            sx={{ fontSize: { xs: "1.75rem", md: "2.25rem" } }}
          />
          <Skeleton variant="text" width="70%" sx={{ fontSize: "1rem" }} />
        </Stack>

        <Stack spacing="10px">
          {[1, 2, 3].map((i) => (
            <Skeleton
              key={i}
              variant="rectangular"
              height={74}
              sx={{
                border: "1px solid rgba(255, 255, 255, 0.25)",
              }}
            />
          ))}
        </Stack>
      </Box>
    </Box>
  );
};

export default HomeSkeleton;
