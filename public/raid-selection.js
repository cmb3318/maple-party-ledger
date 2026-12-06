export function setupRaidSelection(board, dock, complete) {
  const desktop = matchMedia(
    "(min-width: 651px) and (any-pointer: fine) and (any-hover: hover)",
  );
  const action = dock.querySelector("[data-complete-selection]");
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
      if (marked) row.setAttribute("aria-description", "일괄 격파 대상으로 선택됨");
      else row.removeAttribute("aria-description");
    }
  }
  function syncDock() {
    const remaining = [...selected].filter((key) => !available.get(key).done).length;
    const visible = new Set(
      rows.filter((row) => !row.closest("[hidden], [inert]")).map((row) => row.dataset.raid),
    );
    const hidden = [...selected].filter((key) => !visible.has(key)).length;
    bounds.textContent = selected.size + "개 선택" +
      (hidden ? " · 숨겨진 보스 " + hidden + "개" : "");
    action.textContent = selected.size && !remaining ? "모두 격파됨" : remaining + "개 격파";
    action.disabled = committing || !remaining;
    dock.hidden = !selecting;
  }
  function refresh(raids = available) {
    available = raids;
    rows = [...board.querySelectorAll(".check-row")];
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
    release();
    paint();
    syncDock();
  }
  function cancelSelection() {
    const first = rows.find((row) =>
      selected.has(row.dataset.raid) && !row.closest("[hidden], [inert]"),
    );
    reset();
    first?.focus({ preventScroll: true });
  }
  function updateRange() {
    const { startX, startY, x, y, rows, base } = gesture;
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
    selected = new Set(base);
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (
        rect.width && rect.height &&
        rect.right + scrollX >= left && rect.left + scrollX <= right &&
        rect.bottom + scrollY >= top && rect.top + scrollY <= bottom
      ) selected.add(row.dataset.raid);
    }
    paint();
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
    const row = event.target.closest(".check-row");
    if (!row || row.closest("[hidden], [inert], .fold-motion")) return;
    interrupt();
    gesture = {
      base: new Set(selected),
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX + window.scrollX,
      startY: event.clientY + window.scrollY,
      rows: rows.filter(
        (item) => !item.closest("[hidden], [inert], .fold-motion"),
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
      const row = event.target.closest(".check-row");
      if (!selecting || !row || !available.has(row.dataset.raid)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!committing) {
        const key = row.dataset.raid;
        if (!selected.delete(key)) selected.add(key);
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
      if (selected.size) selecting = true;
      syncDock();
    }
    release();
  });
  window.addEventListener("pointercancel", (event) => {
    if (gesture?.id === event.pointerId) interrupt();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented &&
        !document.querySelector("dialog[open]") && (gesture || selecting))
      cancelSelection();
  });
  window.addEventListener("blur", interrupt);
  desktop.addEventListener("change", interrupt);
  action.onclick = async () => {
    if (committing) return;
    const batch = [...selected];
    committing = true;
    syncDock();
    try {
      if (await complete(batch.map((key) => available.get(key)))) {
        for (const key of batch) selected.delete(key);
        selecting = false;
        paint();
      }
    } finally {
      committing = false;
      syncDock();
    }
  };
  cancel.onclick = cancelSelection;
  return { interrupt, refresh, reset };
}
