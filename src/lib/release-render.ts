import { cacheSignal } from "react";

/**
 * Call this while a page is rendered on the server. When the render is done,
 * React aborts cacheSignal with an Error. Until somebody reads the stack of an
 * Error, V8 keeps the objects its functions were called on: here one of Node's
 * timers, which leads to the pages rendered before. Under constant load so no
 * page was ever let go, until the server ran out of memory. Reading the stack
 * once turns it into text.
 */
export function releaseRenderWhenDone() {
  const signal = cacheSignal();
  signal?.addEventListener("abort", () => void signal.reason?.stack, { once: true });
}
