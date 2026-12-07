const contextCategories = [
  ['messages', 'Conversation Messages'],
  ['replies', 'Agent Replies'],
  ['tools', 'Tool Calls'],
  ['system', 'System & Extensions']
];

export function contextTokenCount(value, digits = 0) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(digits || 1) + 'M';
  return value >= 1000 ? (value / 1000).toFixed(digits) + 'k' : String(value);
}

export function contextReadouts(context) {
  const known = context && (context.available || context.isEmpty || context.usedTokens > 0);
  const usedPct = known ? (context.usedPct ?? 0) : null;
  return {
    usedPct,
    percent: known ? usedPct.toFixed(1) + '%' : '—',
    tokens: known ? contextTokenCount(context.usedTokens, 1) + ' / ' + contextTokenCount(context.contextLimit) : '—'
  };
}

export function renderContextBreakdown(doc, bar, grid, context, localize) {
  const segments = [];
  const cells = [];
  const limit = Math.max(context?.contextLimit || 0, context?.usedTokens || 0);
  for (const [key, name] of contextCategories) {
    const { tokens = 0, pct = 0 } = context?.buckets?.[key] ?? {};
    const caption = localize(name);
    const segment = doc.createElement('span');
    segment.dataset.bucket = key;
    segment.style.flexBasis = (limit ? 100 * tokens / limit : 0) + '%';
    segment.title = localize('{category}: {tokens} tokens ({percent}%)', {
      category: caption, tokens: tokens.toLocaleString(), percent: pct.toFixed(1)
    });
    const cell = doc.createElement('span');
    cell.className = 'context-category';
    cell.dataset.bucket = key;
    cell.title = segment.title;
    const title = doc.createElement('span');
    title.textContent = caption;
    const value = doc.createElement('strong');
    value.textContent = contextTokenCount(tokens, tokens < 100_000 ? 1 : 0);
    cell.append(title, value);
    segments.push(segment);
    cells.push(cell);
  }
  bar.replaceChildren(...segments);
  grid.replaceChildren(...cells);
}
