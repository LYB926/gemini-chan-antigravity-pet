import { minBubbleDisplayMs } from '../sidecars/gemini_chan/interactions.mjs';

export const minDisplayMs = minBubbleDisplayMs;

export function createQuoteThrottle(display, {
  now = () => performance.now(), schedule = setTimeout, cancel = clearTimeout
} = {}) {
  let unlockAt = -Infinity;
  let pending;
  let timer;

  function reset() {
    if (timer !== undefined) cancel(timer);
    timer = pending = undefined;
    unlockAt = -Infinity;
  }

  function show(quote) {
    reset();
    unlockAt = now() + minDisplayMs;
    display(quote);
  }

  function flush() {
    const remaining = unlockAt - now();
    if (remaining > 0) timer = schedule(flush, remaining);
    else show(pending);
  }

  return {
    offer(quote) {
      const remaining = unlockAt - now();
      if (quote.interactive || remaining <= 0) show(quote);
      else {
        pending = quote;
        timer ??= schedule(flush, remaining);
      }
    },
    reset
  };
}
