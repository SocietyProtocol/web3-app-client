import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Box,
  Tooltip,
} from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import type { NavigationItem as NavigationItemType } from "./navigationItems";
import { styled } from "@mui/material/styles";
import { AuctionStatusDot } from "../Auction/AuctionStatus";

interface NavigationItemProps {
  item: NavigationItemType;
  isExpanded: boolean;
}

const StyledListItemButton = styled(ListItemButton)(({ theme }) => ({
  minHeight: 52,
  padding: theme.spacing(2),
  borderRadius: "8px",
  border: "1px solid transparent",
  position: "relative",
  overflow: "hidden",
  isolation: "isolate",

  "& .MuiListItemText-primary": {
    fontFamily: theme.typography.subtitle1.fontFamily,
    fontWeight: 700,
    fontSize: theme.typography.pxToRem(14),
    lineHeight: "17px",
    color: theme.palette.text.primary,
  },

  "&.Mui-selected": {
    backgroundColor: "rgba(255, 255, 255, 0.05)",

    "&::before": {
      content: '""',
      position: "absolute",
      inset: 0,
      borderRadius: "8px",
      padding: "1px",
      background:
        "linear-gradient(180deg, rgba(255, 255, 255, 0) 0%, #0d0d0d 100%) border-box",
      mask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
      maskComposite: "exclude",
      pointerEvents: "none",
      zIndex: 1,
    },

    "&:hover": {
      backgroundColor: theme.palette.action.hover,
    },
  },

  "&:hover": {
    backgroundColor: theme.palette.action.hover,
  },
}));

export const NavigationItem = ({ item, isExpanded }: NavigationItemProps) => {
  const pathname = usePathname();
  const isActive =
    !item.isExternal && pathname.split("/")[1] === item.url.split("/")[1];

  const content = (
    <StyledListItemButton
      selected={isActive}
      sx={{
        justifyContent: isExpanded ? "flex-start" : "center",
        px: isExpanded ? 2 : 0,
        gap: isExpanded ? 2 : 0,
        borderRadius: "8px",
      }}
    >
      <ListItemIcon
        sx={{
          minWidth: 0,
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {item.showAuctionStatus && !isExpanded ? (
          <AuctionStatusDot>{item.icon}</AuctionStatusDot>
        ) : (
          item.icon
        )}
      </ListItemIcon>
      <ListItemText
        primary={item.text}
        data-testid="shell-nav-label"
        sx={{
          opacity: isExpanded ? 1 : 0,
          my: 0,
          ...(isExpanded
            ? { flex: item.badge ? "0 1 auto" : "1 1 auto", minWidth: 0 }
            : {
                position: "absolute",
                width: 0,
                overflow: "hidden",
                pointerEvents: "none",
              }),
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      />
      {item.isExternal && isExpanded && (
        <Box sx={{ display: "flex", alignItems: "center", ml: "auto" }}>
          <OpenInNewIcon sx={{ fontSize: 16, opacity: 0.6 }} />
        </Box>
      )}
      {item.badge && isExpanded && (
        <Box sx={{ ml: "auto", flexShrink: 0 }}>{item.badge}</Box>
      )}
    </StyledListItemButton>
  );

  return (
    <ListItem disablePadding data-testid="shell-nav-item">
      <Tooltip title={!isExpanded ? item.text : ""} placement="right" arrow>
        <Box sx={{ width: "100%" }}>
          {item.isExternal ? (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                textDecoration: "none",
                color: "inherit",
                width: "100%",
                display: "block",
              }}
            >
              {content}
            </a>
          ) : (
            <Link
              href={item.url}
              passHref
              style={{
                textDecoration: "none",
                color: "inherit",
                width: "100%",
                display: "block",
              }}
            >
              {content}
            </Link>
          )}
        </Box>
      </Tooltip>
    </ListItem>
  );
};
