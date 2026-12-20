import { isSingleTap, renderDropBadges } from "./drop-badges.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const limitShift = (length) => Math.max(-180, Math.min(180, length));

export function createTileBoard(host, { formatMeso, onToggleBoss, beforeZoom, onZoomChange }) {
  const nav = el("nav", "tile-path");
  nav.setAttribute("aria-label", "칸 보기 경로");
  const surface = el("div", "tile-maps");
  const tooltip = el("div", "tile-tooltip");
  tooltip.hidden = true;
  tooltip.setAttribute("role", "tooltip");
  host.replaceChildren(nav, surface, tooltip);

  const entries = new Map();
  const paths = new Map();
  const scopes = new Map();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const reflowAnimations = new Set();
  let measuredWidth = 0;
  let positions = new Map();
  let nodes = [];
  let zoom;
  let owner;
  let lastTouch;

  const zoomPath = () => paths.get(zoom) ?? [];
  const getVisibleNodes = () => zoom ? [zoomPath().at(-1)] : nodes;

  function hideTooltip() {
    owner = undefined;
    tooltip.hidden = true;
  }

  function describe(path) {
    const node = path.at(-1);
    return [
      path.map((point) => point.name).join(" › "),
      formatMeso(node.amount),
      node.detail,
      typeof node.cleared === "boolean" ? (node.cleared ? "격파 완료" : "미격파") : null,
    ].filter(Boolean).join("\n");
  }

  function showTooltip(x, y, entry) {
    if (host.closest(".drag-selecting")) return;
    owner = entry;
    tooltip.textContent = describe(entry.path);
    tooltip.hidden = false;
    const margin = 8;
    const left = Math.min(x + 14, innerWidth - tooltip.offsetWidth - margin);
    const top = Math.min(y + 14, innerHeight - tooltip.offsetHeight - margin);
    tooltip.style.left = Math.max(margin, left) + "px";
    tooltip.style.top = Math.max(margin, top) + "px";
  }

  function setZoom(id, focus = true) {
    if (id === zoom || (id && !paths.has(id))) return;
    const before = beforeZoom();
    zoom = id;
    hideTooltip();
    drawBoard();
    if (focus) nav.querySelector("[aria-current]")?.focus({ preventScroll: true });
    onZoomChange(getVisibleNodes(), before);
  }

  function makeEntry(id) {
    const tile = el("div", "tile-node");
    tile.dataset.motionKey = "tile-" + id;
    tile.dataset.tileId = id;
    const contextButton = el("button", "tile-context");
    contextButton.type = "button";
    const label = el("button", "tile-label");
    label.type = "button";
    const image = el("span", "tile-image");
    const text = el("span", "tile-text");
    const title = el("span", "tile-title");
    const name = el("span", "tile-name");
    const badge = el("span", "difficulty tile-badge");
    const amount = el("span", "tile-value");
    const check = el("span", "tile-check");
    check.setAttribute("aria-hidden", "true");
    title.append(name, badge);
    text.append(title, amount);
    label.append(image, text, check);
    const children = el("div", "tile-children");
    tile.append(contextButton, label, children);
    const entry = { tile, label, image, name, badge, amount, check, children, contextButton, text };
    contextButton.onclick = () => setZoom(entry.context.id);

    label.addEventListener("click", (event) => {
      if (entry.node.raid) {
        if (isSingleTap(event)) onToggleBoss(entry.node);
      } else if (event.detail === 0) {
        setZoom(id);
      }
    });
    label.addEventListener("dblclick", () => {
      if (!entry.node.raid) setZoom(id);
    });
    label.addEventListener("keydown", (event) => {
      if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
    });
    label.addEventListener("pointerup", (event) => {
      if (event.pointerType !== "touch" || entry.node.raid) return;
      if (lastTouch?.id === id && event.timeStamp - lastTouch.time < 400) {
        lastTouch = undefined;
        setZoom(id);
      } else {
        lastTouch = { id, time: event.timeStamp };
        showTooltip(event.clientX, event.clientY, entry);
      }
    });
    label.addEventListener("pointermove", (event) => {
      if (event.target.dataset.dropInfo) return hideTooltip();
      if (event.pointerType !== "touch" && !event.buttons)
        showTooltip(event.clientX, event.clientY, entry);
    });
    label.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch" && owner === entry) hideTooltip();
    });
    label.addEventListener("focus", () => {
      if (!label.matches(":focus-visible")) return;
      const rect = label.getBoundingClientRect();
      showTooltip(rect.left, rect.bottom, entry);
    });
    label.addEventListener("blur", () => {
      if (owner === entry) hideTooltip();
    });
    return entry;
  }

  function updateEntry(entry, node, context, packsParties) {
    const { tile, label, image, name, badge, amount, check, children, contextButton } = entry;
    const group = Boolean(node.children?.length);
    const checkable = Boolean(node.raid && node.actionMode === "check");
    entry.node = node;
    entry.context = context;
    entry.path = paths.get(node.id);
    tile.dataset.periodMotionKey = node.periodMotionKey;
    tile.classList.toggle("tile-group", group);
    tile.classList.toggle("tile-cell", !group);
    tile.classList.toggle("tile-contextual", Boolean(context));
    tile.classList.toggle("tile-cleared", Boolean(node.cleared));
    tile.toggleAttribute("data-solo", Boolean(node.solo));
    const color = /^#[\da-f]{3,8}$/i.test(node.color ?? "") ? node.color : "";
    tile.style.setProperty("--tile-color", color || "var(--accent)");
    name.textContent = node.name;
    badge.hidden = !node.badge;
    if (node.badge) {
      badge.textContent = node.badge;
      badge.dataset.level = node.badge;
    }
    amount.textContent = formatMeso(node.amount);
    contextButton.hidden = !context;
    if (context) {
      contextButton.textContent = context.name;
      contextButton.title = context.name + " · " + formatMeso(context.amount);
      contextButton.setAttribute("aria-label", context.name + " 보스 모아 보기");
    }
    const artwork = node.createImage?.();
    image.hidden = !artwork;
    if (artwork) image.replaceChildren(artwork);
    else image.replaceChildren();

    children.hidden = !group;
    children.classList.toggle("tile-leaves", packsParties || Boolean(node.children?.[0]?.raid));
    const detail = describe(entry.path).replaceAll("\n", ", ");
    label.setAttribute("aria-label", detail + ", " + (node.actionLabel ?? "그룹 확대"));
    renderDropBadges(entry.text, node.raid);
    if (checkable) {
      label.dataset.raid = node.raidKey;
      label.dataset.focus = "check-" + node.raidKey;
      label.setAttribute("aria-pressed", String(node.cleared));
    } else {
      delete label.dataset.raid;
      delete label.dataset.focus;
      label.removeAttribute("aria-pressed");
    }
    if (node.raid && !checkable) label.setAttribute("aria-haspopup", "dialog");
    else label.removeAttribute("aria-haspopup");
    check.hidden = !node.raid;
    check.textContent = checkable ? (node.cleared ? "✓" : "□") : "✎";
    label.disabled = false;
    delete label.dataset.loot;
    if (node.decorateDrop) {
      node.decorateDrop(label, node.raid);
      check.textContent = label.dataset.loot || "+";
      check.hidden = !node.cleared;
    }
  }

  function updateNav(path) {
    const signature = JSON.stringify(path.map((node) => [node.id, node.name]));
    if (nav.dataset.route === signature) return;
    nav.dataset.route = signature;
    nav.replaceChildren();
    [null, ...path].forEach((node, index) => {
      if (index) {
        const separator = el("span", "tile-separator", "›");
        separator.setAttribute("aria-hidden", "true");
        nav.append(separator);
      }
      const crumb = el("button", "tile-crumb", node?.name ?? "전체");
      crumb.type = "button";
      crumb.onclick = () => setZoom(node?.id);
      if (index === path.length) crumb.setAttribute("aria-current", "location");
      nav.append(crumb);
    });
    nav.append(el("span", "tile-hint", "그룹 더블클릭: 확대"));
  }

  function getScope(cycle) {
    const key = cycle?.id;
    let scope = scopes.get(key);
    if (!scope) {
      const pane = el("section", "tile-pane");
      const title = el("h2", "tile-period");
      title.dataset.periodMotionKey = "tile-period-" + cycle?.cycle;
      const stage = el("div", "tile-stage");
      stage.setAttribute("role", "group");
      pane.append(title, stage);
      scope = { pane, title, stage };
      scopes.set(key, scope);
    }
    scope.title.hidden = !cycle;
    scope.title.textContent = cycle?.name ?? "";
    scope.stage.setAttribute("aria-label", cycle ? cycle.name + " 보스 칸" : "보스 칸");
    scope.stage.toggleAttribute("data-zoomed", Boolean(zoom));
    scope.pane.toggleAttribute("data-monthly-section", cycle?.cycle === "monthly");
    return scope;
  }

  function drawBoard() {
    const path = zoomPath();
    updateNav(path);
    const visible = getVisibleNodes();
    const periods = visible[0]?.kind === "cycle"
      ? visible.map((cycle) => ({ cycle, items: cycle.children ?? [] }))
      : [{ cycle: path[0]?.kind === "cycle" ? path[0] : undefined, items: visible }];
    const used = new Set();
    const mounted = new Set();
    let first;

    function draw(items, parent, context, cursor = parent.firstElementChild) {
      for (const node of items) {
        const entry = entries.get(node.id) ?? makeEntry(node.id);
        used.add(node.id);
        entries.set(node.id, entry);
        const children = node.children;
        const packsParties = node.kind === "character" && children?.[0]?.kind === "party";
        updateEntry(entry, node, context, packsParties);
        if (entry.tile !== cursor) parent.insertBefore(entry.tile, cursor);
        cursor = entry.tile.nextElementSibling;
        first ??= entry.label;
        if (packsParties) {
          let nextChild = entry.children.firstElementChild;
          for (const party of children)
            nextChild = draw(party.children, entry.children, party, nextChild);
        } else if (children) {
          draw(children, entry.children);
        }
      }
      return cursor;
    }

    periods.forEach(({ cycle, items }, index) => {
      const scope = getScope(cycle);
      mounted.add(scope.pane);
      const previous = surface.children[index];
      if (previous !== scope.pane) surface.insertBefore(scope.pane, previous ?? null);
      draw(items, scope.stage);
    });
    for (const [id, entry] of entries) {
      if (used.has(id)) continue;
      if (entry.tile.contains(document.activeElement)) first?.focus({ preventScroll: true });
      if (owner === entry) hideTooltip();
      if (entry.tile.isConnected) entry.tile.remove();
      entries.delete(id);
    }
    for (const [key, { pane }] of scopes) {
      if (mounted.has(pane)) continue;
      pane.remove();
      scopes.delete(key);
    }
    rememberPositions();
  }

  function rememberPositions() {
    measuredWidth = host.clientWidth;
    positions = new Map([...entries.values()].map(({ tile }) => [
      tile, { left: tile.offsetLeft, top: tile.offsetTop },
    ]));
  }

  function stopReflow() {
    for (const animation of reflowAnimations) animation.cancel();
    reflowAnimations.clear();
  }

  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => {
      if (!host.clientWidth || host.clientWidth === measuredWidth) return;
      const previous = positions;
      stopReflow();
      rememberPositions();
      if (reduced.matches) return;
      for (const [tile, position] of positions) {
        const from = previous.get(tile);
        if (!from) continue;
        const x = from.left - position.left;
        const y = from.top - position.top;
        if (Math.abs(x) + Math.abs(y) < 18) continue;
        const rect = tile.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > innerHeight) continue;
        const animation = tile.animate(
          [{ translate: limitShift(x) + "px " + limitShift(y) + "px" }, { translate: "0px 0px" }],
          { duration: 250, easing: "cubic-bezier(.22, .7, .3, 1)" },
        );
        reflowAnimations.add(animation);
        animation.onfinish = () => reflowAnimations.delete(animation);
      }
    });
    observer.observe(host);
    reduced.addEventListener("change", stopReflow);
  }

  function index(items, prefix = []) {
    for (const node of items) {
      const path = [...prefix, node];
      paths.set(node.id, path);
      if (node.children) index(node.children, path);
    }
  }

  host.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (zoom) {
      event.preventDefault();
      setZoom(zoomPath().at(-2)?.id);
    } else hideTooltip();
  });
  host.addEventListener("focusout", (event) => {
    if (!host.contains(event.relatedTarget)) hideTooltip();
  });
  document.addEventListener("pointerdown", () => {
    if (owner) hideTooltip();
  });
  return {
    render(nextNodes, { resetZoom = false } = {}) {
      nodes = nextNodes;
      paths.clear();
      index(nodes);
      if (resetZoom || !paths.has(zoom)) zoom = undefined;
      hideTooltip();
      drawBoard();
    },
    getVisibleNodes,
    resetZoom() { zoom = undefined; },
  };
}
