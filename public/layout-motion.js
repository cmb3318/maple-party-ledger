import { squarify } from "./treemap.js";

const flow = "cubic-bezier(.25,.76,.28,1)";
const px = value => value + "px";
const box = (x, y, width, height) => ({left: px(x), top: px(y), width: px(width), height: px(height)});
const frame = rect => box(rect.left, rect.top, rect.width, rect.height);
const tileRoots = host => [...host.querySelectorAll(".tm-stage > .tm-tile")];
const roots = {
  list: "[data-card-key]",
  tiles: ".tile-stage > .tile-node",
  treemap: ".tm-stage > .tm-tile",
};
const headers = { list: ".card-head", tiles: ".tile-label", treemap: ".tm-label" };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function groupKey(view, element) {
  const monthly = Boolean(element.closest('[data-monthly-section], [data-list-cycle="monthly"]'));
  let group = element.dataset.cardKey?.replace(/-cycle-monthly$/, "");
  if (view !== "list") {
    const [kind, key] = JSON.parse(element.dataset.tileId ?? element.dataset.tmId).at(-1);
    if (kind === "party") {
      const [type, id] = key;
      group = type === "solo" ? "solo" : "squad-" + (id ?? "파티 미지정");
    } else group = kind + "-" + key;
  }
  return JSON.stringify([group, monthly]);
}

function ghostOf(element) {
  const clone = element.cloneNode(true);
  for (const item of [clone, ...clone.querySelectorAll("[id], [data-raid]")]) {
    item.removeAttribute("id");
    item.removeAttribute("data-raid");
  }
  return clone;
}

export function setupLayoutMotion(board, map, tiles, reduced) {
  const hosts = { list: board, tiles, treemap: map };
  const viewport = board.parentElement;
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
    const mapRoots = tileRoots(map);
    if (!mapRoots.length) return;
    const action = newRun(map);
    const stages = new Map();
    for (const tile of mapRoots) {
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
          {...start, clipPath: "inset(5% round 6px)"},
          {...end, clipPath: "inset(0%)"},
        ], 605);
      }
      const leaves = [...stage.querySelectorAll(".tm-tile:not(.tm-group)")]
        .filter(tile => tile.parentElement !== stage);
      leaves.forEach((tile, i) => {
        play(action, tile, [
          {opacity: 0, transform: "scale(.79)", clipPath: "inset(27%)"},
          {opacity: tile.classList.contains("tm-cleared") ? .62 : 1, transform: "none", clipPath: "inset(0%)"},
        ], 315, 100 + Math.min(i / Math.max(leaves.length - 1, 1), 1) * 140);
      });
      for (const tile of stage.querySelectorAll(".tm-tile.tm-group")) {
        if (tile.parentElement === stage) continue;
        play(action, tile, [{opacity: 0}, {opacity: 1}], 210, 90);
      }
    }
    settle(action);
  }

  function visibleGroups(view) {
    const groups = [];
    for (const element of hosts[view].querySelectorAll(roots[view])) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight) continue;
      const head = element.querySelector(":scope > " + headers[view]);
      groups.push({ element, rect, head: head?.getBoundingClientRect() ?? rect, key: groupKey(view, element) });
    }
    return groups;
  }

  function captureSwitch(from, to) {
    if (reduced.matches || !viewport.animate || (from === "list" && to === "treemap")) return;
    return {
      height: viewport.getBoundingClientRect().height,
      accent: getComputedStyle(hosts[from]).getPropertyValue("--accent"),
      groups: visibleGroups(from).map(item => ({ ...item, clone: ghostOf(item.element) })),
    };
  }

  function morphGroups(view, before, resizeCards) {
    if (!before || hosts[view].hidden) return;
    const next = visibleGroups(view);
    if (!before.groups.length && !next.length) return;
    const layer = document.createElement("div");
    layer.className = "layout-motion-overlay";
    layer.inert = true;
    layer.setAttribute("aria-hidden", "true");
    layer.style.setProperty("--accent", before.accent);
    document.body.append(layer);
    const action = newRun(hosts[view], layer);
    const destinations = new Map(next.map(item => [item.key, item]));
    const sources = new Map(before.groups.map(item => [item.key, item]));

    for (const { key, rect, head, clone } of before.groups) {
      const target = destinations.get(key);
      const shell = document.createElement("div");
      shell.className = "layout-motion-copy";
      Object.assign(shell.style, frame(rect));
      Object.assign(clone.style, box(0, 0, rect.width, rect.height));
      shell.append(clone);
      layer.append(shell);
      const x = target ? target.head.left - head.left : 0;
      const y = target ? target.head.top - head.top : -10;
      const width = target ? clamp(target.rect.width / rect.width, .76, 1.28) : .98;
      const start = { opacity: 1, transform: "none" };
      const end = { opacity: 0, transform: `translate(${x}px, ${y}px) scale(${width}, .97)` };
      if (resizeCards && target) {
        start.height = px(rect.height);
        end.height = px(target.rect.height);
      }
      play(action, shell, [start, { opacity: .48, offset: .45 }, end], 410);
    }
    next.forEach(({ key, element, rect, head }, index) => {
      const from = sources.get(key);
      const x = from ? from.head.left - head.left : 0;
      const y = from ? from.head.top - head.top : 12;
      const width = from ? clamp(from.rect.width / rect.width, .76, 1.28) : .98;
      const start = { opacity: .2, transform: `translate(${x}px, ${y}px) scale(${width}, .97)`, transformOrigin: "top left" };
      const end = { opacity: 1, transform: "none", transformOrigin: "top left" };
      if (resizeCards && from && from.rect.height < rect.height) {
        start.clipPath = `inset(0 0 ${px(rect.height - from.rect.height)} 0)`;
        end.clipPath = "inset(0)";
      }
      play(action, element, [start, { opacity: 1, offset: .8 }, end], 455, Math.min(index, 4) * 12);
    });
    const height = viewport.getBoundingClientRect().height;
    if (Math.abs(height - before.height) > 2) {
      play(action, viewport, [{ height: px(before.height) }, { height: px(height) }], 455);
    }
    settle(action);
  }

  function switchView(from, to, before) {
    if (reduced.matches) return;
    if (from === "list" && to === "treemap") enter();
    else morphGroups(to, before, from === "treemap" && to === "list");
  }

  // Fixed-coordinate ghosts must never lag behind a scrolled or resized board.
  addEventListener("scroll", finish, {passive: true});
  addEventListener("resize", finish, {passive: true});
  reduced.addEventListener?.("change", finish);
  return { captureSwitch, switchView, finish };
}
