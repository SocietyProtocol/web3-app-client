import { expect, it, vi } from "vitest";

const releaseRenderWhenDone = vi.hoisted(() => vi.fn());
vi.mock("@/lib/release-render", () => ({ releaseRenderWhenDone }));
vi.mock("@/theme/fonts", () => ({}));
vi.mock("./providers", () => ({}));
vi.mock("@/components/Layout/LayoutContent", () => ({}));
vi.mock("@/components/TopLoader/TopLoader", () => ({}));
vi.mock("@/components/PostHogPageView", () => ({}));
vi.mock("@/data/auction/utils", () => ({}));
vi.mock("@/lib/env", () => ({ env: {} }));

import * as layout from "./layout";

it("releases a render from the metadata, which Next.js also asks for when a click or a prefetch skips the layout", () => {
  expect(layout).toHaveProperty("generateMetadata");
  expect(layout.generateMetadata().title).toMatchObject({ default: "Society Protocol" });
  expect(releaseRenderWhenDone).toHaveBeenCalledTimes(1);
});
