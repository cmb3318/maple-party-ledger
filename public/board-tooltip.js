export function positionBoardTooltip(tooltip, x, y) {
  tooltip.hidden = false;
  const margin = 8;
  const gap = 14;
  const { clientWidth, clientHeight } = document.documentElement;
  const { width, height } = tooltip.getBoundingClientRect();
  const left = x + gap + width <= clientWidth - margin ? x + gap : x - gap - width;
  tooltip.style.left = Math.max(margin, left) + "px";
  tooltip.style.top = Math.max(margin, Math.min(y + gap, clientHeight - height - margin)) + "px";
}
