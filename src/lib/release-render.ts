import { cacheSignal } from "react";

/**
 * Call this in every render on the server, also those for a click on a link or
 * a prefetch: generateMetadata of the root layout is part of them all.
 *
 * When a render is done, React aborts cacheSignal with an Error. Until somebody
 * reads the stack of an Error, V8 keeps the objects its functions were called
 * on: here one of Node's timers, which leads to the pages rendered before. Under
 * constant load so no page was ever let go, until the server ran out of memory.
 * Reading the stack once turns it into text.
 */
export function releaseRenderWhenDone() {
  const signal = cacheSignal();
  signal?.addEventListener("abort", () => void signal.reason?.stack, { once: true });
}
