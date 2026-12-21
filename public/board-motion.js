const easing = "cubic-bezier(.22, .7, .3, 1)";
const origin = { x: 0, y: 0 };

function nearViewport({ top, bottom, left, right }) {
  return (
    bottom >= -16 &&
    top <= window.innerHeight + 16 &&
    right >= 0 &&
    left <= window.innerWidth
  );
}

function rowColors(element) {
  const { backgroundColor, boxShadow, color, opacity, filter } = getComputedStyle(element);
  return { backgroundColor, boxShadow, color, opacity, filter };
}

function snapshot(board, { morphControls, separatePeriods }) {
  const selector = separatePeriods ? "[data-motion-key], [data-period-motion-key]" : "[data-motion-key]";
  const motionKey = (element) => (separatePeriods ? element?.dataset.periodMotionKey : null) ?? element?.dataset.motionKey;
  const items = new Map();
  for (const element of board.querySelectorAll(selector)) {
    if (element.closest("[inert], [hidden]")) continue;
    const rect = element.getBoundingClientRect();
    const row = morphControls && element.matches(".raid-row") && nearViewport(rect);
    const mark = row && element.querySelector(".check-mark");
    items.set(motionKey(element), {
      element,
      parent: motionKey(element.parentElement.closest(selector)),
      rect,
      colors: row && rowColors(element),
      mark: mark && rowColors(mark),
    });
  }
  const fields = new Map();
  if (morphControls) {
    for (const element of board.querySelectorAll("[data-motion-field]")) {
      if (element.closest("[inert], [hidden]")) continue;
      const rect = element.getBoundingClientRect();
      if (!nearViewport(rect)) continue;
      const row = element.closest("[data-motion-key]");
      const css = getComputedStyle(element);
      fields.set(row.dataset.motionKey + "-" + element.dataset.motionField, {
        element,
        rect,
        text: element.selectedOptions?.[0]?.textContent ?? element.textContent,
        style: {
          color: css.color,
          fontFamily: css.fontFamily,
          fontSize: css.fontSize,
          fontWeight: css.fontWeight,
          lineHeight: css.lineHeight,
          paddingLeft: css.paddingLeft,
          backgroundColor: css.backgroundColor,
        },
      });
    }
  }
  return {
    items,
    fields,
    morphControls,
    separatePeriods,
    height: board.getBoundingClientRect().height,
  };
}

function place(tile, rect) {
  tile.style.left = rect.left + "px";
  tile.style.top = rect.top + "px";
  tile.style.width = rect.width + "px";
  tile.style.height = rect.height + "px";
}

function exitGhost(element, justCleared, moving) {
  const ghost = element.cloneNode(true);
  const identities = "[id], [data-focus], [data-motion-key], [data-period-motion-key], [data-raid]";
  if (ghost.matches(".tm-tile")) {
    Object.assign(ghost.style, { left: "0", top: "0", width: "100%", height: "100%" });
  }
  for (const node of [ghost, ...ghost.querySelectorAll(identities)]) {
    const key = node.dataset.periodMotionKey ?? node.dataset.motionKey;
    if (node !== ghost && moving?.has(key)) node.style.visibility = "hidden";
    node.removeAttribute("id");
    node.removeAttribute("data-focus");
    node.removeAttribute("data-motion-key");
    node.removeAttribute("data-period-motion-key");
    node.removeAttribute("data-raid");
  }
  if (justCleared) {
    const rows = ghost.matches(".check-row")
      ? [ghost]
      : ghost.querySelectorAll(".check-row");
    for (const row of rows) {
      row.classList.add("cleared", "clear-exit");
      row.querySelector(".check-mark").textContent = "✓";
    }
    const tiles = [...ghost.querySelectorAll(".tile-cell")];
    if (ghost.matches(".tile-cell")) tiles.unshift(ghost);
    for (const tile of tiles) {
      const check = tile.querySelector(":scope > .tile-label > .tile-check:not([hidden])");
      if (!check) continue;
      tile.classList.add("tile-cleared");
      check.textContent = "✓";
      check.parentElement.setAttribute("aria-pressed", "true");
    }
  }
  return ghost;
}

export function setupBoardMotion(board) {
  let overlay;
  let heightMotion;

  function capture(animate, options = {}) {
    const previous = animate ? snapshot(board, options) : undefined;
    overlay?.remove();
    overlay = undefined;
    heightMotion?.cancel();
    return previous;
  }

  function play(previous, justCleared) {
    if (!previous) return;
    const { separatePeriods, morphControls } = previous;
    const next = snapshot(board, previous);
    const duration = separatePeriods ? 390 : morphControls ? 285 : 225;
    const timing = { duration, easing };
    const shifts = new Map();

    for (const [key, { element, parent, rect }] of next.items) {
      const before = previous.items.get(key);
      const past = before?.rect;
      const after = next.items.get(key);
      if (before?.colors && after.colors) {
        element.animate([before.colors, after.colors], timing);
        if (before.mark && after.mark)
          element.querySelector(".check-mark").animate([before.mark, after.mark], timing);
      }
      const inherited = shifts.get(parent) ?? origin;
      shifts.set(key, inherited);
      if (!nearViewport(rect) && !(past && nearViewport(past))) continue;
      if (!past && parent && !previous.items.has(parent)) continue;

      // The parent is already moving, so animate only the child's relative offset.
      const x = past ? past.left - rect.left - inherited.x : 0;
      const y = past ? past.top - rect.top - inherited.y : -5;
      const resize = separatePeriods && past && element.matches(".tm-tile") &&
        (Math.abs(past.width - rect.width) > 1 || Math.abs(past.height - rect.height) > 1);
      if (past && !resize && Math.abs(x) < 0.75 && Math.abs(y) < 0.75) continue;
      shifts.set(key, { x: inherited.x + x, y: inherited.y + y });
      const start = { transform: `translate(${x}px, ${y}px)` };
      const end = { transform: "none" };
      if (!past) start.opacity = 0;
      if (resize) {
        Object.assign(start, { width: past.width + "px", height: past.height + "px" });
        Object.assign(end, { width: rect.width + "px", height: rect.height + "px" });
      }
      element.animate([start, end], timing);
    }

    if (Math.abs(next.height - previous.height) > 1) {
      heightMotion = board.animate(
        [{ height: previous.height + "px" }, { height: next.height + "px" }],
        timing,
      );
    }

    const layer = document.createElement("div");
    layer.className = "board-exits";
    if (separatePeriods) layer.style.setProperty("--accent", getComputedStyle(board).getPropertyValue("--accent"));
    layer.inert = true;
    layer.setAttribute("aria-hidden", "true");
    const exitDuration = separatePeriods ? 275 : justCleared ? 255 : 190;
    for (const [key, { element, parent, rect }] of previous.items) {
      if (next.items.has(key) || !nearViewport(rect)) continue;
      if (parent && !next.items.has(parent)) continue;
      const tile = document.createElement("div");
      tile.className = "board-exit";
      place(tile, rect);
      tile.append(exitGhost(element, justCleared, separatePeriods ? next.items : null));
      layer.append(tile);
      tile.animate(
        [
          { opacity: 1, transform: "none" },
          { opacity: 0, transform: "translateY(4px)" },
        ],
        {
          duration: exitDuration,
          easing: justCleared ? "cubic-bezier(.55, 0, .8, .65)" : "ease-out",
          fill: "forwards",
        },
      );
    }
    for (const [key, current] of next.fields) {
      const past = previous.fields.get(key);
      if (!past) continue;
      const tile = document.createElement("span");
      tile.className = "board-field-flight";
      tile.textContent = past.text;
      Object.assign(tile.style, past.style);
      place(tile, past.rect);
      layer.append(tile);
      const x = current.rect.left - past.rect.left;
      const y = current.rect.top - past.rect.top;
      tile.animate(
        [
          { transform: "none", opacity: 1 },
          { opacity: 1, offset: 0.4 },
          {
            transform: `translate(${x}px, ${y}px)`,
            opacity: 0,
            width: current.rect.width + "px",
            height: current.rect.height + "px",
            paddingLeft: current.style.paddingLeft,
          },
        ],
        { ...timing, fill: "forwards" },
      );
      current.element.animate(
        [{ opacity: 0 }, { opacity: 0, offset: 0.42 }, { opacity: 1 }],
        timing,
      );
    }
    if (!layer.childElementCount) return;
    document.body.append(layer);
    overlay = layer;
    layer.animate([{ opacity: 1 }, { opacity: 1 }], {
      duration: Math.max(duration, exitDuration),
    }).onfinish = () => {
      layer.remove();
      if (overlay === layer) overlay = undefined;
    };
  }
  return { capture, play };
}
