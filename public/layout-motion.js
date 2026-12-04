import { squarify } from "./treemap.js";

const flow = "cubic-bezier(.22,.7,.3,1)";
const px = value => value + "px";
const box = (x, y, width, height) => ({left: px(x), top: px(y), width: px(width), height: px(height)});
const frame = rect => box(rect.left, rect.top, rect.width, rect.height);
const tileRoots = host => [...host.querySelectorAll(".tm-stage > .tm-tile")];
const tileName = tile => tile.querySelector(":scope > .tm-label .tm-name")?.textContent;

export function setupLayoutMotion(board, map, reduced) {
  let run;
  const finish = () => {
    if (!run) return;
    const { native, layer, animations } = run;
    run = undefined;
    native.classList.remove("layout-motion-active");
    layer?.remove();
    animations.forEach(animation => animation.cancel());
  };
  const newRun = (native, layer) => {
    finish();
    run = { native, layer, animations: [] };
    native.classList.add("layout-motion-active");
    return run;
  };
  function play(current, element, frames, duration, delay = 0) {
    const animation = element.animate(frames, {duration, delay, easing: flow, fill: "both"});
    current.animations.push(animation);
    return animation;
  }
  function settle(current) {
    Promise.allSettled(current.animations.map(animation => animation.finished)).then(() => {
      if (run === current) finish();
    });
  }
  function enter() {
    if (reduced.matches || !map.animate || map.hidden) return;
    const roots = tileRoots(map);
    if (!roots.length) return;
    const action = newRun(map);
    const stages = new Map();
    for (const tile of roots) {
      if (!stages.has(tile.parentElement)) stages.set(tile.parentElement, []);
      stages.get(tile.parentElement).push(tile);
    }
    for (const [stage, tiles] of stages) {
      const { clientWidth: width, clientHeight: height } = stage;
      const equal = squarify(tiles.map(tile => ({tile, amount: 1})), {x: 0, y: 0, width, height});
      for (const {item: {tile}, x, y, width: w, height: h} of equal) {
        const gap = Math.min(8, w / 3, h / 3);
        const start = box(x + gap / 2, y + gap / 2, w - gap, h - gap);
        const end = Object.fromEntries(Object.keys(start).map(key => [key, tile.style[key]]));
        play(action, tile, [
          {...start, clipPath: "inset(7% round 8px)", offset: 0},
          {...start, clipPath: "inset(0%)", offset: .22},
          {...end, clipPath: "inset(0%)", offset: 1},
        ], 530);
      }
      const leaves = [...stage.querySelectorAll(".tm-tile:not(.tm-group)")]
        .filter(tile => tile.parentElement !== stage);
      leaves.forEach((tile, i) => {
        play(action, tile, [
          {opacity: 0, transform: "scale(.72)", clipPath: "inset(38%)"},
          {opacity: tile.classList.contains("tm-cleared") ? .62 : 1, transform: "none", clipPath: "inset(0%)"},
        ], 270, 120 + Math.min(i / Math.max(leaves.length - 1, 1), 1) * 130);
      });
      for (const tile of stage.querySelectorAll(".tm-tile.tm-group")) {
        if (tile.parentElement === stage) continue;
        play(action, tile, [{opacity: 0}, {opacity: 1}], 160, 100);
      }
    }
    settle(action);
  }

  function captureExit() {
    if (reduced.matches || map.hidden || !map.animate) return [];
    return tileRoots(map).filter(tile => {
      const r = tile.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight && r.width > 0 && r.height > 0;
    }).map(tile => ({
      rect: tile.getBoundingClientRect(),
      name: tileName(tile),
      monthly: Boolean(tile.closest("[data-monthly-section]")),
      clone: tile.cloneNode(true),
    }));
  }

  function exit(origins) {
    if (!origins?.length || board.hidden || reduced.matches) return;
    const destinations = [...board.querySelectorAll("[data-card-key]")];
    if (!destinations.length) return;
    const overlay = document.createElement("div");
    overlay.className = "layout-motion-overlay";
    overlay.inert = true;
    overlay.setAttribute("aria-hidden", "true");
    document.body.append(overlay);
    const action = newRun(board, overlay);
    const available = new Set(destinations);
    const hit = new Set();
    for (const {rect, name, monthly, clone} of origins) {
      const candidates = [...available];
      const destination = candidates.find(card =>
        (card.dataset.mapMotionName ?? card.querySelector(".card-name")?.textContent) === name
          && Boolean(card.closest("[data-list-cycle=monthly]")) === monthly)
        ?? candidates[0];
      if (!destination) break;
      available.delete(destination);
      hit.add(destination);
      const target = (destination.querySelector(".card-head") ?? destination).getBoundingClientRect();
      const shell = document.createElement("div");
      shell.className = "layout-motion-shell";
      Object.assign(clone.style, box(0, 0, rect.width, rect.height));
      clone.removeAttribute("id");
      shell.append(clone);
      overlay.append(shell);
      const foldedHeight = Math.min(24, rect.height, Math.max(12, target.height));
      const folded = box(rect.left, rect.top + (rect.height - foldedHeight) / 2, rect.width, foldedHeight);
      const atTarget = box(target.left, target.top + (target.height - foldedHeight) / 2, target.width, foldedHeight);
      Object.assign(shell.style, atTarget);
      play(action, shell, [frame(rect), {...folded, offset: .43}, {...atTarget, offset: .94}, {...atTarget, opacity: 0}], 370);
      play(action, clone, [
        {transform: "none"},
        {transform: `translateY(${-(rect.height - foldedHeight) / 2}px)`},
      ], 160);
    }
    for (const card of destinations) {
      const rect = card.getBoundingClientRect();
      if (rect.top > innerHeight || rect.bottom < 0) continue;
      play(action, card, [
        {clipPath: "inset(0 0 100% 0)", transform: "translateY(-5px)"},
        {clipPath: "inset(0)", transform: "none"},
      ], 235, hit.has(card) ? 330 : 365);
    }
    settle(action);
  }

  // Fixed-coordinate ghosts must never lag behind a scrolled or resized board.
  addEventListener("scroll", finish, {passive: true});
  addEventListener("resize", finish, {passive: true});
  reduced.addEventListener?.("change", finish);
  return { enter, captureExit, exit, finish };
}
