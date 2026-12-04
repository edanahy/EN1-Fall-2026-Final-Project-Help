/* ============================================================================
 * app.js: the screen. Hub cards, buttons, the terminal, the preview and the
 * Settings dialog. The robot logic is in plotter.js; this file only wires the
 * page to it. (Build your own interface on top of the same functions.)
 * ========================================================================== */
"use strict";

const $ = (selector) => document.querySelector(selector);

// ===========================================================================
// TERMINAL: log() prints a line. Every file uses it.
//   kind: "info", "plot", "sent", "received", "hub", "warn" or "error"
// ===========================================================================
const pageStart = performance.now();

function log(text, kind = "info") {
  const seconds = ((performance.now() - pageStart) / 1000).toFixed(2).padStart(7, " ");
  // The big terminal only follows new lines if you haven't scrolled up to read;
  // the small one inside the Settings dialog always shows the newest lines.
  for (const [box, maxLines, follow] of [[$("#terminal"), 800, false], [$("#miniLog"), 40, true]]) {
    const line = document.createElement("div");
    line.className = "line " + kind;
    line.textContent = `${seconds}  ${text}`;
    const atBottom = follow || box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    box.appendChild(line);
    while (box.childElementCount > maxLines) box.firstChild.remove();
    if (atBottom) box.scrollTop = box.scrollHeight;
  }
}

/** Run an async action from a button; show any error in the terminal instead of failing silently. */
async function runSafely(action) {
  try { await action(); } catch (err) { log(`✖ ${err.message}`, "error"); }
}

function setupTerminal() {
  $("#showMessages").onchange = (e) => {
    for (const box of [$("#terminal"), $("#miniLog")]) box.classList.toggle("quiet", !e.target.checked);
  };
  $("#clearLogBtn").onclick = () => { $("#terminal").textContent = ""; };
  // Type a raw command and send it to one hub (handy for trying things out).
  $("#sendForm").onsubmit = (e) => {
    e.preventDefault();
    const text = $("#sendText").value.trim();
    if (text) runSafely(() => hubs[Number($("#sendHub").value)].send(text));
  };
}

// ===========================================================================
// HUB CARDS
// ===========================================================================
function buildHubCards() {
  for (const n of ALL_HUBS) {
    const card = document.createElement("div");
    card.className = "card";
    card.id = "card" + n;
    card.innerHTML = `
      <h3><span class="num">${n}</span> ${n === 3 ? "Y axis + pen" : "X car"}
        <small class="muted">runs ${n === 3 ? "hub_y.py" : "hub_x.py"}</small></h3>
      <p class="status"></p>
      <p class="pos muted"></p>
      <div class="row">
        <button data-act="connect">Connect</button>
        <button data-act="simulate">Simulate</button>
        <button data-act="test">Test</button>
        <button data-act="disconnect">Disconnect</button>
      </div>`;
    card.addEventListener("click", (e) => {
      const act = e.target.dataset.act;
      if (act) hubButton(n, act);
    });
    $("#hubCards").appendChild(card);
    hubs[n].onChange = () => { updateHubCard(n); updateReadout(); updatePrompt(); drawPreview(); };
    updateHubCard(n);
  }
}

function hubButton(n, act) {
  const hub = hubs[n];
  if (act === "connect") {
    // The Bluetooth picker opens here. Pick the hub you want to be hub n:
    // it will show the number n on its screen once connected.
    runSafely(() => hub.connect(false));
  } else if (act === "simulate") {
    runSafely(() => hub.connect(true));
  } else if (act === "test") {
    const card = $("#card" + n);
    card.classList.add("flash");
    setTimeout(() => card.classList.remove("flash"), 1500);
    runSafely(() => hub.request("TEST", [], 6000));      // the hub beeps n times and blinks n
  } else if (act === "disconnect") {
    hub.disconnect();
  }
}

function updateHubCard(n) {
  const hub = hubs[n], card = $("#card" + n);
  let status;
  if (!hub.link) status = "Not connected";
  else if (!hub.role) status = "Connecting...";
  else if (!hub.rightProgram) status = `⚠ Wrong program: this hub says "${hub.role}". Hub ${n} needs ${n === 3 ? "hub_y.py" : "hub_x.py"}.`;
  else status = hub.simulated ? "Simulated (no robot)" : `Connected: ${hub.link.name}`;
  card.querySelector(".status").textContent = status;
  card.querySelector(".pos").textContent = hub.connected
    ? `position ${axisPos(n)}°` + (settings.calibration[`hub${n}Reverse`] ? " (reversed)" : "") +
      (n === 3 ? `   pen ${hub.pen}°` : "") : "";
  card.classList.toggle("ok", hub.connected && hub.rightProgram);
  card.classList.toggle("bad", hub.connected && !hub.rightProgram);
  card.querySelector('[data-act="connect"]').disabled = !!hub.link;
  card.querySelector('[data-act="simulate"]').disabled = !!hub.link;
  card.querySelector('[data-act="test"]').disabled = !hub.connected;
  card.querySelector('[data-act="disconnect"]').disabled = !hub.link;
}

function updatePrompt() {
  const problem = whyNotReady();
  let text;
  if (plotState.running) {
    text = plotState.paused ? "Paused. Press Resume to continue, or Stop."
      : `Plotting... ${plotState.index + 1} of ${plotState.total} points done.`;
  } else if (problem) {
    text = `Connect hubs 1, 2 and 3 (or Simulate the ones you don't have). ${problem}`;
  } else {
    text = "Ready. First time? Calibrate in ⚙ Settings. Then load a drawing and press ▶ Plot.";
  }
  $("#prompt").textContent = text;
}

// ===========================================================================
// DRAWING PANEL + PREVIEW
// ===========================================================================
function setupDrawingPanel() {
  const select = $("#sampleSelect");
  for (const name of Object.keys(SAMPLE_DRAWINGS)) select.add(new Option(name, name));
  $("#loadSampleBtn").onclick = () => loadSample(select.value);
  $("#clearBtn").onclick = () => { clearDrawing(); log("Drawing cleared", "info"); };
  $("#printBtn").onclick = printDrawing;
  onDrawingChanged = () => {
    if (!plotState.running) plotState.index = -1;
    $("#pointCount").textContent = `${drawing.length} points`;
    drawPreview();
  };
  loadSample(select.value);
}

function loadSample(name) {
  loadDrawing(SAMPLE_DRAWINGS[name](paperAspect()));
  log(`Loaded sample "${name}" (${drawing.length} points). "Show points in terminal" lists them.`, "info");
}

/** Print the data structure, so you can see exactly what gets sent. */
function printDrawing() {
  log(`drawing = [        // ${drawing.length} points, each [x, y, p]`, "plot");
  for (const point of drawing) log(`  [${point.join(", ")}],`, "plot");
  log("]", "plot");
}

function drawPreview() {
  const canvas = $("#preview");
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
  if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);          // draw in CSS pixels
  ctx.clearRect(0, 0, w, h);

  // Each segment goes from point i-1 to point i. Point i's p says if it's drawn.
  for (let i = 1; i < drawing.length; i++) {
    const [x0, y0] = drawing[i - 1];
    const [x1, y1, p] = drawing[i];
    const done = plotState.index >= i;
    ctx.beginPath();
    ctx.setLineDash(p ? [] : [4, 4]);
    ctx.lineWidth = p ? 2 : 1;
    ctx.strokeStyle = done ? (p ? "#1d4ed8" : "#93c5fd") : (p ? "#9ca3af" : "#d1d5db");
    ctx.moveTo(x0 * w, y0 * h);
    ctx.lineTo(x1 * w, y1 * h);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const pen = penPosition();                       // from the hubs' reported positions
  if (pen) {
    ctx.beginPath();
    ctx.arc(pen.x * w, pen.y * h, 6, 0, 2 * Math.PI);
    ctx.fillStyle = pen.down ? "#dc2626" : "rgba(220, 38, 38, 0.2)";
    ctx.fill();
    ctx.strokeStyle = "#dc2626";
    ctx.stroke();
  }
}

// ===========================================================================
// PLOT BUTTONS
// ===========================================================================
function setupPlotControls() {
  // Plot a COPY, so changing the drawing mid-plot can't confuse the loop.
  $("#plotBtn").onclick = () => runSafely(() => plotDrawing(drawing.map((point) => point.slice())));
  $("#pauseBtn").onclick = togglePause;
  $("#stopBtn").onclick = () => runSafely(stopPlot);
  $("#homeBtn").onclick = () => runSafely(goHome);
  onPlotChanged = () => { updateControls(); updatePrompt(); drawPreview(); };
  updateControls();
}

function updateControls() {
  const s = plotState;
  $("#plotBtn").disabled = s.running;
  $("#homeBtn").disabled = s.running;
  $("#loadSampleBtn").disabled = s.running;
  $("#clearBtn").disabled = s.running;
  $("#pauseBtn").disabled = !s.running;
  $("#pauseBtn").textContent = s.paused ? "▶ Resume" : "⏸ Pause";
  $("#progress").textContent = s.running ? `${s.index + 1} / ${s.total} points done` : "";
}

// ===========================================================================
// SETUP & CALIBRATION DIALOG
//   Top part: jog panel. <button data-jog="horizontal" data-dir="1"> moves one
//   step (Step size) per press, and keeps going while you hold it.
//   <input data-cfg="group.key"> is tied to settings.group.key (see plotter.js).
//   data-edge, data-pen-here, data-action buttons call plotter.js.
// ===========================================================================
let settingsBusy = false;          // ignore taps while a jog/test is still moving
let jogHeld = false;               // true while a jog button is held down

function setupSettings() {
  const dialog = $("#settings");
  $("#settingsBtn").onclick = () => {
    fillSettings();
    dialog.showModal();
    $("#miniLog").scrollTop = $("#miniLog").scrollHeight;
  };
  $("#closeSettings").onclick = () => dialog.close();

  for (const input of dialog.querySelectorAll("[data-cfg]")) {
    input.addEventListener("change", () => {
      const [group, key] = input.dataset.cfg.split(".");
      if (input.type === "checkbox") {
        settings[group][key] = input.checked;
      } else {
        let value = Number(input.value);
        if (input.value === "" || !Number.isFinite(value)) { fillSettings(); return; }
        if (input.min !== "") value = Math.max(Number(input.min), value);
        settings[group][key] = value;
      }
      saveSettings();
      settingsChanged();
    });
  }

  // ---- Jog buttons: press = one step, hold = keep stepping until you let go ----
  dialog.addEventListener("pointerdown", (e) => {
    const button = e.target.closest("[data-jog]");
    if (!button) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);      // we hear "let go" even if the finger slides off
    holdJog(button);
  });
  const letGo = () => { jogHeld = false; };
  dialog.addEventListener("pointerup", letGo);
  dialog.addEventListener("pointercancel", letGo);
  dialog.addEventListener("lostpointercapture", letGo);
  dialog.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-jog]")) e.preventDefault(); });

  // ---- Arrow keys jog the pen too (laptop). Holding a key repeats. ----
  dialog.addEventListener("keydown", (e) => {
    const keys = { ArrowLeft: ["horizontal", -1], ArrowRight: ["horizontal", 1],
                   ArrowUp: ["vertical", -1], ArrowDown: ["vertical", 1] };
    if (!keys[e.key] || e.target.matches("input[type=number]")) return;
    e.preventDefault();
    if (settingsBusy) return;                    // still moving: skip this key repeat
    const [what, dir] = keys[e.key];
    busyAction(() => jog(what, dir * jogStep()));
  });

  // ---- Every other button ----
  dialog.addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button || button.id === "closeSettings" || button.dataset.jog) return;
    const d = button.dataset;
    if (d.action === "stop") { jogHeld = false; runSafely(stopPlot); return; }   // Stop always works
    busyAction(async () => {
      if (d.edge) await setEdge(d.edge);
      else if (d.penHere) await setPenHere(d.penHere);
      else if (d.action === "home") await setHome();
      else if (d.action === "gohome") await goHome();
      else if (d.action === "release") await releaseMotors();
      else if (d.action === "refresh") await refreshPositions();
      else if (d.action === "penup") await penTo("up");
      else if (d.action === "pendown") await penTo("down");
      else if (d.action === "testpen") await testPen();
      else if (d.action === "trace") { dialog.close(); await traceBorder(); }
      else if (d.action === "reset" && confirm("Forget all calibration and go back to the defaults in plotter.js?")) resetSettings();
    });
  });
}

/** The selected Step size, in degrees. */
function jogStep() { return Number(document.querySelector("input[name=jogStep]:checked").value); }

/** Run one calibration action at a time; show errors in the terminal. */
async function busyAction(action) {
  if (settingsBusy) { log("Still moving... wait for it to finish (or press Stop).", "warn"); return; }
  settingsBusy = true;
  await runSafely(action);
  settingsBusy = false;
  fillSettings();
  settingsChanged();
}

/** Jog once, then keep jogging while the button is held. Each step waits for DONE, so steps never pile up. */
async function holdJog(button) {
  if (settingsBusy) return;
  const { jog: what, dir, deg } = button.dataset;
  const delta = deg !== undefined ? Number(deg) : Number(dir) * jogStep();
  jogHeld = true;
  button.classList.add("held");
  await busyAction(async () => {
    do { await jog(what, delta); } while (jogHeld);
  });
  button.classList.remove("held");
}

/** Copy the settings into the dialog's inputs. */
function fillSettings() {
  for (const input of $("#settings").querySelectorAll("[data-cfg]")) {
    const [group, key] = input.dataset.cfg.split(".");
    if (input.type === "checkbox") input.checked = settings[group][key];
    else input.value = settings[group][key];
  }
  // Which edge each hub's numbers belong to depends on "Swap axes".
  for (const n of ALL_HUBS) {
    const across = movesHorizontally(n);
    document.querySelector(`[data-edge-label="${n}-start"]`).textContent = across ? "LEFT" : "TOP";
    document.querySelector(`[data-edge-label="${n}-end"]`).textContent = across ? "RIGHT" : "BOTTOM";
  }
  updateReadout();
}

/** Positions in the page's units (+ = toward the right/bottom edge), and where that is on the paper. */
function updateReadout() {
  const pos = (n) => hubs[n].connected ? `${axisPos(n)}°` : "--";
  const pen = penPosition();
  $("#readout").textContent =
    `Hub 1: ${pos(1)}   Hub 2: ${pos(2)}   Hub 3: ${pos(3)}   Pen motor: ${hubs[3].connected ? hubs[3].pen + "°" : "--"}` +
    (pen ? `   → on paper x ${pen.x.toFixed(2)}, y ${pen.y.toFixed(2)}` : "");
}

/** Things that depend on the settings: the paper shape and the preview. */
function settingsChanged() {
  const { paperWidth, paperHeight } = settings.layout;
  $("#previewBox").style.aspectRatio = `${paperWidth} / ${paperHeight}`;
  $("#shapeHint").textContent =
    `${paperWidth} × ${paperHeight}, e.g. a canvas of 600 × ${Math.round(600 * paperHeight / paperWidth)} pixels`;
  fillSettings();
  for (const n of ALL_HUBS) updateHubCard(n);     // "Reverse" changes how positions are shown
  drawPreview();
}

// ===========================================================================
// START
// ===========================================================================
buildHubCards();
setupTerminal();
setupDrawingPanel();
setupPlotControls();
setupSettings();
settingsChanged();
updatePrompt();
window.addEventListener("resize", drawPreview);

log("Welcome! Connect hubs 1-3: Connect = a real hub over Bluetooth, Simulate = a pretend hub.", "info");
log("Every message to (→) and from (←) the hubs appears here.", "info");
if (!navigator.bluetooth) log("This browser has no Web Bluetooth. Real hubs need Chrome or Edge; Simulate still works.", "warn");
