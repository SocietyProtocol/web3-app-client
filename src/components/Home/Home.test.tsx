import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { Button } from "@mui/material";

const routerPush = vi.hoisted(() => vi.fn());
const envMock = vi.hoisted(() => ({ heroVideoUrl: undefined as string | undefined }));
const accountMock = vi.hoisted(() => ({
  isConnected: false,
  address: undefined as `0x${string}` | undefined,
}));
const profileMock = vi.hoisted(() => ({
  data: undefined as bigint | undefined,
  isLoading: false,
}));
const wagmiReadyMock = vi.hoisted(() => ({ current: true }));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: <T,>(initial: T | (() => T)) => [
    typeof initial === "function" ? (initial as () => T)() : initial,
    vi.fn(),
  ],
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));
vi.mock("wagmi", () => ({
  useAccount: () => accountMock,
}));
vi.mock("@/data/users/useProfileId", () => ({
  useProfileId: () => profileMock,
}));
vi.mock("@/hooks/useCheckWrongNetwork", () => ({
  useCheckWrongNetwork: () => ({ isWrongNetwork: false }),
}));
vi.mock("@/atoms/wagmiReady", () => ({
  useWagmiReady: () => wagmiReadyMock.current,
}));
vi.mock("@/lib/env", () => ({ env: envMock }));
vi.mock("../Wallet/ConnectButton", () => ({ ConnectButton: () => null }));
vi.mock("../MarkdownRenderer/MarkdownRenderer", () => ({
  MarkdownRenderer: () => null,
}));

import { Home } from "./Home";
import { FeatureCard } from "./FeatureCard";
import { WelcomeCard } from "./WelcomeCard";
import { HeroVideoCard } from "./HeroVideoCard";
import { WhyNowCard } from "./WhyNowCard";

const elements = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [
    node,
    ...Object.values(node.props).flatMap((prop) => elements(prop as ReactNode)),
  ];
};

const themeStub = {
  palette: {
    border: { bubble: "#4F4F4F" },
    warning: { light: "#C97744" },
  },
} as never;

describe("Home (Figma Home -v2)", () => {
  it("falls back to WelcomeCard with Learn About Society Protocol link when heroVideoUrl is unset", () => {
    envMock.heroVideoUrl = undefined;
    accountMock.isConnected = false;
    profileMock.data = undefined;
    routerPush.mockReset();

    const tree = elements(Home());
    const welcome = tree.find((el) => el.type === WelcomeCard);
    const heroVideo = tree.find((el) => el.type === HeroVideoCard);
    const whyNow = tree.find((el) => el.type === WhyNowCard);

    expect(welcome).toBeDefined();
    expect(welcome?.props.learnMoreUrl).toContain("societyprotocol.io");
    expect(heroVideo).toBeUndefined();
    expect(whyNow).toBeDefined();
  });

  it("renders HeroVideoCard when heroVideoUrl is configured", () => {
    envMock.heroVideoUrl = "https://example.test/outpost.mp4";
    accountMock.isConnected = false;
    profileMock.data = undefined;

    const tree = elements(Home());
    const welcome = tree.find((el) => el.type === WelcomeCard);
    const heroVideo = tree.find((el) => el.type === HeroVideoCard);

    expect(heroVideo).toBeDefined();
    expect(heroVideo?.props.videoUrl).toBe("https://example.test/outpost.mp4");
    expect(welcome).toBeUndefined();
  });

  it("highlights 'Build your identity' card when logged out or missing profile, and uses 'GOVERNANCE' label on Card 4", () => {
    envMock.heroVideoUrl = undefined;
    accountMock.isConnected = true;
    accountMock.address = "0x0000000000000000000000000000000000000001";
    profileMock.data = BigInt(0);
    profileMock.isLoading = false;
    routerPush.mockReset();

    const tree = elements(Home());
    const featureCards = tree.filter((el) => el.type === FeatureCard);
    expect(featureCards).toHaveLength(5);

    const identityCard = featureCards[0];
    expect(identityCard.props.title).toBe("Build your identity");
    expect(identityCard.props.highlighted).toBe(true);

    const identityBtn = elements(identityCard.props.actions as ReactNode).find(
      (el) => el.type === Button,
    );
    expect(identityBtn?.props.children).toBe("Claim your account");

    const governCard = featureCards[3];
    expect(governCard.props.title).toBe("Govern the movement");
    const governBtn = elements(governCard.props.actions as ReactNode).find(
      (el) => el.type === Button,
    );
    expect(governBtn?.props.children).toBe("GOVERNANCE");
    (governBtn?.props.onClick as () => void)();
    expect(routerPush).toHaveBeenCalledWith("/governance");
  });

  it("uses warning.light highlight border and 38px radius on highlighted FeatureCard", () => {
    const highlightedEl = FeatureCard({
      icon: null,
      title: "Build your identity",
      description: "desc",
      highlighted: true,
    }) as ReactElement<{
      sx: Array<{ border: (t: never) => string; borderRadius: string; padding: number }>;
    }>;

    const highlightedSx = Array.isArray(highlightedEl.props.sx)
      ? highlightedEl.props.sx[0]
      : highlightedEl.props.sx;
    expect(highlightedSx.border(themeStub)).toBe("1px solid #C97744");
    expect(highlightedSx.borderRadius).toBe("38px");
    expect(highlightedSx.padding).toBe(3);

    const normalEl = FeatureCard({
      icon: null,
      title: "Earn badges",
      description: "desc",
      highlighted: false,
    }) as ReactElement<{ sx: Array<{ border: (t: never) => string }> }>;

    const normalSx = Array.isArray(normalEl.props.sx)
      ? normalEl.props.sx[0]
      : normalEl.props.sx;
    expect(normalSx.border(themeStub)).toBe("1px solid #4F4F4F");
  });

  it("uses 38px radius on WelcomeCard and WhyNowCard", () => {
    const welcomeEl = WelcomeCard({
      learnMoreUrl: "https://example.test",
    }) as ReactElement<{ sx: { borderRadius: string; padding: number } }>;
    expect(welcomeEl.props.sx.borderRadius).toBe("38px");
    expect(welcomeEl.props.sx.padding).toBe(3);

    const whyNowEl = WhyNowCard() as ReactElement<{ sx: { borderRadius: string; padding: number } }>;
    expect(whyNowEl.props.sx.borderRadius).toBe("38px");
    expect(whyNowEl.props.sx.padding).toBe(3);
  });

  it("uses 34px radius with no border on HeroVideoCard", () => {
    const heroEl = HeroVideoCard({
      videoUrl: "https://example.test/video.mp4",
    }) as ReactElement<{ children: ReactElement[] }>;
    const tree = elements(heroEl);
    const cardButton = tree.find((el) => el.props.role === "button");
    const sx = cardButton?.props.sx as { borderRadius: string; border?: unknown };
    expect(sx.borderRadius).toBe("34px");
    expect(sx.border).toBeUndefined();
  });
});
