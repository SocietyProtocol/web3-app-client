import { Avatar as MUIAvatar, Skeleton, SxProps, Theme } from "@mui/material";
import { URLS } from "@/consts/urls";
import { mergeSx } from "@/utils/sx";

const IPFS_CID_IN_URL = /\/ipfs\/([^/?#]+)/;

/**
 * Turn a stored image reference into a URL the browser can load. IPFS
 * references are pointed at the app's own /ipfs/<cid> route, not a public
 * gateway: blockers' phishing lists block public gateway hosts, which left
 * every picture blank for visitors with uBlock or Brave Shields.
 */
export function resolveImageSrc(src?: string | null): string | undefined {
  if (!src) return undefined;
  if (src.startsWith("data:image/")) {
    return undefined;
  }
  if (src.startsWith("ipfs://")) {
    return `${URLS.IPFS_IMAGE_PATH}/${src.slice("ipfs://".length)}`;
  }
  const match = src.match(IPFS_CID_IN_URL);
  if (match) {
    return `${URLS.IPFS_IMAGE_PATH}/${match[1]}`;
  }
  return src;
}

export interface ImageDisplayProps {
  size?: number | { xs?: number; sm?: number; md?: number; lg?: number };
  sx?: SxProps<Theme>;
  loading?: boolean;
  src?: string | null;
  ariaLabel?: string;
}

export const ImageDisplay = ({
  src,
  size = 40,
  sx,
  loading,
  ariaLabel,
}: ImageDisplayProps) => {
  if (loading) {
    return (
      <Skeleton
        variant="circular"
        sx={mergeSx(sx, {
          width: size,
          height: size,
        })}
      />
    );
  }

  const resolved = resolveImageSrc(src);

  return (
    <MUIAvatar
      {...(resolved && { src: resolved })}
      aria-label={ariaLabel}
      slotProps={{
        img: { referrerPolicy: "no-referrer" },
      }}
      sx={mergeSx(sx, {
        width: size,
        height: size,

        "& .MuiAvatar-fallback": {
          display: "none",
        },
      })}
    />
  );
};
