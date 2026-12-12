const preferenceKey = "maple-ledger-ui-sound";
const controls = [
  "button", "a[href]", "summary", "select", "input[type=checkbox]", "input[type=radio]",
  "input[type=button]", "input[type=submit]", "input[type=reset]", "input[type=file]", "input[type=color]",
  "[role=button]", "[role=tab]", "[role=option]",
].join(",");
const selectionControls = "#startRaidSelection, [data-selection-action], [data-cancel-selection]";

// Frequency (Hz), length (seconds), and peak gain for each soft note.
const cues = {
  hover: [[680, .031, .023]],
  click: [[490, .052, .062]],
  select: [[720, .055, .063]],
  deselect: [[460, .056, .059]],
  complete: [[620, .063, .070], [930, .087, .057]],
  reopen: [[660, .059, .063], [440, .079, .051]],
  invert: [[570, .054, .060], [770, .066, .050]],
  cancel: [[370, .070, .066]],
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

export function setupUiSound(toggle) {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return () => {};

  let enabled = true;
  try { enabled = localStorage.getItem(preferenceKey) !== "off"; } catch {}
  let context;
  let resuming;
  let lastSound = -Infinity;

  function unlock(event) {
    if (!enabled || !event.isTrusted || (event.type === "keydown" && (event.repeat || event.isComposing))) return;
    try {
      context ??= new Audio();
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
      const now = performance.now();
      if (cue === "hover" && now - lastSound < 105) return;
      lastSound = now;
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
        tone.connect(envelope).connect(context.destination);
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

  function paintToggle() {
    toggle.setAttribute("aria-pressed", String(enabled));
    toggle.title = enabled ? "효과음 끄기" : "효과음 켜기";
  }

  paintToggle();
  toggle.hidden = false;
  toggle.addEventListener("click", (event) => {
    enabled = !enabled;
    try { localStorage.setItem(preferenceKey, enabled ? "on" : "off"); } catch {}
    paintToggle();
    if (enabled) { unlock(event); play("click"); }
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
