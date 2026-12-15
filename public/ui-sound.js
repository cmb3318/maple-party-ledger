const preferenceKey = "maple-ledger-ui-sound";
const volumeKey = preferenceKey + "-volume";
const controls = [
  "button", "a[href]", "summary", "select", "input[type=checkbox]", "input[type=radio]",
  "input[type=button]", "input[type=submit]", "input[type=reset]", "input[type=file]", "input[type=color]",
  "[role=button]", "[role=tab]", "[role=option]",
].join(",");
const selectionControls = "#startRaidSelection, [data-selection-action], [data-cancel-selection]";

// Frequency (Hz), length (seconds), and peak gain for each soft note.
const cues = {
  hover: [[680, .055, .021]],
  click: [[490, .052, .062]],
  select: [[720, .055, .063]],
  deselect: [[460, .056, .059]],
  complete: [[620, .063, .070], [930, .087, .057]],
  reopen: [[660, .059, .063], [440, .079, .051]],
  invert: [[570, .054, .060], [770, .066, .050]],
  cancel: [[370, .070, .066]],
  gain: [[1175, .104, .039], [1760, .155, .032]],
  loss: [[988, .095, .037], [659, .142, .035]],
};

function available(control) {
  return control && !control.matches(":disabled") && !control.closest("[hidden], [inert], [aria-disabled=true]");
}

function hoveredControl(target) {
  const direct = target?.closest?.(controls);
  const input = direct ?? target?.closest?.("label")?.control;
  if (!input?.matches(controls)) return null;
  return input;
}

export function setupUiSound(toggle, slider, percent) {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return () => {};

  let enabled = true;
  let volume = slider.valueAsNumber;
  try {
    enabled = localStorage.getItem(preferenceKey) !== "off";
    const saved = Number(localStorage.getItem(volumeKey));
    if (Number.isInteger(saved) && saved > 0 && saved <= 100) volume = saved;
  } catch {}
  let context;
  let master;
  let resuming;

  function updateVolume() {
    const value = enabled ? volume : 0;
    slider.value = value;
    slider.setAttribute("aria-valuetext", value + "%");
    percent.textContent = value + "%";
    toggle.setAttribute("aria-pressed", String(enabled));
    toggle.title = enabled ? "효과음 끄기" : "효과음 켜기";
    master?.gain.setTargetAtTime(value / 70, context.currentTime, .006);
  }

  function unlock(event) {
    if (!enabled || !event.isTrusted || (event.type === "keydown" && (event.repeat || event.isComposing))) return;
    try {
      if (!context) {
        context = new Audio({ latencyHint: "interactive" });
        master = context.createGain();
        master.gain.value = volume / 70;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -12;
        limiter.knee.value = 6;
        limiter.ratio.value = 12;
        limiter.attack.value = .002;
        limiter.release.value = .08;
        master.connect(limiter).connect(context.destination);
      }
      if (context.state !== "running" && !resuming) {
        resuming = context.resume().catch(() => {}).finally(() => { resuming = undefined; });
      }
    } catch {}
  }

  function play(cue) {
    if (!enabled || !context || document.hidden) return;
    const requested = performance.now();
    function start() {
      if (!enabled || context.state !== "running" || performance.now() - requested > 180) return;
      // Each gesture starts its own voices immediately, even while earlier notes decay.
      let at = context.currentTime + .004;
      for (const [frequency, length, volume] of cues[cue]) {
        const tone = context.createOscillator();
        const envelope = context.createGain();
        tone.type = "sine";
        tone.frequency.setValueAtTime(frequency, at);
        envelope.gain.setValueAtTime(0, at);
        envelope.gain.linearRampToValueAtTime(volume, at + .006);
        envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
        envelope.gain.linearRampToValueAtTime(0, at + length + .004);
        tone.connect(envelope).connect(master);
        tone.onended = () => { tone.disconnect(); envelope.disconnect(); };
        tone.start(at);
        tone.stop(at + length + .004);
        at += length * .72;
      }
    }
    // Browsers unlock audio on the first real interaction. Hover never tries to unlock it.
    if (context.state === "running") start();
    else if (cue !== "hover") resuming?.then(start);
  }

  function saveVolume() {
    try {
      localStorage.setItem(volumeKey, String(volume));
      localStorage.setItem(preferenceKey, enabled ? "on" : "off");
    } catch {}
  }

  updateVolume();
  toggle.parentElement.hidden = false;
  toggle.addEventListener("click", (event) => {
    enabled = !enabled;
    saveVolume();
    updateVolume();
    if (enabled) { unlock(event); play("click"); }
  });
  slider.addEventListener("input", (event) => {
    enabled = slider.valueAsNumber > 0;
    if (enabled) volume = slider.valueAsNumber;
    updateVolume();
    unlock(event);
  });
  slider.addEventListener("change", () => {
    saveVolume();
    play("select");
  });

  for (const type of ["pointerdown", "pointerup", "keydown", "click"])
    document.addEventListener(type, unlock, { capture: true, passive: true });

  document.addEventListener("pointerover", (event) => {
    if (!event.isTrusted || event.pointerType !== "mouse" || event.buttons) return;
    const control = hoveredControl(event.target);
    if (available(control) && control !== hoveredControl(event.relatedTarget)) play("hover");
  });
  document.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    // A label click is forwarded to its native input, so only the actual input sounds.
    const control = event.target.closest?.(controls);
    if (!available(control) || control === toggle || control.matches(selectionControls)) return;
    if (event.detail > 1 && control.matches(".tm-label, .tile-label")) return;
    play("click");
  });
  document.addEventListener("change", (event) => {
    if (event.isTrusted && event.target.matches("select, input[type=file], input[type=color]")) play("click");
  });
  return play;
}
