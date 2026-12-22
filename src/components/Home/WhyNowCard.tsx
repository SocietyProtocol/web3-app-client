"use client";

import { Box, Typography } from "@mui/material";

const SHAPE_IMAGE_URL = "/images/sp-abstract-bg.png";

export const WhyNowCard = () => {
  return (
    <Box
      sx={{
        position: "relative",
        borderRadius: "38px",
        padding: 3,
        overflow: "hidden",
        minHeight: { md: 390 },
        display: "flex",
        flexDirection: "column",
        backgroundColor: "common.black",
        color: "primary.main",
      }}
    >
      <Box
        aria-hidden
        sx={{
          position: "absolute",
          inset: 0,
          backgroundImage: `url(${SHAPE_IMAGE_URL})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
          pointerEvents: "none",
        }}
      />
      <Box
        aria-hidden
        sx={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.28) 35%, rgba(0,0,0,0.6) 100%)",
          pointerEvents: "none",
        }}
      />

      <Box
        sx={{
          position: "relative",
          zIndex: 1,
          display: "flex",
          flexDirection: "column",
          gap: { xs: 4, md: "60px" },
        }}
      >
        <Typography
          variant="h5"
          component="h3"
          sx={{
            color: "primary.main",
            fontFamily: "var(--font-space-grotesk), sans-serif",
            fontWeight: 400,
            fontSize: { xs: "1.5rem", md: "2rem" },
            lineHeight: 1.1,
          }}
        >
          WHY NOW?
        </Typography>

        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 2,
            color: "text.primary",
            fontFamily: "var(--font-space-grotesk), sans-serif",
          }}
        >
          <Typography
            sx={{
              color: "text.primary",
              fontFamily: "var(--font-space-grotesk), sans-serif",
              fontSize: "0.875rem",
              fontWeight: 400,
              lineHeight: 1.45,
            }}
          >
            Early accounts will define the history of the protocol.
          </Typography>

          <Typography
            sx={{
              color: "text.primary",
              fontFamily: "var(--font-space-grotesk), sans-serif",
              fontSize: "0.875rem",
              fontWeight: 400,
              lineHeight: 1.45,
            }}
          >
            There will only ever be one first fundraise.
            <br />
            There will only ever be one set of original accounts.
          </Typography>

          <Typography
            sx={{
              color: "text.primary",
              fontFamily: "var(--font-space-grotesk), sans-serif",
              fontSize: "0.875rem",
              fontWeight: 400,
              lineHeight: 1.45,
            }}
          >
            The people here now are the ones who will look back and say they
            were there from the beginning — with the badges and history to prove
            it.
          </Typography>
        </Box>
      </Box>
    </Box>
  );
};
