import { isSingleTap, renderDropBadges } from "./drop-badges.js";
import { bossIcon } from "./raid-images.js";

/** Compute a non-overlapping squarified tiling, preserving fractional area. */
export function squarify(items, bounds) {
  if (!(bounds.width > 0 && bounds.height > 0)) return [];
  const ordered = items.filter(item => Number.isFinite(item.amount) && item.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  if (!ordered.length) return [];
  const unit = bounds.width * bounds.height / ordered.reduce((sum, item) => sum + item.amount, 0);
  const rect = {...bounds};
  const result = [];
  const worst = (sum, low, high, side) => Math.max(side ** 2 * high / sum ** 2, sum ** 2 / (side ** 2 * low));
  let i = 0;
  while (i < ordered.length) {
    const side = Math.min(rect.width, rect.height);
    const start = i;
    const high = ordered[i++].amount * unit;
    let sum = high;
    let low = high;
    while (i < ordered.length) {
      const next = ordered[i].amount * unit;
      if (worst(sum + next, next, high, side) > worst(sum, low, high, side)) break;
      sum += next;
      low = next;
      i++;
    }
    const vertical = rect.width >= rect.height;
    const strip = i === ordered.length ? (vertical ? rect.width : rect.height) : sum / side;
    let offset = 0;
    for (let j = start; j < i; j++) {
      const length = j + 1 === i ? side - offset : ordered[j].amount * unit / strip;
      result.push({item: ordered[j], x: rect.x + (vertical ? 0 : offset),
        y: rect.y + (vertical ? offset : 0), width: vertical ? strip : length, height: vertical ? length : strip});
      offset += length;
    }
    if (vertical) { rect.x += strip; rect.width -= strip; }
    else { rect.y += strip; rect.height -= strip; }
  }
  return result;
}

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

export function createTreemap(host, {formatMeso = String, onToggleBoss, onZoomChange, onReflow} = {}) {
  host.classList.add("ledger-treemap");
  const nav = el("nav", "tm-path");
  nav.setAttribute("aria-label", "비례 영역 경로");
  const surface = el("div", "tm-maps");
  const scopes = new Map();
  const tooltip = el("div", "tm-tooltip");
  tooltip.hidden = true;
  tooltip.setAttribute("role", "tooltip");
  host.replaceChildren(nav, surface, tooltip);
  const entries = new Map();
  const paths = new Map();
  let nodes = [];
  let zoom = null;
  let frame = 0;
  let owner = null;
  let lastTouch = null;

  const getVisibleNodes = () => zoom && paths.has(zoom) ? [paths.get(zoom).at(-1)] : nodes;

  function requestLayout() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      layout();
      if (!host.hidden) onReflow?.();
    });
  }
  function setZoom(id, focus = true) {
    if (id === zoom || (id && !paths.has(id))) return;
    zoom = id;
    hide();
    layout();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      surface.animate?.([{opacity: .64}, {opacity: 1}], {duration: 215, easing: "cubic-bezier(.25,.76,.28,1)"});
    }
    if (focus) nav.querySelector("[aria-current]")?.focus({preventScroll: true});
    onZoomChange?.(getVisibleNodes());
  }
  function hide() { owner = null; tooltip.hidden = true; }
  function describe(path) {
    const node = path.at(-1);
    return [path.map(point => point.name).join(" › "), formatMeso(node.amount), node.detail,
      typeof node.cleared === "boolean" ? (node.cleared ? "격파 완료" : "미격파") : null].filter(Boolean).join("\n");
  }
  function show(x, y, entry) {
    if (owner !== entry) {
      owner = entry;
      const node = entry.path.at(-1);
      const raid = node.raid;
      tooltip.classList.toggle("tm-raid-tip", Boolean(raid));
      if (raid) {
        const party = raid.size === 1 ? "솔로" : raid.size + "인(" + (raid.squad?.name || "파티 미지정") + ")";
        tooltip.replaceChildren(
          bossIcon(raid.boss),
          el("strong", "tm-tip-name", raid.boss.name),
          el("span", raid.done ? "tm-tip-done" : "tm-tip-pending", raid.done ? "격파" : "미격파"),
          el("span", "tm-tip-party", party),
          el("strong", "tm-tip-meso", formatMeso(node.amount)),
        );
      } else tooltip.textContent = describe(entry.path);
    }
    tooltip.hidden = false;
    const margin = 8;
    tooltip.style.left = Math.max(margin, Math.min(x + 14, innerWidth - tooltip.offsetWidth - margin)) + "px";
    tooltip.style.top = Math.max(margin, Math.min(y + 14, innerHeight - tooltip.offsetHeight - margin)) + "px";
  }
  function makeEntry(id) {
    const tile = el("div", "tm-tile");
    const label = el("button", "tm-label");
    label.type = "button";
    const image = el("span", "tm-image");
    const text = el("span", "tm-text");
    const name = el("span", "tm-name");
    const amount = el("span", "tm-value");
    text.append(name, amount);
    label.append(image, text);
    tile.append(label);
    const entry = {tile, label, image, name, amount, path: []};
    label.addEventListener("click", event => {
      const node = entry.path.at(-1);
      if (entry.action) {
        // A mouse double-click dispatches two clicks before dblclick. A boss
        // tile has one action, not two toggles followed by a zoom.
        if (isSingleTap(event)) onToggleBoss(node);
      } else if (event.detail === 0) {
        setZoom(id);
      }
    });
    label.addEventListener("dblclick", () => {
      if (!entry.action) setZoom(id);
    });
    label.addEventListener("keydown", event => {
      if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
    });
    label.addEventListener("pointerup", event => {
      if (event.pointerType !== "touch" || entry.action) return;
      if (lastTouch?.id === id && event.timeStamp - lastTouch.time < 400) {
        lastTouch = null;
        setZoom(id);
      } else {
        lastTouch = {id, time: event.timeStamp};
        show(event.clientX, event.clientY, entry);
      }
    });
    label.addEventListener("pointermove", event => {
      if (event.buttons || event.target.dataset.dropInfo) return hide();
      if (event.pointerType !== "touch") show(event.clientX, event.clientY, entry);
    });
    label.addEventListener("pointerleave", event => { if (event.pointerType !== "touch" && owner === entry) hide(); });
    label.addEventListener("focus", () => {
      const box = label.getBoundingClientRect();
      show(box.left, box.bottom, entry);
    });
    label.addEventListener("blur", () => { if (owner === entry) hide(); });
    return entry;
  }
  function updateEntry(entry, node, box, expanded, header) {
    const {tile, label, image, name, amount} = entry;
    if (owner === entry && entry.path.at(-1) !== node) hide();
    entry.path = paths.get(node.id);
    tile.dataset.kind = node.kind;
    tile.dataset.periodMotionKey = node.periodMotionKey;
    tile.classList.toggle("tm-group", expanded);
    tile.classList.toggle("tm-cleared", Boolean(node.cleared));
    const color = /^#[\da-f]{3,8}$/i.test(node.color ?? "") ? node.color : "";
    tile.style.setProperty("--tm-color", color || "var(--accent)");
    for (const [key, value] of Object.entries({left: box.x, top: box.y, width: box.width, height: box.height})) {
      tile.style[key] = value + "px";
    }
    label.style.height = expanded ? header + "px" : "";
    name.textContent = node.name;
    const renderedAmount = formatMeso(node.amount);
    amount.textContent = renderedAmount;
    label.classList.toggle("tm-hide-text", box.width < 62 || box.height < 30 || (expanded && header < 14));
    // Suppress values rather than showing a misleading truncated currency amount.
    const approximateAmountWidth = Array.from(renderedAmount).reduce((pixels, digit) =>
      pixels + (digit.charCodeAt(0) > 127 ? 11.5 : digit === " " ? 3.5 : 7.1), 0);
    const valueSpace = box.width - (expanded && node.kind === "character" && (node.createImage || node.image) ? 42 : 8);
    label.classList.toggle("tm-hide-value", valueSpace < approximateAmountWidth ||
      (expanded && header < 32) || (!expanded && box.height < 54));
    image.hidden = !(node.createImage || node.image) || box.width < 37 || (expanded ? header : box.height) < 26;
    if (!image.hidden && entry.imageNode !== node) {
      const custom = node.createImage?.();
      if (custom) image.replaceChildren(custom);
      else if (node.image) {
        const img = el("img", "");
        img.alt = "";
        img.decoding = "async";
        img.src = node.image;
        image.replaceChildren(img);
      }
      entry.imageNode = node;
    }
    entry.action = Boolean(onToggleBoss && !node.children?.length && node.actionLabel);
    const detail = describe(entry.path).replaceAll("\n", ", ");
    label.setAttribute("aria-label", entry.action ? detail + ", " + node.actionLabel : detail);
    tile.classList.toggle("tm-action", entry.action);
    if (entry.action && node.actionMode !== "check") label.setAttribute("aria-haspopup", "dialog");
    else label.removeAttribute("aria-haspopup");
    if (entry.action && node.actionMode === "check") {
      label.dataset.raid = node.raidKey;
      label.dataset.focus = "check-" + node.raidKey;
      label.setAttribute("aria-pressed", String(Boolean(node.cleared)));
    } else {
      delete label.dataset.raid;
      delete label.dataset.focus;
      label.removeAttribute("aria-pressed");
    }
    label.disabled = false;
    delete label.dataset.loot;
    node.decorateDrop?.(label, node.raid);
    renderDropBadges(label, node.raid, box);
  }
  function updateNav(path) {
    const signature = JSON.stringify(path.map(node => [node.id, node.name]));
    if (nav.dataset.route === signature) return;
    nav.dataset.route = signature;
    nav.replaceChildren();
    [null, ...path].forEach((node, i) => {
      if (i) { const separator = el("span", "tm-separator", "›"); separator.setAttribute("aria-hidden", "true"); nav.append(separator); }
      const crumb = el("button", "tm-crumb", node?.name ?? "전체");
      crumb.type = "button";
      crumb.addEventListener("click", () => setZoom(node?.id ?? null));
      if (i === path.length) crumb.setAttribute("aria-current", "location");
      nav.append(crumb);
    });
    nav.append(el("span", "tm-hint", "보스 클릭: 선택 · 그룹 더블클릭: 확대"));
  }
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(requestLayout) : null;
  if (resizeObserver) resizeObserver.observe(surface);
  else addEventListener("resize", requestLayout);

  function scopeFor(cycle) {
    const key = cycle?.id ?? null;
    let scope = scopes.get(key);
    if (!scope) {
      const pane = el("section", "tm-pane");
      const title = el("h2", "tm-period");
      title.dataset.periodMotionKey = "tm-period-" + cycle?.cycle;
      const stage = el("div", "tm-stage");
      stage.setAttribute("role", "group");
      const empty = el("p", "tm-empty", "표시할 메소가 없음");
      pane.append(title, stage);
      scope = {pane, title, stage, empty};
      scopes.set(key, scope);
      resizeObserver?.observe(stage);
    }
    scope.title.hidden = !cycle;
    if (cycle) scope.title.textContent = cycle.name;
    scope.stage.setAttribute("aria-label", cycle ? cycle.name + " 메소 비례 영역" : "메소 비례 영역");
    scope.pane.classList.toggle("tm-cycle", Boolean(cycle));
    scope.pane.toggleAttribute("data-monthly-section", cycle?.cycle === "monthly" || cycle?.name === "월간");
    return scope;
  }

  function mapScopes(path) {
    const visible = getVisibleNodes();
    if (visible.length && visible.every(node => node.kind === "cycle")) {
      return [...visible].sort((a, b) => Number(a.cycle === "monthly" || a.name === "월간") -
        Number(b.cycle === "monthly" || b.name === "월간"))
        .map(cycle => ({cycle, nodes: cycle.children ?? []}));
    }
    const rootCycle = path[0]?.kind === "cycle" ? path[0] : null;
    return [{cycle: rootCycle, nodes: visible}];
  }

  function layout() {
    if (!surface.clientWidth) { hide(); return; }
    const path = paths.get(zoom) ?? [];
    updateNav(path);
    const used = new Set();
    const mounted = new Set();
    const categoryGap = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) * .55;
    let first;
    const draw = (items, bounds, parent) => {
      for (const {item, ...rect} of squarify(items, bounds)) {
        const gap = Math.min(item.children?.length ? categoryGap : 2, rect.width / 3, rect.height / 3);
        const box = {x: rect.x + gap / 2, y: rect.y + gap / 2, width: rect.width - gap, height: rect.height - gap};
        const children = item.children ?? [];
        const expanded = children.some(child => child.amount > 0) && box.width >= 11 && box.height >= 11;
        const header = !expanded ? 0 : box.width < 62 || box.height < 30 ? Math.min(9, box.height / 3) :
          Math.min(item.kind === "character" ? 38 : 33, Math.floor(box.height * .32));
        const entry = entries.get(item.id) ?? makeEntry(item.id);
        entry.tile.dataset.tmId = item.id;
        used.add(item.id);
        entries.set(item.id, entry);
        updateEntry(entry, item, box, expanded, header);
        if (entry.tile.parentElement !== parent) parent.append(entry.tile);
        first ??= entry.label;
        if (expanded) draw(children, {x: 1, y: header + 1, width: box.width - 2,
          height: box.height - header - 2}, entry.tile);
      }
    };
    const activeScopes = mapScopes(path).map(({cycle, nodes}) => {
      const scope = scopeFor(cycle);
      mounted.add(scope.pane);
      return {scope, nodes};
    });
    activeScopes.forEach(({scope}, i) => {
      const previous = surface.children[i];
      if (previous !== scope.pane) surface.insertBefore(scope.pane, previous ?? null);
    });
    for (const [key, scope] of scopes) {
      if (mounted.has(scope.pane)) continue;
      resizeObserver?.unobserve(scope.stage);
      scope.pane.remove();
      scopes.delete(key);
    }
    for (const {scope, nodes} of activeScopes) {
      const {stage, empty} = scope;
      const before = used.size;
      draw(nodes, {x: 0, y: 0, width: stage.clientWidth, height: stage.clientHeight}, stage);
      if (used.size > before) empty.remove();
      else if (!empty.parentElement) stage.append(empty);
    }
    for (const [id, entry] of entries) {
      if (used.has(id)) continue;
      if (entry.tile.contains(document.activeElement)) first?.focus({preventScroll: true});
      if (owner === entry) hide();
      entry.tile.remove();
      entries.delete(id);
    }
  }
  function index(nodes, prefix = []) {
    for (const node of nodes) {
      const path = [...prefix, node];
      paths.set(node.id, path);
      if (node.children) index(node.children, path);
    }
  }
  host.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (zoom) { event.stopPropagation(); setZoom(paths.get(zoom)?.at(-2)?.id ?? null); }
    else hide();
  });
  host.addEventListener("focusout", event => { if (!host.contains(event.relatedTarget)) hide(); });
  document.addEventListener("pointerdown", event => { if (owner && !host.contains(event.target)) hide(); });
  return {
    render(nextNodes, {sync = false, resetZoom = false} = {}) {
      nodes = nextNodes ?? [];
      paths.clear();
      index(nodes);
      if (resetZoom || (zoom && !paths.has(zoom))) { zoom = null; hide(); }
      if (sync) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        layout();
      } else {
        requestLayout();
      }
    },
    getVisibleNodes,
    resetZoom() { setZoom(null, false); }
  };
}
