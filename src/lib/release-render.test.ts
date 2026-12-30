import { expect, it, vi } from "vitest";

const render = vi.hoisted(() => ({ signal: null as AbortSignal | null }));
vi.mock("react", () => ({ cacheSignal: () => render.signal }));

import { releaseRenderWhenDone } from "./release-render";

it("reads the stack of the error that ends a render, so that V8 lets go of the page", () => {
  const controller = new AbortController();
  render.signal = controller.signal;
  releaseRenderWhenDone();

  const done = new Error("render completed");
  const stack = vi.fn(() => "text");
  Object.defineProperty(done, "stack", { get: stack });
  controller.abort(done);
  expect(stack).toHaveBeenCalledTimes(1);
});

it("does nothing outside a render", () => {
  render.signal = null;
  expect(releaseRenderWhenDone).not.toThrow();
});
