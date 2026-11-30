function percentage(done, planned) {
  return planned ? Math.min(100, Math.max(0, (done / planned) * 100)) : 0;
}

export function setupEarningsMotion(card, { number, reduceMotion }) {
  const doneText = card.querySelector(".earnings-earned .money-number").firstChild;
  const plannedText = card.querySelector(".earnings-estimate .money-number").firstChild;
  const percentText = card.querySelector(".earnings-percent").firstChild;
  const progress = card.querySelector("progress");
  let current;
  let target;
  let frame;

  function paint(values) {
    const done = number.format(Math.round(values.done));
    const planned = number.format(Math.round(values.planned));
    const percent = values.percent.toFixed(2) + "%";
    if (doneText.data !== done) doneText.data = done;
    if (plannedText.data !== planned) plannedText.data = planned;
    if (percentText.data !== percent) percentText.data = percent;
    if (current?.percent !== values.percent)
      card.style.setProperty("--earnings-offset", (values.percent - 100) + "%");
    current = values;
  }

  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }

  reduceMotion.addEventListener("change", () => {
    if (reduceMotion.matches && frame !== undefined) {
      stop();
      paint(target);
    }
  });

  return function update({ done, planned }) {
    if (target?.done === done && target.planned === planned) return;
    target = { done, planned, percent: percentage(done, planned) };
    progress.max = planned || 1;
    progress.value = done;
    progress.setAttribute("aria-valuetext",
      target.percent.toFixed(2) + "% · 획득 " + number.format(done) +
      " 메소 / 예상 " + number.format(planned) + " 메소",
    );

    stop();
    if (!current || reduceMotion.matches) {
      paint(target);
      return;
    }

    const from = current;
    const delta = Math.max(Math.abs(done - from.done), Math.abs(planned - from.planned));
    if (!delta) {
      paint(target);
      return;
    }
    const duration = delta >= 10_000_000_000 ? 3000 : delta >= 4_000_000_000 ? 2000 : 1000;
    const start = performance.now();
    function draw(now) {
      const elapsed = Math.min(1, Math.max(0, (now - start) / duration));
      if (elapsed === 1) {
        frame = undefined;
        paint(target);
        return;
      }
      const eased = 1 - (1 - elapsed) ** 3;
      paint({
        done: from.done + (target.done - from.done) * eased,
        planned: from.planned + (target.planned - from.planned) * eased,
        percent: from.percent + (target.percent - from.percent) * eased,
      });
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
  };
}
