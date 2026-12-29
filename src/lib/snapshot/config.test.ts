import { describe, expect, it } from "vitest";
import {
  isSafeEndpoint,
  parseSnapshotSpaceId,
  parseSnapshotSpaceLink,
  snapshotEndpoints,
  snapshotProposalUrl,
  snapshotSpaceConfig,
} from "./config";

const PROD_LINK = "https://snapshot.box/#/s:society.eth";
const TESTNET_LINK = "https://testnet.snapshot.box/#/s-tn:society-test.eth";
// A main-hub ("s:") space opened through the testnet host.
const TESTNET_HOST_S_LINK = "https://testnet.snapshot.box/#/s:society-test.eth";
const E2E_LINK = "https://snapshot.invalid/#/s:e2e-society.eth";

const MAIN = {
  hubGraphqlUrl: "https://hub.snapshot.org/graphql",
  sequencerUrl: "https://seq.snapshot.org/",
};
const TESTNET = {
  hubGraphqlUrl: "https://testnet.hub.snapshot.org/graphql",
  sequencerUrl: "https://testnet.seq.snapshot.org/",
};

describe("parseSnapshotSpaceId", () => {
  it("reads the id from the prod link", () => {
    expect(parseSnapshotSpaceId(PROD_LINK)).toBe("society.eth");
  });

  it("stops at the next slash", () => {
    expect(
      parseSnapshotSpaceId(
        "https://snapshot.box/#/s:society.eth/proposal/0xabc",
      ),
    ).toBe("society.eth");
  });

  it("reads the e2e and testnet links", () => {
    expect(parseSnapshotSpaceId(E2E_LINK)).toBe("e2e-society.eth");
    expect(parseSnapshotSpaceId(TESTNET_LINK)).toBe("society-test.eth");
  });

  it.each([
    ["undefined", undefined],
    ["empty string", ""],
    ["no fragment", "https://snapshot.box/"],
    ["other fragment", "https://snapshot.box/#/explore"],
    ["empty id", "https://snapshot.box/#/s:"],
    ["empty id before slash", "https://snapshot.box/#/s:/proposal/0xabc"],
    ["whitespace", "https://snapshot.box/#/s:society .eth"],
    ["trailing newline", "https://snapshot.box/#/s:society.eth\n"],
    ["uppercase", "https://snapshot.box/#/s:Society.eth"],
    ["empty testnet id", "https://testnet.snapshot.box/#/s-tn:"],
    ["uppercase testnet id", "https://testnet.snapshot.box/#/s-tn:Society.eth"],
    ["unknown network", "https://snapshot.box/#/sx:society.eth"],
  ])("rejects %s", (_label, link) => {
    expect(parseSnapshotSpaceId(link)).toBeUndefined();
  });
});

describe("parseSnapshotSpaceLink", () => {
  it("reads the network prefix", () => {
    expect(parseSnapshotSpaceLink(PROD_LINK)).toEqual({
      network: "s",
      spaceId: "society.eth",
    });
    expect(parseSnapshotSpaceLink(TESTNET_LINK)).toEqual({
      network: "s-tn",
      spaceId: "society-test.eth",
    });
    expect(
      parseSnapshotSpaceLink(
        "https://testnet.snapshot.box/#/s-tn:society-test.eth/proposal/0x1",
      ),
    ).toEqual({ network: "s-tn", spaceId: "society-test.eth" });
  });
});

describe("isSafeEndpoint", () => {
  it.each([
    "https://hub.snapshot.org",
    "https://seq.snapshot.invalid/",
    "http://localhost:8080",
    "http://localhost:8080/graphql",
    "http://127.0.0.1",
    "http://127.0.0.1:3000/",
  ])("accepts %s", (url) => {
    expect(isSafeEndpoint(url)).toBe(true);
  });

  it.each([
    "http://evil.com",
    "http://localhost.evil.com",
    "https://u:p@x.com",
    "https://u@x.com",
    "https://:p@x.com",
    "http://user@localhost",
    "ftp://x.com",
    "javascript:alert(1)",
    "not a url",
    "",
  ])("rejects %s", (url) => {
    expect(isSafeEndpoint(url)).toBe(false);
  });
});

describe("snapshotEndpoints", () => {
  it("uses the main hub and sequencer for non-testnet hosts", () => {
    expect(snapshotEndpoints(PROD_LINK, {})).toEqual(MAIN);
    expect(snapshotEndpoints(E2E_LINK, {})).toEqual(MAIN);
  });

  it("uses the testnet hub and sequencer for testnet. hosts", () => {
    expect(snapshotEndpoints(TESTNET_LINK, {})).toEqual(TESTNET);
    expect(snapshotEndpoints(TESTNET_HOST_S_LINK, {})).toEqual(TESTNET);
  });

  it("uses the testnet hub and sequencer for s-tn: spaces on any host", () => {
    expect(
      snapshotEndpoints("https://snapshot.invalid/#/s-tn:e2e-society.eth", {}),
    ).toEqual(TESTNET);
  });

  it("returns undefined when the link has no space id", () => {
    expect(snapshotEndpoints("https://snapshot.box/", {})).toBeUndefined();
    expect(snapshotEndpoints("https://snapshot.box/#/s:", {})).toBeUndefined();
  });

  it("returns undefined when the link is not a URL", () => {
    expect(snapshotEndpoints("#/s:society.eth", {})).toBeUndefined();
  });

  it("lets overrides win", () => {
    expect(
      snapshotEndpoints(PROD_LINK, {
        hubUrl: "https://hub.snapshot.invalid",
        sequencerUrl: "https://seq.snapshot.invalid/",
      }),
    ).toEqual({
      hubGraphqlUrl: "https://hub.snapshot.invalid/graphql",
      sequencerUrl: "https://seq.snapshot.invalid/",
    });
  });

  it("treats the hub override as a base origin", () => {
    expect(
      snapshotEndpoints(PROD_LINK, { hubUrl: "https://hub.example/ignored" })
        ?.hubGraphqlUrl,
    ).toBe("https://hub.example/graphql");
  });

  it("keeps the sequencer override exactly as given", () => {
    expect(
      snapshotEndpoints(PROD_LINK, { sequencerUrl: "https://seq.example" })
        ?.sequencerUrl,
    ).toBe("https://seq.example");
  });

  it("applies one override and keeps the other default", () => {
    expect(
      snapshotEndpoints(TESTNET_LINK, { hubUrl: "http://localhost:8080" }),
    ).toEqual({
      hubGraphqlUrl: "http://localhost:8080/graphql",
      sequencerUrl: TESTNET.sequencerUrl,
    });
    expect(
      snapshotEndpoints(PROD_LINK, { sequencerUrl: "http://127.0.0.1/" }),
    ).toEqual({
      hubGraphqlUrl: MAIN.hubGraphqlUrl,
      sequencerUrl: "http://127.0.0.1/",
    });
  });

  it("treats empty and whitespace-only overrides as unset", () => {
    expect(
      snapshotEndpoints(PROD_LINK, { hubUrl: "", sequencerUrl: "" }),
    ).toEqual(MAIN);
    expect(
      snapshotEndpoints(TESTNET_LINK, { hubUrl: "  ", sequencerUrl: "\t" }),
    ).toEqual(TESTNET);
  });

  it.each(["http://evil.com", "https://u:p@x.com", "not a url"])(
    "returns undefined for invalid override %s",
    (bad) => {
      expect(snapshotEndpoints(PROD_LINK, { hubUrl: bad })).toBeUndefined();
      expect(
        snapshotEndpoints(PROD_LINK, { sequencerUrl: bad }),
      ).toBeUndefined();
    },
  );
});

describe("snapshotSpaceConfig", () => {
  it("builds the full config", () => {
    expect(snapshotSpaceConfig("governance", PROD_LINK, {})).toEqual({
      key: "governance",
      spaceId: "society.eth",
      linkUrl: PROD_LINK,
      linkOrigin: "https://snapshot.box",
      ...MAIN,
    });
  });

  it("builds the e2e config with overrides", () => {
    expect(
      snapshotSpaceConfig("spec", E2E_LINK, {
        hubUrl: "https://hub.snapshot.invalid",
        sequencerUrl: "https://seq.snapshot.invalid/",
      }),
    ).toEqual({
      key: "spec",
      spaceId: "e2e-society.eth",
      linkUrl: E2E_LINK,
      linkOrigin: "https://snapshot.invalid",
      hubGraphqlUrl: "https://hub.snapshot.invalid/graphql",
      sequencerUrl: "https://seq.snapshot.invalid/",
    });
  });

  it("keeps the link verbatim", () => {
    const link = "https://snapshot.box/#/s:society.eth/proposal/0xabc";
    const cfg = snapshotSpaceConfig("governance", link, {});
    expect(cfg?.linkUrl).toBe(link);
    expect(cfg?.spaceId).toBe("society.eth");
  });

  it("returns undefined without a usable link", () => {
    expect(snapshotSpaceConfig("governance", undefined, {})).toBeUndefined();
    expect(snapshotSpaceConfig("governance", "", {})).toBeUndefined();
    expect(
      snapshotSpaceConfig("governance", "https://snapshot.box/", {}),
    ).toBeUndefined();
    expect(
      snapshotSpaceConfig("governance", "https://snapshot.box/#/s:Society.eth", {}),
    ).toBeUndefined();
  });

  it.each(["http://evil.com", "https://u:p@x.com", "not a url"])(
    "returns undefined for invalid override %s",
    (bad) => {
      expect(
        snapshotSpaceConfig("governance", PROD_LINK, { hubUrl: bad }),
      ).toBeUndefined();
      expect(
        snapshotSpaceConfig("governance", PROD_LINK, { sequencerUrl: bad }),
      ).toBeUndefined();
    },
  );
});

describe("snapshotProposalUrl", () => {
  it("links to the proposal on the configured Snapshot host", () => {
    const cfg = snapshotSpaceConfig("governance", E2E_LINK, {});
    expect(cfg).toBeDefined();
    expect(snapshotProposalUrl(cfg!, "0xabc")).toBe(
      "https://snapshot.invalid/#/s:e2e-society.eth/proposal/0xabc",
    );
  });

  it("keeps the s-tn: prefix and the testnet origin for testnet spaces", () => {
    const cfg = snapshotSpaceConfig("spec", TESTNET_LINK, {});
    expect(snapshotProposalUrl(cfg!, "0x1")).toBe(
      "https://testnet.snapshot.box/#/s-tn:society-test.eth/proposal/0x1",
    );
  });

  it("keeps the s: prefix of a link on the testnet host", () => {
    const cfg = snapshotSpaceConfig("spec", TESTNET_HOST_S_LINK, {});
    expect(snapshotProposalUrl(cfg!, "0x1")).toBe(
      "https://testnet.snapshot.box/#/s:society-test.eth/proposal/0x1",
    );
  });
});
