import { Components, CssVarsTheme, Theme } from "@mui/material";

export const MuiStepper: Components<
  Omit<Theme, "palette" | "components"> & CssVarsTheme
>["MuiStepper"] = {
  styleOverrides: {
    root: ({ theme }) => ({
      "& .MuiStepIcon-root": {
        width: 24,
        height: 24,
        color: "#2c2c2c",
        "& .MuiStepIcon-text": {
          fontFamily: "var(--font-inter), sans-serif",
          fontSize: theme.typography.pxToRem(16),
          fontWeight: 400,
          fill: "#dadada",
        },
        "&.Mui-active": {
          color: theme.palette.primary.main,
          "& .MuiStepIcon-text": {
            fontFamily: "var(--font-space-grotesk), sans-serif",
            fill: theme.palette.background.highContrast,
          },
        },
        "&.Mui-completed": {
          color: theme.palette.primary.main,
        },
      },
      "& .MuiStepLabel-label": {
        fontFamily: "var(--font-space-grotesk), sans-serif",
        fontSize: theme.typography.pxToRem(16),
        lineHeight: "20px",
        fontWeight: 400,
        textTransform: "none",
        letterSpacing: "normal",
        color: "#878787",
        "&.Mui-completed": {
          color: theme.palette.text.primary,
          fontWeight: 400,
        },
        "&.Mui-active": {
          fontWeight: 400,
          color: `${theme.palette.primary.main} !important`,
        },
      },
    }),
  },
};
