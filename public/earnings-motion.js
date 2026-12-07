import { formatMeso, formatMesoNumber } from "./meso-format.js";

function percentage(done, planned) {
  return planned ? Math.min(100, Math.max(0, (done / planned) * 100)) : 0;
}

export function setupEarningsMotion(card, { reduceMotion }) {
  const doneText = card.querySelector(".earnings-earned .money-number").firstChild;
  const plannedText = card.querySelector(".earnings-estimate .money-number").firstChild;
  const progress = card.querySelector("progress");
  const previewText = card.querySelector(".earnings-preview");
  const gainText = previewText.querySelector(".earnings-gain");
  const lossText = previewText.querySelector(".earnings-loss");
  let current;
  let target;
  let frame;

  function paint(values) {
    const done = formatMesoNumber(Math.round(values.done));
    const planned = formatMesoNumber(Math.round(values.planned));
    if (doneText.data !== done) doneText.data = done;
    if (plannedText.data !== planned) plannedText.data = planned;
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

  function update({ done, planned }) {
    if (target?.done === done && target.planned === planned) return;
    target = { done, planned, percent: percentage(done, planned) };
    progress.max = planned || 1;
    progress.value = done;
    progress.setAttribute("aria-valuetext",
      target.percent.toFixed(2) + "% · " + formatMeso(done) + " / " + formatMeso(planned),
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
  }

  function preview({ gain, loss }) {
    const planned = target?.planned ?? 0;
    const active = Boolean(planned && (gain || loss));
    card.classList.toggle("has-preview", active);
    card.style.setProperty("--preview-gain", percentage(gain, planned) + "%");
    card.style.setProperty("--preview-loss", percentage(loss, planned) + "%");
    previewText.hidden = !active;
    gainText.hidden = !gain;
    lossText.hidden = !loss;
    if (gain) {
      gainText.textContent = "+" + formatMesoNumber(gain);
      gainText.setAttribute("aria-label", "격파 시 " + formatMeso(gain) + " 증가");
      gainText.title = gainText.getAttribute("aria-label");
    }
    if (loss) {
      lossText.textContent = "−" + formatMesoNumber(loss);
      lossText.setAttribute("aria-label", "미격파 시 " + formatMeso(loss) + " 감소");
      lossText.title = lossText.getAttribute("aria-label");
    }
  }

  return { update, preview };
}
