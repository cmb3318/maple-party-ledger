export function summarizeRaidSelection(raids) {
  const summary = {
    pending: 0,
    cleared: 0,
    weekly: { gain: 0, loss: 0 },
    monthly: { gain: 0, loss: 0 },
  };
  for (const { boss, done, value } of raids) {
    summary[done ? "cleared" : "pending"] += 1;
    summary[boss.cycle][done ? "loss" : "gain"] += value;
  }
  return summary;
}

const selectableRow = "button[data-raid]";
const unavailableRow = "[hidden], [inert]";

export function setupRaidSelection(board, dock, open, { apply, preview, sound }) {
  const desktop = matchMedia(
    "(min-width: 651px) and (any-pointer: fine) and (any-hover: hover)",
  );
  const actions = [...dock.querySelectorAll("[data-selection-action]")];
  const cancel = dock.querySelector("[data-cancel-selection]");
  const bounds = dock.querySelector("[data-selected-count]");
  let gesture;
  let available = new Map();
  let rows = [];
  let selected = new Set();
  let selecting = false;
  let committing = false;
  let suppressClick = false;

  function paint() {
    for (const row of rows) {
      const marked = selected.has(row.dataset.raid);
      row.classList.toggle("drag-selected", marked);
      if (marked) row.setAttribute("aria-description", "일괄 처리 대상으로 선택됨");
      else row.removeAttribute("aria-description");
    }
  }
  function syncDock() {
    const summary = summarizeRaidSelection(committing ? [] : [...selected].map((key) => available.get(key)));
    const visible = new Set(
      rows.filter((row) => !row.closest(unavailableRow)).map((row) => row.dataset.raid),
    );
    const hidden = [...selected].filter((key) => !visible.has(key)).length;
    bounds.textContent = selected.size + "개 선택" +
      (hidden ? " · 숨겨진 보스 " + hidden + "개" : "");
    const counts = { complete: summary.pending, reopen: summary.cleared, invert: selected.size };
    for (const action of actions) {
      const count = counts[action.dataset.selectionAction];
      action.disabled = committing || !count;
      action.title = count ? "보스 " + count + "개 " + action.textContent : "";
    }
    cancel.disabled = committing;
    open.disabled = committing || !visible.size && !selecting;
    open.setAttribute("aria-pressed", String(selecting));
    dock.hidden = !selecting;
    preview(summary);
  }
  function refresh(raids = available) {
    available = raids;
    rows = [...board.querySelectorAll(selectableRow)];
    selected = new Set([...selected].filter((key) => available.has(key)));
    paint();
    syncDock();
  }
  function release() {
    const active = gesture;
    if (!active) return;
    gesture = undefined;
    cancelAnimationFrame(active.frame);
    if (board.hasPointerCapture(active.id))
      board.releasePointerCapture(active.id);
    board.classList.remove("drag-selecting");
  }
  function reset() {
    release();
    selecting = false;
    selected.clear();
    paint();
    syncDock();
  }
  function interrupt() {
    if (!gesture) return;
    selected = gesture.base;
    selecting = gesture.wasSelecting;
    release();
    paint();
    syncDock();
  }
  function cancelSelection() {
    const first = rows.find((row) =>
      selected.has(row.dataset.raid) && !row.closest(unavailableRow),
    );
    const focusDock = dock.contains(document.activeElement);
    reset();
    sound("cancel");
    (first ?? (focusDock ? open : null))?.focus({ preventScroll: true });
  }
  function updateRange() {
    const { startX, startY, x, y, rows, base, deselect } = gesture;
    const { scrollX, scrollY } = window;
    const endX = x + scrollX;
    const endY = y + scrollY;
    if (gesture.endX === endX && gesture.endY === endY) return;
    gesture.endX = endX;
    gesture.endY = endY;
    const left = Math.min(startX, endX);
    const right = Math.max(startX, endX);
    const top = Math.min(startY, endY);
    const bottom = Math.max(startY, endY);
    const next = new Set(base);
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (
        rect.width && rect.height &&
        rect.right + scrollX >= left && rect.left + scrollX <= right &&
        rect.bottom + scrollY >= top && rect.top + scrollY <= bottom
      ) {
        if (deselect) next.delete(row.dataset.raid);
        else next.add(row.dataset.raid);
      }
    }
    if (next.size === selected.size && [...next].every((key) => selected.has(key))) return;
    selected = next;
    if (!gesture.sounded) {
      sound(deselect ? "deselect" : "select");
      gesture.sounded = true;
    }
    paint();
    syncDock();
  }
  function track() {
    if (!gesture?.dragging) return;
    const edge = 52;
    const y = gesture.y;
    const overflow =
      Math.max(0, y - (window.innerHeight - edge)) - Math.max(0, edge - y);
    if (overflow)
      window.scrollBy({
        top: Math.max(-22, Math.min(22, overflow * 0.35)),
        behavior: "instant",
      });
    updateRange();
    gesture.frame = requestAnimationFrame(track);
  }

  board.addEventListener("pointerdown", (event) => {
    suppressClick = false;
    if (committing || !desktop.matches || event.pointerType !== "mouse" || event.button !== 0)
      return;
    const row = event.target.closest(selectableRow);
    if (!row || row.closest(unavailableRow + ", .fold-motion") || !available.has(row.dataset.raid)) return;
    interrupt();
    gesture = {
      base: new Set(selected),
      deselect: selected.has(row.dataset.raid),
      wasSelecting: selecting,
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX + window.scrollX,
      startY: event.clientY + window.scrollY,
      rows: rows.filter(
        (item) => !item.closest(unavailableRow + ", .fold-motion") && available.has(item.dataset.raid),
      ),
    };
  });
  board.addEventListener("dragstart", (event) => {
    if (gesture) event.preventDefault();
  });
  board.addEventListener(
    "click",
    (event) => {
      if (suppressClick && event.detail) {
        suppressClick = false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const row = event.target.closest(selectableRow);
      if (!selecting || !row || row.closest(unavailableRow) || !available.has(row.dataset.raid)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!committing) {
        const key = row.dataset.raid;
        const removed = selected.delete(key);
        if (!removed) selected.add(key);
        sound(removed ? "deselect" : "select");
        paint();
        syncDock();
      }
    },
    true,
  );
  window.addEventListener("pointermove", (event) => {
    if (gesture?.id !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      interrupt();
      return;
    }
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    if (gesture.dragging) return;
    if (
      Math.hypot(
        gesture.x + window.scrollX - gesture.startX,
        gesture.y + window.scrollY - gesture.startY,
      ) < 7
    )
      return;
    gesture.dragging = true;
    selecting = true;
    suppressClick = true;
    board.setPointerCapture(event.pointerId);
    board.classList.add("drag-selecting");
    track();
  });
  window.addEventListener("pointerup", (event) => {
    if (gesture?.id !== event.pointerId) return;
    if (gesture.dragging) {
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      updateRange();
      if (!selected.size) selecting = gesture.wasSelecting;
      syncDock();
    }
    release();
  });
  window.addEventListener("pointercancel", (event) => {
    if (gesture?.id === event.pointerId) interrupt();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented &&
        !document.querySelector("dialog[open]") && !committing && (gesture || selecting)) {
      event.preventDefault();
      cancelSelection();
    }
  }, true);
  window.addEventListener("blur", interrupt);
  desktop.addEventListener("change", interrupt);
  for (const action of actions) {
    action.onclick = async () => {
      if (committing || !selected.size) return;
      const batch = [...selected].map((key) => available.get(key));
      const kind = action.dataset.selectionAction;
      committing = true;
      syncDock();
      try {
        if (await apply(batch, kind)) {
          sound(kind);
          reset();
        }
      } finally {
        committing = false;
        syncDock();
      }
    };
  }
  open.onclick = () => {
    if (selecting) cancelSelection();
    else {
      selecting = true;
      sound("select");
      syncDock();
    }
  };
  cancel.onclick = cancelSelection;
  return { interrupt, refresh, reset };
}
