import { formatMeso, formatMesoNumber } from "./meso-format.js";

function percentage(done, planned) {
  return planned ? Math.min(100, Math.max(0, (done / planned) * 100)) : 0;
}

// Restart from the displayed values, including when dragging across several raids.
function numberMotion(reduceMotion, paint, initial) {
  let current = initial;
  let target;
  let frame;
  function finish() {
    cancelAnimationFrame(frame);
    frame = undefined;
    current = target;
    paint(current);
  }
  reduceMotion.addEventListener("change", () => {
    if (reduceMotion.matches && frame !== undefined) finish();
  });
  return (next, immediate = false) => {
    const keys = Object.keys(next);
    if (target && keys.every(key => target[key] === next[key])) return;
    target = next;
    if (immediate || !current || reduceMotion.matches) return finish();
    cancelAnimationFrame(frame);
    const from = current;
    const delta = Math.max(...keys.map(key => Math.abs(next[key] - from[key])));
    const duration = delta >= 10_000_000_000 ? 3000 : delta >= 4_000_000_000 ? 2000 : 1000;
    const start = performance.now();
    function draw(now) {
      const elapsed = Math.max(0, (now - start) / duration);
      if (elapsed >= 1) return finish();
      const eased = 1 - (1 - elapsed) ** 3;
      current = {};
      for (const key of keys) current[key] = from[key] + (next[key] - from[key]) * eased;
      paint(current);
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
  };
}

export function setupEarningsMotion(card, { reduceMotion }) {
  const doneText = card.querySelector(".earnings-earned .money-number").firstChild;
  const plannedText = card.querySelector(".earnings-estimate .money-number").firstChild;
  const progress = card.querySelector("progress");
  const previewText = card.querySelector(".earnings-preview");
  const gainText = previewText.querySelector(".earnings-gain");
  const lossText = previewText.querySelector(".earnings-loss");
  let target;
  let lastPercent;

  function paint(values) {
    const done = formatMesoNumber(Math.round(values.done));
    const planned = formatMesoNumber(Math.round(values.planned));
    if (doneText.data !== done) doneText.data = done;
    if (plannedText.data !== planned) plannedText.data = planned;
    if (lastPercent !== values.percent)
      card.style.setProperty("--earnings-offset", (values.percent - 100) + "%");
    lastPercent = values.percent;
  }

  const moveTotals = numberMotion(reduceMotion, paint);
  function previewMotion(text, sign, property) {
    return numberMotion(reduceMotion, ({amount, percent}) => {
      card.style.setProperty(property, percent + "%");
      text.textContent = sign + formatMesoNumber(Math.round(amount));
    }, {amount: 0, percent: 0});
  }
  const moveGain = previewMotion(gainText, "+", "--preview-gain");
  const moveLoss = previewMotion(lossText, "−", "--preview-loss");

  function update({ done, planned }) {
    if (target?.done === done && target.planned === planned) return;
    target = { done, planned, percent: percentage(done, planned) };
    progress.max = planned || 1;
    progress.value = done;
    progress.setAttribute("aria-valuetext",
      target.percent.toFixed(2) + "% · " + formatMeso(done) + " / " + formatMeso(planned),
    );

    moveTotals(target);
  }

  function preview({ gain, loss }) {
    const planned = target?.planned ?? 0;
    const active = Boolean(planned && (gain || loss));
    card.classList.toggle("has-preview", active);
    moveGain({amount: gain, percent: percentage(gain, planned)}, !gain);
    moveLoss({amount: loss, percent: percentage(loss, planned)}, !loss);
    previewText.hidden = !active;
    gainText.hidden = !gain;
    lossText.hidden = !loss;
    if (gain) {
      gainText.setAttribute("aria-label", "격파 시 " + formatMeso(gain) + " 증가");
      gainText.title = gainText.getAttribute("aria-label");
    }
    if (loss) {
      lossText.setAttribute("aria-label", "미격파 시 " + formatMeso(loss) + " 감소");
      lossText.title = lossText.getAttribute("aria-label");
    }
  }

  return { update, preview };
}
