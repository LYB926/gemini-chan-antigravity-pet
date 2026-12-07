import { contextReadouts, contextTokenCount } from '../scripts/context-display.mjs';
import { t } from '../sidecars/gemini_chan/i18n.mjs';

export function bindRingPopover(rings, render, pointerDragEnabled = () => false) {
  let open = null;
  function select(kind) {
    open = kind;
    for (const [key, button] of Object.entries(rings)) {
      button.setAttribute('aria-expanded', String(key === open));
    }
    render(open);
  }
  function toggle(kind) {
    if (!rings[kind].hidden) select(open === kind ? null : kind);
  }
  for (const [kind, button] of Object.entries(rings)) {
    button.addEventListener('click', event => {
      if (!event?.detail || !pointerDragEnabled()) toggle(kind);
    });
  }
  return {
    toggle,
    close() {
      if (open) select(null);
    },
    refresh() {
      if (open && rings[open].hidden) select(null);
      else if (open) render(open);
    }
  };
}


export function contextRingReadout(context, mode, language) {
  const { usedPct } = contextReadouts(context);
  const percent = usedPct === null ? '—' : Math.round(usedPct) + '%';
  const tokens = usedPct === null ? '—' : contextTokenCount(context.usedTokens);
  return {
    primary: mode === 'tokens' ? tokens : percent,
    secondary: mode === 'tokens' ? percent : tokens + ' · ' + t(language, 'CTX'),
    showOrigin: usedPct === 0,
    arc: usedPct > 0 ? Math.min(100, Math.max(3, usedPct)) : 0
  };
}
