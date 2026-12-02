export const ASSISTANT_LABEL = "AOC-AI Assistant · Super Administrator";

export function windowSize(viewport) {
  return { width: Math.max(240, Math.min(940, viewport.width - 24)), height: Math.max(180, Math.min(720, viewport.height - 96)) };
}
export function clampPoint(point, viewport, size = { width: 60, height: 60 }) {
  return { x: Math.max(8, Math.min(Number.isFinite(point?.x) ? point.x : viewport.width >= 900 ? 260 : 20, viewport.width - size.width - 8)),
    y: Math.max(8, Math.min(Number.isFinite(point?.y) ? point.y : viewport.height - 80, viewport.height - size.height - 8)) };
}
export function windowPoint(launcher, viewport) {
  const size = windowSize(viewport);
  return clampPoint({ x: launcher.x, y: launcher.y - size.height - 12 }, viewport, size);
}
export function assistantHistoryKey(adminId) {
  return `aoc-admin-assistant-history-v2:${encodeURIComponent(String(adminId))}`;
}
