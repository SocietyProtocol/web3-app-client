"use client";

import {
  Box,
  Button,
  ButtonBase,
  Collapse,
  Link as MuiLink,
  Stack,
  Typography,
} from "@mui/material";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import NorthEastIcon from "@mui/icons-material/NorthEast";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAccount } from "wagmi";
import { useProfileId } from "@/data/users/useProfileId";
import { useCheckWrongNetwork } from "@/hooks/useCheckWrongNetwork";
import { useWagmiReady } from "@/atoms/wagmiReady";
import { ConnectButton } from "../Wallet/ConnectButton";
import { FeatureCard } from "./FeatureCard";
import { WelcomeCard } from "./WelcomeCard";
import { HeroVideoCard } from "./HeroVideoCard";
import { WhyNowCard } from "./WhyNowCard";
import { CommonQuestions } from "./CommonQuestions";
import { env } from "@/lib/env";

const LEARN_MORE_URL =
  "https://societyprotocol.io/articles/how-we-are-building-society-protocol/";

const CardIcon = ({ src, alt }: { src: string; alt: string }) => (
  <Image src={src} alt={alt} width={20} height={20} />
);

export const Home = () => {
  const router = useRouter();
  const wagmiReady = useWagmiReady();
  const { isConnected, address } = useAccount();
  const { isWrongNetwork } = useCheckWrongNetwork();
  const { data: profileId, isLoading: profileLoading } = useProfileId(address);
  const [whatIsThisOpen, setWhatIsThisOpen] = useState(true);

  const needsAccountSetup =
    wagmiReady &&
    isConnected &&
    !isWrongNetwork &&
    !profileLoading &&
    (profileId === undefined || profileId === BigInt(0));

  const needsConnect = wagmiReady && !isConnected;

  const identityHighlighted = needsConnect || needsAccountSetup;

  const handleClaimAccount = () => {
    router.push("/profile?setupOpen=true");
  };

  const identityActions = needsConnect ? (
    <ConnectButton variant="contained" fullWidth />
  ) : needsAccountSetup ? (
    <Button variant="contained" fullWidth onClick={handleClaimAccount}>
      Claim your account
    </Button>
  ) : (
    <Button
      variant="outlined"
      fullWidth
      onClick={() => router.push("/profile")}
    >
      Check your profile
    </Button>
  );

  const heroVideoUrl = env.heroVideoUrl;
  const hasHeroVideo = Boolean(heroVideoUrl);

  return (
    <Box sx={{ pt: { xs: 6, md: 8 } }}>
      <Typography
        variant="h4"
        component="h1"
        sx={{
          color: "text.primary",
          fontFamily: "var(--font-space-grotesk), sans-serif",
          fontWeight: 400,
          fontSize: { xs: "1.75rem", sm: "2.125rem", md: "2.375rem" },
          lineHeight: 1.15,
          mb: { xs: 4, md: "44px" },
        }}
      >
        Your permanent place in the Society Protocol movement.
      </Typography>

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr",
            md: hasHeroVideo
              ? "minmax(0, 529fr) minmax(0, 520fr)"
              : "minmax(0, 454fr) minmax(0, 520fr)",
          },
          gap: 3,
          alignItems: "start",
          mb: { xs: 4, md: "33px" },
        }}
      >
        {heroVideoUrl ? (
          <HeroVideoCard videoUrl={heroVideoUrl} />
        ) : (
          <WelcomeCard learnMoreUrl={LEARN_MORE_URL} />
        )}

        <Box sx={{ py: { xs: 1, md: 3 } }}>
          <ButtonBase
            onClick={() => setWhatIsThisOpen((prev) => !prev)}
            aria-expanded={whatIsThisOpen}
            aria-controls="what-is-this-panel"
            sx={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 3,
              textAlign: "left",
              borderRadius: 1,
            }}
          >
            <Typography
              sx={{
                color: "primary.100",
                fontFamily: "var(--font-space-grotesk), sans-serif",
                fontWeight: 700,
                fontSize: "1.125rem",
                lineHeight: "24px",
                textTransform: "uppercase",
              }}
            >
              What is this?
            </Typography>
            <ChevronRightIcon
              sx={{
                width: 24,
                height: 24,
                fontSize: "1.5rem",
                color: "common.white",
                flexShrink: 0,
                transform: whatIsThisOpen ? "rotate(90deg)" : "rotate(0deg)",
                transition: "transform 0.2s ease",
              }}
            />
          </ButtonBase>

          <Collapse in={whatIsThisOpen} id="what-is-this-panel">
            <Stack spacing={2} sx={{ pt: "10px" }}>
              <Typography
                sx={{
                  color: "text.primary",
                  fontFamily: "var(--font-inter), sans-serif",
                  fontSize: "0.875rem",
                  lineHeight: "20px",
                }}
              >
                The Web3 Outpost is the first step.
              </Typography>
              <Typography
                sx={{
                  color: "text.primary",
                  fontFamily: "var(--font-inter), sans-serif",
                  fontSize: "0.875rem",
                  lineHeight: "20px",
                }}
              >
                Society Protocol is a long-term project — a new foundation for
                how humans coordinate, govern, and build together. It will take
                years to build. The people who show up now are the ones who will
                have shaped it.
              </Typography>
              <Typography
                sx={{
                  color: "text.primary",
                  fontFamily: "var(--font-inter), sans-serif",
                  fontSize: "0.875rem",
                  lineHeight: "20px",
                }}
              >
                This app is your entry point. Create an account, earn badges,
                and stake your place in the movement — before the world catches
                on.
              </Typography>

              {hasHeroVideo && (
                <Box
                  component={Link}
                  href={LEARN_MORE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 0.5,
                    color: "primary.main",
                    textDecoration: "none",
                    fontFamily: "var(--font-space-grotesk), sans-serif",
                    fontWeight: 400,
                    fontSize: "0.75rem",
                    lineHeight: "24px",
                    letterSpacing: "normal",
                    width: "fit-content",
                    "&:hover": {
                      opacity: 0.8,
                    },
                  }}
                >
                  Learn About Society Protocol
                  <NorthEastIcon sx={{ fontSize: 14 }} />
                </Box>
              )}
            </Stack>
          </Collapse>
        </Box>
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
        <FeatureCard
          icon={<CardIcon src="/icons/profile.svg" alt="" />}
          title="Build your identity"
          description="Your account is a permanent, verifiable record of who you are and what you've contributed. It follows you as Society Protocol grows."
          highlighted={identityHighlighted}
          actions={identityActions}
        >
          {needsConnect && (
            <Stack direction="row" alignItems="center" spacing={1.75}>
              <Image
                src="/icons/metamask.svg"
                alt="MetaMask"
                width={26}
                height={26}
              />
              <Typography
                sx={{
                  color: "text.secondary",
                  fontFamily: "var(--font-inter), sans-serif",
                  fontSize: "0.75rem",
                  lineHeight: 1.4,
                }}
              >
                You&apos;ll need a wallet. Install{" "}
                <MuiLink
                  href="https://metamask.io/download/"
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{
                    color: "inherit",
                    textDecoration: "underline",
                    fontStyle: "italic",
                  }}
                >
                  MetaMask
                </MuiLink>
                .
              </Typography>
            </Stack>
          )}
        </FeatureCard>

        <FeatureCard
          icon={<CardIcon src="/icons/badges.svg" alt="" />}
          title="Earn badges"
          description="Badges highlight your contributions and traits: Early adopter, ICO participant, Contributor, Governor. They aren't just for show; they represent real credentials as the platform evolves."
          actions={
            <Button
              variant="outlined"
              fullWidth
              onClick={() => router.push("/badges")}
            >
              Badges
            </Button>
          }
        />

        <FeatureCard
          icon={<CardIcon src="/icons/community.svg" alt="" />}
          title="Join communities"
          description="Find others building toward the same future. Communities on the Outpost are the early enclaves of a much larger world."
          actions={
            <Button
              variant="outlined"
              fullWidth
              onClick={() => router.push("/communities")}
            >
              Communities
            </Button>
          }
        />

        <FeatureCard
          icon={<CardIcon src="/icons/governance.svg" alt="" />}
          title="Govern the movement"
          description="Token holders with governor badges vote on how resources are allocated. This is a real say in a real direction."
          actions={
            <Button
              variant="outlined"
              fullWidth
              onClick={() => router.push("/governance")}
            >
              GOVERNANCE
            </Button>
          }
        />

        <FeatureCard
          icon={<CardIcon src="/icons/auction.svg" alt="" />}
          title="Participate in the fundraise"
          description="The ICO funds the development of Society Protocol itself. Contributing now is how you stake your place in what gets built."
          actions={
            <Button
              variant="outlined"
              fullWidth
              onClick={() => router.push("/auction")}
            >
              Fundraiser
            </Button>
          }
        />

        <WhyNowCard />
      </Box>

      <CommonQuestions />
    </Box>
  );
};
