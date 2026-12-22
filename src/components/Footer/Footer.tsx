import { Box, Divider, Link as MuiLink, Stack, Typography } from "@mui/material";
import { styled } from "@mui/material/styles";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import Image from "next/image";
import Link from "next/link";
import { Logo } from "@/components/icons/Logo";
import {
  DiscordOutlineIcon,
  XGlyphIcon,
  YouTubeOutlineIcon,
} from "@/components/icons/SocialIcons";
import {
  getSocialLinks,
  NEW_TAB_SUFFIX,
  type SocialLinkId,
} from "@/consts/socialLinks";
import { URLS } from "@/consts/urls";

const StyledFooter = styled("footer")(({ theme }) => ({
  width: "100%",
  padding: theme.spacing(3, 2),
  backgroundColor: theme.palette.background.page,
  borderTop: `1px solid ${theme.palette.border.light}`,
  position: "relative",
  flex: "0 0 auto",
  [theme.breakpoints.up("sm")]: {
    padding: theme.spacing(3, 4),
  },
  [theme.breakpoints.up("md")]: {
    padding: theme.spacing(3, 8),
  },
  [theme.breakpoints.up("lg")]: {
    padding: theme.spacing(3, 20),
  },
}));

const footerLinkSx = {
  fontFamily: "var(--font-inter), sans-serif",
  fontSize: "0.875rem",
  lineHeight: "20px",
  fontWeight: 400,
  color: "#FFFFFF",
  textDecoration: "none",
  whiteSpace: "nowrap",
  "&:hover": {
    textDecoration: "underline",
  },
  "&:focus-visible": {
    outline: "2px solid #FFFFFF",
    outlineOffset: "2px",
    borderRadius: "2px",
  },
} as const;

const APP_LINKS = [
  { label: "Home", href: "/", isExternal: false },
  { label: "Badges", href: "/badges", isExternal: false },
  { label: "Communities", href: "/communities", isExternal: false },
  { label: "Docs", href: URLS.DOCS, isExternal: true },
] as const;

const renderSocialIcon = (id: SocialLinkId) => {
  switch (id) {
    case "website":
      return <Logo aria-hidden sx={{ fontSize: 22 }} />;
    case "forum":
      return <ForumOutlinedIcon aria-hidden sx={{ fontSize: 22 }} />;
    case "youtube":
      return <YouTubeOutlineIcon aria-hidden sx={{ fontSize: 24 }} />;
    case "discord":
      return <DiscordOutlineIcon aria-hidden sx={{ fontSize: 24 }} />;
    case "x":
      return <XGlyphIcon aria-hidden sx={{ fontSize: 18 }} />;
  }
};

export const Footer = () => {
  const socialLinks = getSocialLinks();

  return (
    <StyledFooter data-testid="shell-footer">
      <Stack spacing={3}>
        <Stack
          direction={{ xs: "column", md: "row" }}
          justifyContent="space-between"
          alignItems={{ xs: "flex-start", md: "center" }}
          gap={4}
        >
          <Link
            href="/"
            aria-label="Society Protocol Home"
            style={{ display: "inline-flex", flexShrink: 0 }}
          >
            <Box
              sx={{
                position: "relative",
                width: { xs: 220, sm: 260, lg: 325 },
                aspectRatio: "325 / 43",
              }}
            >
              <Image
                src="/logo/logo-dark.svg"
                alt="Society Protocol Logo"
                fill
                priority
                style={{ objectFit: "contain", objectPosition: "left center" }}
              />
            </Box>
          </Link>

          <Stack
            direction="row"
            spacing={{ xs: 4, sm: 6 }}
            flexWrap="wrap"
            useFlexGap
          >
            <Stack spacing={2}>
              <Typography
                component="h3"
                sx={{
                  fontFamily: "var(--font-inter), sans-serif",
                  fontSize: "0.875rem",
                  lineHeight: "20px",
                  fontWeight: 700,
                  color: "#f1f8ff",
                }}
              >
                APP
              </Typography>
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                {APP_LINKS.map((link) =>
                  link.isExternal ? (
                    <MuiLink
                      key={link.label}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${link.label}${NEW_TAB_SUFFIX}`}
                      sx={footerLinkSx}
                    >
                      {link.label}
                    </MuiLink>
                  ) : (
                    <MuiLink
                      key={link.label}
                      component={Link}
                      href={link.href}
                      sx={footerLinkSx}
                    >
                      {link.label}
                    </MuiLink>
                  ),
                )}
              </Stack>
            </Stack>

            <Stack spacing={2}>
              <Typography
                component="h3"
                sx={{
                  fontFamily: "var(--font-inter), sans-serif",
                  fontSize: "0.875rem",
                  lineHeight: "20px",
                  fontWeight: 700,
                  color: "#FFFFFF",
                }}
              >
                HELP
              </Typography>
              <MuiLink
                href={URLS.DISCORD}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Contact Support${NEW_TAB_SUFFIX}`}
                sx={footerLinkSx}
              >
                Contact Support
              </MuiLink>
            </Stack>
          </Stack>

          <Stack
            direction="row"
            alignItems="center"
            spacing={2}
            component="nav"
            aria-label="Society Protocol social links"
            data-testid="footer-social-links"
          >
            {socialLinks.map((link) => (
              <MuiLink
                key={link.id}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                title={link.name}
                aria-label={`${link.name}${NEW_TAB_SUFFIX}`}
                data-testid={`footer-social-link-${link.id}`}
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 32,
                  height: 32,
                  color: "#FFFFFF",
                  opacity: 0.85,
                  transition: "opacity 150ms ease",
                  "&:hover": {
                    opacity: 1,
                  },
                  "&:focus-visible": {
                    outline: "2px solid #FFFFFF",
                    outlineOffset: "2px",
                    borderRadius: "4px",
                    opacity: 1,
                  },
                }}
              >
                {renderSocialIcon(link.id)}
              </MuiLink>
            ))}
          </Stack>
        </Stack>

        <Divider sx={{ borderColor: "divider" }} />

        <Typography
          sx={{
            fontFamily: "var(--font-inter), sans-serif",
            fontSize: "0.875rem",
            lineHeight: "24px",
            fontWeight: 500,
            color: "primary.main",
            textAlign: "left",
          }}
        >
          Society Protocol {new Date().getFullYear()}
        </Typography>
      </Stack>
    </StyledFooter>
  );
};
