import { Box, Tooltip, Typography } from "@mui/material";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import NorthEastIcon from "@mui/icons-material/NorthEast";
import { NEW_TAB_SUFFIX } from "@/consts/socialLinks";
import { URLS } from "@/consts/urls";

const DOCS_HOST = new URL(URLS.DOCS).host;
const SHORT_SCREEN = "@media (max-height: 760px)";

interface DocsBannerProps {
  isExpanded: boolean;
}

// Not a navigation item: it must not carry data-testid="shell-nav-item".
// Artwork matches Figma 4582:2 (Guide_03 / Group 8 / Rectangle 17).
export const DocsBanner = ({ isExpanded }: DocsBannerProps) => (
  <Tooltip title={isExpanded ? "" : "Documentation"} placement="right" arrow>
    <Box
      component="a"
      href={URLS.DOCS}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Documentation${NEW_TAB_SUFFIX}`}
      data-testid="shell-docs-banner"
      sx={(theme) => ({
        position: "relative",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: isExpanded ? "flex-start" : "center",
        gap: 2,
        flexShrink: 0,
        boxSizing: "border-box",
        mx: isExpanded ? 0 : "auto",
        mb: 1,
        width: isExpanded ? "100%" : 48,
        height: isExpanded ? "auto" : 48,
        minHeight: isExpanded ? 80 : 48,
        p: isExpanded ? 2 : 0,
        color: "brand.outline",
        textDecoration: "none",
        border: `1.5px solid ${theme.palette.brand.outline}`,
        borderRadius: "10px",
        backgroundImage:
          "linear-gradient(rgba(16, 17, 20, 0.35), rgba(16, 17, 20, 0.35)), url('/images/docs-banner-bg.webp')",
        backgroundSize: "cover",
        backgroundPosition: "center 82%",
        transition: theme.transitions.create(["filter", "border-color"], {
          duration: 150,
        }),
        "&:hover": { filter: "brightness(1.12)" },
        "&:focus-visible, &:active": { filter: "brightness(1.18)" },
        "&:focus-visible": {
          outline: `2px solid ${theme.palette.brand.outline}`,
          outlineOffset: "2px",
        },
        // Keep the Collapse row reachable on short screens.
        [SHORT_SCREEN]: isExpanded ? { minHeight: 0, py: 1.5 } : {},
      })}
    >
      <DescriptionOutlinedIcon
        aria-hidden
        sx={{
          fontSize: isExpanded ? 32 : 24,
          color: "brand.outline",
          flexShrink: 0,
        }}
      />
      {isExpanded && (
        <>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography
              data-testid="shell-docs-banner-label"
              sx={{
                fontFamily: (theme) => theme.typography.subtitle1.fontFamily,
                fontSize: 16,
                letterSpacing: "normal",
                color: "brand.outline",
                whiteSpace: "nowrap",
              }}
            >
              Documentation
            </Typography>
            <Typography
              variant="caption"
              sx={{
                display: "block",
                color: "rgba(241, 237, 228, 0.78)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                [SHORT_SCREEN]: { display: "none" },
              }}
            >
              {DOCS_HOST}
            </Typography>
          </Box>
          <NorthEastIcon
            aria-hidden
            sx={{ fontSize: 18, color: "brand.outline", opacity: 0.9 }}
          />
        </>
      )}
    </Box>
  </Tooltip>
);
