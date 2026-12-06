const el = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

export function createTileBoard(host, { formatMeso, onToggleBoss, onZoomChange }) {
  const nav = el("nav", "tm-path");
  nav.setAttribute("aria-label", "칸 보기 경로");
  const surface = el("div", "tm-maps");
  const tooltip = el("div", "tm-tooltip");
  tooltip.hidden = true;
  tooltip.setAttribute("role", "tooltip");
  host.replaceChildren(nav, surface, tooltip);

  const entries = new Map();
  const paths = new Map();
  const scopes = new Map();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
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
    zoom = id;
    hideTooltip();
    drawBoard();
    if (!reduced.matches) surface.animate([{ opacity: 0.6 }, { opacity: 1 }], 170);
    if (focus) nav.querySelector("[aria-current]")?.focus({ preventScroll: true });
    onZoomChange(getVisibleNodes());
  }

  function makeEntry(id) {
    const tile = el("div", "tm-tile");
    tile.dataset.motionKey = "tile-" + id;
    const label = el("button", "tm-label");
    label.type = "button";
    const image = el("span", "tm-image");
    const text = el("span", "tm-text");
    const title = el("span", "tm-title");
    const name = el("span", "tm-name");
    const badge = el("span", "difficulty tm-badge");
    const amount = el("span", "tm-value");
    const check = el("span", "tm-check");
    check.setAttribute("aria-hidden", "true");
    title.append(name, badge);
    text.append(title, amount);
    label.append(image, text, check);
    const children = el("div", "tm-children");
    tile.append(label, children);
    const entry = { tile, label, image, name, badge, amount, check, children };

    label.addEventListener("click", (event) => {
      if (entry.node.raid) {
        if (event.detail <= 1) onToggleBoss(entry.node);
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

  function updateEntry(entry, node) {
    const { tile, label, image, name, badge, amount, check, children } = entry;
    const group = Boolean(node.children?.length);
    const checkable = Boolean(node.raid && node.actionMode !== "edit");
    entry.node = node;
    entry.path = paths.get(node.id);
    tile.dataset.kind = node.kind;
    tile.classList.toggle("tm-group", group);
    tile.classList.toggle("tm-cleared", Boolean(node.cleared));
    tile.toggleAttribute("data-solo", Boolean(node.solo));
    const color = /^#[\da-f]{3,8}$/i.test(node.color ?? "") ? node.color : "";
    tile.style.setProperty("--tm-color", color || "var(--accent)");
    name.textContent = node.name;
    badge.hidden = !node.badge;
    if (node.badge) {
      badge.textContent = node.badge;
      badge.dataset.level = node.badge;
    }
    amount.textContent = formatMeso(node.amount);
    const artwork = node.createImage?.();
    image.hidden = !artwork;
    if (artwork) image.replaceChildren(artwork);
    else image.replaceChildren();

    children.hidden = !group;
    children.classList.toggle("tm-leaves", Boolean(node.children?.[0]?.raid));
    const detail = describe(entry.path).replaceAll("\n", ", ");
    label.setAttribute("aria-label", detail + ", " + (node.actionLabel ?? "그룹 확대"));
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
  }

  function updateNav(path) {
    const signature = JSON.stringify(path.map((node) => [node.id, node.name]));
    if (nav.dataset.route === signature) return;
    nav.dataset.route = signature;
    nav.replaceChildren();
    [null, ...path].forEach((node, index) => {
      if (index) {
        const separator = el("span", "tm-separator", "›");
        separator.setAttribute("aria-hidden", "true");
        nav.append(separator);
      }
      const crumb = el("button", "tm-crumb", node?.name ?? "전체");
      crumb.type = "button";
      crumb.onclick = () => setZoom(node?.id);
      if (index === path.length) crumb.setAttribute("aria-current", "location");
      nav.append(crumb);
    });
    nav.append(el("span", "tm-hint", "그룹 더블클릭: 확대"));
  }

  function getScope(cycle) {
    const key = cycle?.id;
    let scope = scopes.get(key);
    if (!scope) {
      const pane = el("section", "tm-pane");
      const title = el("h2", "tm-period");
      const stage = el("div", "tm-stage");
      stage.setAttribute("role", "group");
      pane.append(title, stage);
      scope = { pane, title, stage };
      scopes.set(key, scope);
    }
    scope.title.hidden = !cycle;
    scope.title.textContent = cycle?.name ?? "";
    scope.stage.setAttribute("aria-label", cycle ? cycle.name + " 보스 칸" : "보스 칸");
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

    function draw(items, parent) {
      let cursor = parent.firstElementChild;
      for (const node of items) {
        const entry = entries.get(node.id) ?? makeEntry(node.id);
        used.add(node.id);
        entries.set(node.id, entry);
        updateEntry(entry, node);
        if (entry.tile !== cursor) parent.insertBefore(entry.tile, cursor);
        cursor = entry.tile.nextElementSibling;
        first ??= entry.label;
        if (node.children) draw(node.children, entry.children);
      }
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
    render(nextNodes) {
      nodes = nextNodes;
      paths.clear();
      index(nodes);
      if (!paths.has(zoom)) zoom = undefined;
      hideTooltip();
      drawBoard();
    },
    getVisibleNodes,
    resetZoom() { zoom = undefined; },
  };
}
