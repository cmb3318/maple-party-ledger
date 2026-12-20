import { period } from "./model.js";
import { dropItems } from "./drop-items.js";

const icons = new Map(Object.values(dropItems).flat().map(([name, icon]) => [name, icon]));

// A monthly clear can have drops in an earlier weekly snapshot of the same month.
export function attachDropBadges(raids, state, now) {
  if (!state.experimentalDrops || !state.history?.weekly) return;
  const week = period("weekly", now);
  const month = period("monthly", now);
  const first = period("weekly", month.start).key;
  const records = Object.entries(state.history.weekly)
    .filter(([key]) => key >= first && key <= week.key)
    .flatMap(([, snapshot]) => snapshot.drops ?? []);
  for (const raid of raids) {
    const range = raid.boss.cycle === "monthly" ? month : week;
    const items = new Map();
    for (const entry of records) {
      if (entry.character !== raid.character.name || entry.boss !== raid.boss.name ||
          entry.at < range.start || entry.at >= range.end) continue;
      const item = items.get(entry.item) ?? {
        name: entry.item, icon: icons.get(entry.item), quantity: 0, notes: new Set(),
      };
      item.quantity += entry.quantity;
      if (entry.note) item.notes.add(entry.note);
      items.set(entry.item, item);
    }
    if (items.size) raid.drops = [...items.values()];
  }
}

export function renderDropBadges(host, raid, box) {
  host.querySelector(":scope > .drop-badges")?.remove();
  if (!raid?.drops?.length) return;
  const strip = document.createElement("span");
  strip.className = "drop-badges";
  const descriptions = raid.drops.map(({ name, quantity, notes }) =>
    [name + " × " + quantity, ...notes].join("\n"));
  const control = host.closest("button");
  control.setAttribute("aria-label", control.getAttribute("aria-label") + ", " + descriptions.join(", "));
  let limit = raid.drops.length;
  if (box) {
    const size = Math.max(1, Math.min(17, Math.floor(box.width - 2), Math.floor(box.height * .42)));
    strip.style.setProperty("--drop-size", size + "px");
    limit = Math.max(1, Math.floor((box.width - 2) / (size + 2)));
  }
  for (const [index, item] of raid.drops.slice(0, limit).entries()) {
    const badge = document.createElement("img");
    badge.draggable = false;
    badge.alt = item.name;
    badge.src = item.icon ? "/drop-icons/" + item.icon + ".png" : "/leaf.png";
    badge.dataset.dropInfo = index === limit - 1 && limit < raid.drops.length
      ? descriptions.slice(index).join("\n\n") : descriptions[index];
    strip.append(badge);
  }
  host.append(strip);
}

const tapsAfterHold = new WeakSet();
export function isSingleTap(event) {
  return event.detail <= 1 || tapsAfterHold.has(event);
}

export function setupDropTooltip(board) {
  const tip = document.createElement("div");
  tip.className = "drop-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.append(tip);
  let timer, heldButton, nextTap;
  const hide = () => {
    clearTimeout(timer);
    tip.hidden = true;
  };
  function show(icon) {
    tip.textContent = icon.dataset.dropInfo;
    tip.hidden = false;
    const rect = icon.getBoundingClientRect();
    const left = Math.min(rect.left, innerWidth - tip.offsetWidth - 8);
    const above = rect.top - tip.offsetHeight - 6;
    tip.style.left = Math.max(8, left) + "px";
    tip.style.top = Math.max(8, above >= 8 ? above : Math.min(rect.bottom + 6, innerHeight - tip.offsetHeight - 8)) + "px";
  }
  board.addEventListener("pointerover", (event) => {
    if (event.target.dataset.dropInfo && !event.buttons && event.pointerType !== "touch")
      show(event.target);
  });
  board.addEventListener("pointerout", (event) => {
    if (event.pointerType !== "touch") hide();
  });
  document.addEventListener("pointerdown", (event) => {
    hide();
    nextTap = event.pointerType === "touch" && heldButton?.contains(event.target) ? heldButton : null;
    heldButton = null;
    const icon = event.target;
    if (event.pointerType !== "touch" || !event.isPrimary || !icon.dataset.dropInfo || !board.contains(icon)) return;
    timer = setTimeout(() => {
      if (!icon.isConnected) return;
      heldButton = icon.closest("button");
      show(icon);
    }, 450);
  }, true);
  document.addEventListener("pointerup", () => clearTimeout(timer), true);
  document.addEventListener("pointercancel", hide, true);
  board.addEventListener("contextmenu", (event) => {
    if (event.target.dataset.dropInfo) event.preventDefault();
  });
  // Browsers may count a held touch as the first half of a double tap.
  board.addEventListener("click", (event) => {
    if (nextTap?.contains(event.target)) tapsAfterHold.add(event);
    if (!heldButton?.contains(event.target) || !event.detail) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener("scroll", hide, { passive: true });
  window.addEventListener("resize", hide);
  window.addEventListener("blur", hide);
  return hide;
}
