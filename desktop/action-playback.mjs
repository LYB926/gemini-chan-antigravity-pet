const previewMs = 12_000;
const headpatMs = 2_400;

export function createActionPlayback(settings, clock = Date.now) {
  let preview;
  let petUntil = 0;

  return {
    get selected() { return settings.pinned ?? preview?.id ?? null; },
    select(id) {
      petUntil = 0;
      settings.pinned = settings.lockAction ? id : null;
      preview = id !== null && !settings.lockAction ? { id, until: clock() + previewMs } : undefined;
    },
    setLocked(locked) {
      settings.lockAction = locked;
      if (!locked) {
        settings.pinned = null;
        preview = undefined;
      }
    },
    headpat() { petUntil = clock() + headpatMs; },
    resolve({ state, activityHookAt }, petAction) {
      const now = clock();
      if (preview && (now >= preview.until || activityHookAt > preview.until - previewMs)) {
        preview = undefined;
      }
      if (now < petUntil) return petAction;
      if (petUntil) {
        petUntil = 0;
        preview = undefined;
      }
      return this.selected ?? state;
    }
  };
}
