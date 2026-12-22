import { bossIcon } from "./raid-images.js";

function positionBoardTooltip(tooltip, x, y) {
  tooltip.hidden = false;
  const margin = 8;
  const gap = 14;
  const { clientWidth, clientHeight } = document.documentElement;
  const { width, height } = tooltip.getBoundingClientRect();
  const left = x + gap + width <= clientWidth - margin ? x + gap : x - gap - width;
  tooltip.style.left = Math.max(margin, left) + "px";
  tooltip.style.top = Math.max(margin, Math.min(y + gap, clientHeight - height - margin)) + "px";
}

export function setupBoardTooltip(host, tooltip, describe, formatMeso) {
  let owner, shown, x, y;
  const name = document.createElement("strong");
  const status = document.createElement("span");
  const party = document.createElement("span");
  const meso = document.createElement("strong");
  name.className = "tm-tip-name";
  party.className = "tm-tip-party";
  meso.className = "tm-tip-meso";

  function hide(entry) {
    if (entry && owner !== entry) return;
    owner = shown = undefined;
    tooltip.hidden = true;
  }
  function refresh(entry) {
    if (owner !== entry) return;
    const node = entry.path.at(-1);
    if (node === shown) return;
    const {raid} = node;
    tooltip.classList.toggle("tm-raid-tip", Boolean(raid));
    if (raid) {
      if (shown?.raid?.boss.id !== raid.boss.id)
        tooltip.replaceChildren(bossIcon(raid.boss), name, status, party, meso);
      name.textContent = raid.boss.name;
      status.className = raid.done ? "tm-tip-done" : "tm-tip-pending";
      status.textContent = raid.done ? "격파" : "미격파";
      party.textContent = raid.size === 1 ? "솔로" : raid.size + "인(" + (raid.squad?.name || "파티 미지정") + ")";
      meso.textContent = formatMeso(node.amount);
    } else tooltip.textContent = describe(entry.path);
    shown = node;
    positionBoardTooltip(tooltip, x, y);
  }
  function show(left, top, entry) {
    if (host.closest(".drag-selecting")) return hide();
    owner = entry;
    x = left;
    y = top;
    if (entry.path.at(-1) === shown) positionBoardTooltip(tooltip, x, y);
    else refresh(entry);
  }
  function bind(entry) {
    const {label} = entry;
    label.addEventListener("pointermove", event => {
      if (event.target.dataset.dropInfo || host.closest(".drag-selecting")) return hide();
      if (!event.buttons && event.pointerType !== "touch") show(event.clientX, event.clientY, entry);
    });
    label.addEventListener("pointerleave", event => {
      if (event.pointerType !== "touch") hide(entry);
    });
    label.addEventListener("focus", () => {
      if (owner === entry || !label.matches(":focus-visible")) return;
      const rect = label.getBoundingClientRect();
      show(rect.left, rect.bottom, entry);
    });
    label.addEventListener("blur", () => hide(entry));
  }
  document.addEventListener("pointerdown", event => {
    if (owner && !owner.label.contains(event.target)) hide();
  });
  return {show, hide, bind, refresh};
}
