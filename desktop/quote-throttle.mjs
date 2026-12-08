export const minDisplayMs = 5000;
export const bubbleDurationMs = 6200;

export function bubbleRemaining(expiresAt, now = Date.now()) {
  return expiresAt > now ? Math.max(minDisplayMs, expiresAt - now) : 0;
}

export function createQuoteThrottle(display, {
  now = () => performance.now(), schedule = setTimeout, cancel = clearTimeout
} = {}) {
  let unlockAt = -Infinity;
  let pending;
  let timer;

  function discardPending() {
    if (timer !== undefined) cancel(timer);
    timer = pending = undefined;
  }

  function reset() {
    discardPending();
    unlockAt = -Infinity;
  }

  function show(quote) {
    discardPending();
    if (display(quote) !== false) unlockAt = now() + minDisplayMs;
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
    discardPending,
    reset
  };
}
