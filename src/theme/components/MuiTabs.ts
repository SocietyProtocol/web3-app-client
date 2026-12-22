import { alpha, Components, CssVarsTheme, Theme } from "@mui/material";

export const MuiTabs: Components<
  Omit<Theme, "palette" | "components"> & CssVarsTheme
>["MuiTabs"] = {
  styleOverrides: {
    root: ({ theme }) => ({
      // Standard underline tabs match Figma 82:183 (Inter Regular 18px/26px)
      minHeight: 39,

      "& .MuiTabs-indicator": {
        height: "1px",
        backgroundColor: theme.palette.primary.main,
      },

      "& .MuiTab-root": {
        fontFamily: "var(--font-inter), sans-serif",
        fontSize: theme.typography.pxToRem(18),
        lineHeight: "26px",
        fontWeight: 400,
        textTransform: "none",
        color: alpha(theme.palette.primary.main, 0.75),
        minHeight: 39,
        padding: theme.spacing(0, 2, 2, 2),

        "&.Mui-selected": {
          color: theme.palette.primary.main,
        },
      },

      // Apply pill styling when the Tabs root contains the class 'pill'
      "&.pill": {
        borderRadius: 30,
        padding: theme.spacing(0.25),
        backgroundColor: theme.palette.primary.main,
        maxWidth: "fit-content",
        minHeight: "40px",

        "&.fullwidth": {
          width: "100%",
          maxWidth: "none",

          "& .MuiTab-root": {
            flex: 1,
            maxWidth: "none",
          },
        },

        "&.highcontrast": {
          "& .MuiTabs-indicator": {
            height: "100%",
            borderRadius: 24,
            backgroundColor: theme.palette.background.highContrast,
            zIndex: 0,
          },

          "& .MuiTab-root": {
            color: theme.palette.background.highContrast,
          },
        },

        "& .MuiTabs-scroller": {
          width: "auto",
        },

        "& .MuiTabs-indicator": {
          height: "100%",
          borderRadius: 24,
          backgroundColor: theme.palette.background.paperDark,
          zIndex: 0,
        },

        "& .MuiTab-root": {
          fontFamily: theme.typography.subtitle1.fontFamily,
          fontSize: theme.typography.pxToRem(16),
          fontWeight: 500,
          color: theme.palette.text.secondary,
          padding: theme.spacing(1, 2),
          minHeight: "36px",
          lineHeight: 1,

          "&.Mui-disabled": {
            color: theme.palette.text.tertiary,
          },

          "&.Mui-selected": {
            color: theme.palette.text.primary,
            zIndex: 1,

            "&.Mui-disabled": {
              backgroundColor: theme.palette.action.disabledBackground,
            },
          },
        },
      },
    }),
  },
};
