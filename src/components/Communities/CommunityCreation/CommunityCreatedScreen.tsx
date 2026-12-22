import {
  Avatar,
  Box,
  Button,
  Link as MuiLink,
  Stack,
  Typography,
} from "@mui/material";
import Link from "next/link";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ShareIcon from "@mui/icons-material/Share";
import { Hex } from "viem";
import { useReadContract } from "wagmi";
import { useSnackbar } from "notistack";
import { useExplorerLinkBuilder } from "@/hooks/useExplorerLinkBuilder";
import { CommunityRegistryAbi } from "@/abis/CommunityRegistry";
import { useChainVar } from "@/hooks/useChainVar";
import { contracts } from "@/consts/contracts";
import { resolveImageSrc } from "@/components/Avatar/ImageDisplay";
import { CopyButton } from "@/components/CopyButton/CopyButton";
import { truncateAddress } from "@/utils/string";

export interface CommunityCreatedScreenProps {
  communityId: bigint;
  communityImage: string | null;
  txHash: Hex;
}

export const CommunityCreatedScreen = ({
  communityId,
  communityImage,
  txHash,
}: CommunityCreatedScreenProps) => {
  const { enqueueSnackbar } = useSnackbar();
  const buildLink = useExplorerLinkBuilder();
  const txUrl = buildLink({ tx: txHash });

  const registryAddress = useChainVar(contracts.communityRegistry);
  const { data: details } = useReadContract({
    address: registryAddress,
    abi: CommunityRegistryAbi,
    functionName: "getCommunityDetails",
    args: [communityId],
    query: {
      enabled: !!communityId,
    },
  });

  const communityName = details?.name ?? "";
  const communityPath = `/communities/${communityId.toString()}`;
  const contractUrl = registryAddress
    ? buildLink({ address: registryAddress })
    : undefined;

  const handleShare = async () => {
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${communityPath}`
        : communityPath;
    try {
      await navigator.clipboard.writeText(shareUrl);
      enqueueSnackbar("Community link copied to clipboard", {
        variant: "success",
      });
    } catch {
      enqueueSnackbar("Failed to copy link", { variant: "error" });
    }
  };

  return (
    <Stack
      alignItems="center"
      justifyContent="center"
      spacing={2.5}
      sx={{ py: 8, px: { xs: 2, sm: 4 }, textAlign: "center" }}
    >
      <CheckCircleOutlineIcon
        sx={{ fontSize: 64, color: "success.contrastText" }}
      />

      <Stack spacing={1} alignItems="center">
        <Typography
          variant="h4"
          component="h2"
          sx={{
            color: "text.primary",
            fontWeight: 700,
            fontSize: { xs: "2rem", md: "2.375rem" },
          }}
        >
          Community Created!
        </Typography>

        <Typography variant="body2" color="text.primary">
          Your community has been successfully created on-chain.
        </Typography>
      </Stack>

      <Avatar
        src={resolveImageSrc(communityImage)}
        alt={communityName}
        sx={{ width: 80, height: 80 }}
      >
        {!communityImage && communityName
          ? communityName.charAt(0).toUpperCase()
          : undefined}
      </Avatar>

      <Typography variant="h6">{communityName}</Typography>

      {/* Contract / Creator Badge Card */}
      <Box
        sx={{
          width: "100%",
          maxWidth: 500,
          borderRadius: "12px",
          backgroundColor: "background.page",
          border: "1px solid rgba(42, 255, 217, 0.30)",
          px: 3,
          py: 2.5,
        }}
      >
        <Stack spacing={0.75} alignItems="center">
          <Typography
            sx={{
              fontSize: (theme) => theme.typography.pxToRem(11),
              fontWeight: 500,
              color: "text.primary",
            }}
          >
            Contract Address
          </Typography>
          {registryAddress && (
            <Stack direction="row" spacing={0.5} alignItems="center">
              <MuiLink
                href={contractUrl}
                target="_blank"
                rel="noopener noreferrer"
                underline="hover"
                sx={{
                  fontSize: (theme) => theme.typography.pxToRem(14),
                  fontWeight: 500,
                  color: "success.contrastText",
                }}
              >
                {truncateAddress(registryAddress, 6)}
              </MuiLink>
              <CopyButton
                textToCopy={registryAddress}
                size="small"
                tooltipText="Copy contract address"
              />
            </Stack>
          )}
          <Typography
            sx={{
              fontSize: (theme) => theme.typography.pxToRem(13),
              color: "text.secondary",
            }}
          >
            Creator Badge minted to your wallet
          </Typography>
        </Stack>
      </Box>

      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={2}
        sx={{ mt: 1, flexWrap: "wrap", justifyContent: "center" }}
      >
        <Button
          variant="outlined"
          size="large"
          startIcon={<ShareIcon />}
          onClick={handleShare}
        >
          Share
        </Button>

        <Button
          component={Link}
          href={communityPath}
          variant="contained"
          size="large"
        >
          View Community
        </Button>

        <Button
          component="a"
          href={txUrl}
          target="_blank"
          rel="noopener noreferrer"
          variant="outlined"
          size="large"
        >
          View Transaction
        </Button>
      </Stack>

      <MuiLink
        component={Link}
        href="/communities-faq"
        sx={{
          mt: 1,
          fontSize: "1rem",
          color: "text.primary",
          textDecoration: "underline",
        }}
      >
        Learn more about communities
      </MuiLink>
    </Stack>
  );
};
