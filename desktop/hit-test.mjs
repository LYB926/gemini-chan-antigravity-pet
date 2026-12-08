// Electron's screen coordinates are in DIPs. Only Chromium's page zoom is needed
// to convert CSS coordinates, including on a Retina or mixed-DPI display.
export function scaleHitRect({ x, y, width, height }, scale) {
  const left = Math.floor(x * scale);
  const top = Math.floor(y * scale);
  return {
    x: left, y: top,
    width: Math.ceil((x + width) * scale) - left,
    height: Math.ceil((y + height) * scale) - top
  };
}

function rowHalfWidth(rect, y) {
  const rx = rect.width / 2;
  const ry = rect.height / 2;
  const dy = Math.abs(y - rect.y - ry);
  if (dy > ry) return 0;
  if (rect.circle) return rx * Math.sqrt(1 - (dy / ry) ** 2);
  const radius = Math.min(rect.cornerRadius, rx, ry);
  const cornerY = Math.max(0, dy - (ry - radius));
  return rx - radius + Math.sqrt(radius ** 2 - cornerY ** 2);
}

export function hitsInteractiveRegion(cursor, position, scale, rects) {
  const x = cursor.x - position.x;
  const y = cursor.y - position.y;
  return rects.some(rect => {
    const hit = scaleHitRect(rect, scale);
    if (x < hit.x || x >= hit.x + hit.width || y < hit.y || y >= hit.y + hit.height) return false;
    if (!rect.circle && !rect.cornerRadius) return true;
    const halfWidth = rowHalfWidth(rect, y / scale);
    return halfWidth > 0 && Math.abs(x / scale - rect.x - rect.width / 2) <= halfWidth;
  });
}

export function windowHitShape(rects, scale) {
  return rects.flatMap(rect => {
    const bounds = scaleHitRect(rect, scale);
    if (!rect.circle && !rect.cornerRadius) return bounds;
    const rows = [];
    const center = (rect.x + rect.width / 2) * scale;
    for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
      const halfWidth = rowHalfWidth(rect, (y + 0.5) / scale) * scale;
      const x = Math.ceil(center - halfWidth - 0.5);
      const width = Math.ceil(center + halfWidth - 0.5) - x;
      if (width > 0) rows.push({ x, y, width, height: 1 });
    }
    return rows;
  });
}

export function usesWindowShape(platform = process.platform, env = process.env) {
  return platform === 'linux' && Boolean(env?.WAYLAND_DISPLAY || env?.XDG_SESSION_TYPE === 'wayland');
}

export function measureVisibleHitRegions(elements, shapes = new Map()) {
  return elements.filter(element => !element.hidden).map(element => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { x: left, y: top, width: right - left, height: bottom - top, ...shapes.get(element) };
  }).filter(rect => rect.width > 0 && rect.height > 0);
}
