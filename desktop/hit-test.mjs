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

export function hitsInteractiveRegion(cursor, position, scale, rects) {
  const x = cursor.x - position.x;
  const y = cursor.y - position.y;
  return rects.some(rect => {
    const hit = scaleHitRect(rect, scale);
    return x >= hit.x && x < hit.x + hit.width && y >= hit.y && y < hit.y + hit.height;
  });
}

export function measureVisibleHitRegions(elements) {
  return elements.filter(element => !element.hidden).map(element => {
    const bounds = element.getBoundingClientRect();
    const x = Math.floor(bounds.left);
    const y = Math.floor(bounds.top);
    return { x, y, width: Math.ceil(bounds.right) - x, height: Math.ceil(bounds.bottom) - y };
  }).filter(rect => rect.width > 0 && rect.height > 0);
}
