import { alpha, Components, CssVarsTheme, Theme } from "@mui/material";

// Augment MUI Button variant types
declare module "@mui/material/Button" {
  interface ButtonPropsVariantOverrides {
    wallet: true;
    link: true;
  }
}

export const MuiButton: Components<
  Omit<Theme, "palette" | "components"> & CssVarsTheme
>["MuiButton"] = {
  defaultProps: {
    disableElevation: true,
    disableRipple: true,
  },
  variants: [
    {
      props: { variant: "contained", color: "error" },
      style: ({ theme }) => ({
        backgroundColor: theme.palette.error.main,
        border: "none",
        color: theme.palette.primary.contrastText,
        "&:disabled, &.Mui-disabled": {
          backgroundColor: theme.palette.error.dark,
          color: theme.palette.primary.contrastText,
          opacity: 0.5,
        },
        "&:hover": {
          backgroundColor: theme.palette.error.light,
        },
        "&:active": {
          backgroundColor: theme.palette.error.dark,
        },
        "&:focus, &:focus-visible, &.Mui-focusVisible": {
          backgroundColor: theme.palette.error.main,
          outline: `6px solid ${alpha(theme.palette.error.main, 0.3)}`,
        },
      }),
    },
    {
      props: { variant: "wallet" },
      style: ({ theme }) => ({
        background: alpha(theme.palette.background.highContrast, 0.1),
        border: "none",
        color: theme.palette.text.primary,
        fontFamily: "var(--font-inter), sans-serif",
        textTransform: "none",
        [theme.breakpoints.up("md")]: {
          height: 54,
          padding: theme.spacing(1.5, 2),
        },
        "&:hover": {
          background: alpha(theme.palette.background.highContrast, 0.2),
        },
      }),
    },
    {
      props: { variant: "link" },
      style: ({ theme }) => ({
        border: "none",
        background: "transparent",
        color: theme.palette.primary.main,
        fontWeight: 600,
        textTransform: "none",
        textDecoration: "none",
        fontSize: theme.typography.pxToRem(16),
        fontFamily: "var(--font-inter), sans-serif",
        "&&": {
          padding: 0,
          minWidth: "auto",
          height: "auto",
          lineHeight: "normal",
        },
        [theme.breakpoints.up("sm")]: {
          fontSize: theme.typography.pxToRem(16),
        },
        "& .MuiButton-startIcon": {
          fontSize: "16px",
          marginRight: theme.spacing(0.5),
        },
        "&:hover": {
          background: "transparent",
          textDecoration: "underline",
        },
      }),
    },
  ],
  styleOverrides: {
    root: {
      fontFamily: "var(--font-space-grotesk), sans-serif",
      fontWeight: 400,
      textTransform: "none",
      borderRadius: 50,
      border: "none",
    },
    contained: {
      border: "none",
    },
    containedPrimary: ({ theme }) => ({
      "&.Mui-disabled": {
        backgroundColor: alpha(theme.palette.primary.main, 0.5),
        color: theme.palette.primary.contrastText,
      },
    }),
    outlined: {
      borderWidth: "1px",
      borderStyle: "solid",
      borderColor: "currentColor",
    },
    outlinedPrimary: ({ theme }) => ({
      borderColor: theme.palette.primary.main,
      color: theme.palette.primary.main,
      "&:hover": {
        borderColor: theme.palette.primary.main,
      },
      "&.Mui-disabled": {
        borderColor: alpha(theme.palette.primary.main, 0.5),
        color: alpha(theme.palette.primary.main, 0.5),
      },
    }),
    text: {
      border: "none",
      borderRadius: 50,
    },
    sizeSmall: ({ theme }) => ({
      height: 28,
      lineHeight: "20px",
      padding: theme.spacing(0.5, 1),
      fontSize: theme.typography.pxToRem(11),
      minWidth: "auto",
      [theme.breakpoints.up("sm")]: {
        height: 32,
        lineHeight: "24px",
        padding: theme.spacing(0.5, 1),
        fontSize: theme.typography.pxToRem(12),
      },
      [theme.breakpoints.up("md")]: {
        height: 32,
        lineHeight: "24px",
        padding: theme.spacing(0.5, 1),
        fontSize: theme.typography.pxToRem(12),
      },
    }),
    sizeMedium: ({ theme, ownerState }) => ({
      height: 32,
      lineHeight: "24px",
      padding: theme.spacing(0.5, 1),
      fontSize: theme.typography.pxToRem(12),
      minWidth: "auto",
      [theme.breakpoints.up("sm")]: {
        height: 40,
        padding: theme.spacing(1, 2),
        fontSize: theme.typography.pxToRem(14),
        minWidth: ownerState.fullWidth ? "auto" : "60px",
      },
      [theme.breakpoints.up("md")]: {
        height: 48,
        padding: theme.spacing(1.5, 2),
        fontSize: theme.typography.pxToRem(16),
        minWidth: ownerState.fullWidth ? "auto" : "80px",
      },
    }),
    sizeLarge: ({ theme, ownerState }) => ({
      height: 40,
      lineHeight: "24px",
      padding: theme.spacing(1, 1.5),
      fontSize: theme.typography.pxToRem(14),
      minWidth: "auto",
      [theme.breakpoints.up("sm")]: {
        height: 48,
        lineHeight: "24px",
        padding: theme.spacing(1.5, 2),
        fontSize: theme.typography.pxToRem(16),
        minWidth: ownerState.fullWidth ? "auto" : "120px",
      },
      [theme.breakpoints.up("md")]: {
        height: 56,
        lineHeight: "24px",
        padding: theme.spacing(2, 2.25),
        fontSize: theme.typography.pxToRem(
          ownerState.variant === "outlined" ? 18 : 20,
        ),
      },
    }),
  },
};
