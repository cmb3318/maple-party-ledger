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
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let feedback = [];
  const name = document.createElement("strong");
  const status = document.createElement("span");
  const party = document.createElement("span");
  const meso = document.createElement("strong");
  name.className = "tm-tip-name";
  party.className = "tm-tip-party";
  meso.className = "tm-tip-meso";

  function stopFeedback() {
    for (const animation of feedback) animation.cancel();
    feedback = [];
  }
  function react(done) {
    stopFeedback();
    if (reduced.matches) return;
    const color = getComputedStyle(status).color;
    const timing = { duration: 310, easing: "cubic-bezier(.22,.7,.3,1)" };
    feedback = [
      tooltip.animate([
        { boxShadow: "inset 3px 0 " + color + ", 0 5px 16px #0008",
          backgroundColor: "color-mix(in srgb, " + color + " 14%, var(--panel-2))" },
        { boxShadow: "inset 0 0 transparent, 0 5px 16px #0008", backgroundColor: "var(--panel-2)" },
      ], timing),
      status.animate([
        { transform: "translateY(" + (done ? 4 : -4) + "px)", opacity: .45 },
        { transform: "translateY(0) scale(1.08)", opacity: 1, offset: .55 },
        { transform: "none" },
      ], timing),
      tooltip.firstElementChild.animate([
        { transform: "none" },
        { transform: done ? "translateY(-2px) scale(1.1)" : "scale(.9)", offset: .36 },
        { transform: "none" },
      ], timing),
    ];
  }
  reduced.addEventListener("change", stopFeedback);
  function hide(entry) {
    if (entry && owner !== entry) return;
    stopFeedback();
    owner = shown = undefined;
    tooltip.hidden = true;
  }
  function refresh(entry) {
    if (owner !== entry) return;
    const node = entry.path.at(-1);
    if (node === shown) return;
    const {raid} = node;
    const sameRaid = raid && shown?.raid && shown.raidKey === node.raidKey;
    const changed = sameRaid && shown.raid.done !== raid.done;
    if (!sameRaid) stopFeedback();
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
    if (changed) react(raid.done);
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
