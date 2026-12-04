/* ============================================================================
 * plotter.js: THE KEY IDEA. Turns the drawing into motor moves, one point at a
 * time, and waits for every hub to say DONE before going to the next point.
 *
 *   1. Settings        calibration + speeds (saved in this browser)
 *   2. The hubs        hubs[1], hubs[2] = X cars (hub_x.py), hubs[3] = Y + pen (hub_y.py)
 *   3. 0..1 -> degrees  where each motor has to go for a point [x, y]
 *   4. The loop        plotDrawing(): pen, move, wait for DONE x3, next point
 *   5. Calibration     helpers for the Settings dialog (jog, set edges, ...)
 * ========================================================================== */
"use strict";

// ===========================================================================
// 1. SETTINGS. These are the starting values. Changes made in the Settings
//    dialog are saved in this browser and win over these; "Reset to file
//    defaults" comes back to these. All positions are motor degrees measured
//    from HOME (where the motors were at "Set home here").
// ===========================================================================
const DEFAULT_SETTINGS = {
  layout: {
    paperWidth: 60,           // only the SHAPE matters (60 x 40 = 3:2). Your drawing
    paperHeight: 40,          // canvas must have this same shape.
    swapAxes: false,          // false: X cars move the pen left/right, Y hub up/down.
                              // true:  X cars move the pen up/down,  Y hub left/right.
  },
  calibration: {
    // Reverse: flip which way counts as "+" for a hub, so that + always moves
    // the pen toward the RIGHT (or BOTTOM) edge. Mirrored X cars need one of
    // them reversed. Set these BEFORE the edges.
    hub1Reverse: false, hub2Reverse: false, hub3Reverse: false,
    // Each hub: its position (degrees from home, after Reverse) at the drawing's
    // "start" edge (left, or top) and "end" edge (right, or bottom).
    // Set them with the Settings dialog.
    hub1Start: 0, hub1End: 2000,
    hub2Start: 0, hub2End: 2000,
    hub3Start: 0, hub3End: 1500,
    penUp: 0,                 // pen motor degrees with the pen lifted
    penDown: 60,              // ... and touching the paper
  },
  speed: {                    // degrees per second
    x: 400,                   // top speed of the X cars
    y: 400,                   // top speed of the Y hub
    pen: 300,                 // pen motor
    min: 20,                  // never slower than this (very slow motors are jerky)
    straightLines: true,      // slow down one axis so both arrive together = straight lines
  },
};

const SETTINGS_KEY = "xy-plotter-settings";
let settings = loadSettings();

function loadSettings() {
  const merged = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    // Only keys that still exist in DEFAULT_SETTINGS, so old saved settings can't break things.
    for (const group in merged) {
      for (const key in merged[group]) {
        if (saved[group] && saved[group][key] !== undefined) merged[group][key] = saved[group][key];
      }
    }
  } catch (e) { /* no saved settings (or storage blocked): use the defaults */ }
  return merged;
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}

function resetSettings() {
  try { localStorage.removeItem(SETTINGS_KEY); } catch (e) {}
  settings = loadSettings();
  log("Settings reset to the defaults written in plotter.js", "info");
}

function paperAspect() { return settings.layout.paperWidth / settings.layout.paperHeight; }

// ===========================================================================
// 2. THE HUBS
// ===========================================================================
const hubs = { 1: new Hub(1, "X"), 2: new Hub(2, "X"), 3: new Hub(3, "Y") };
const ALL_HUBS = [1, 2, 3];

/** null if we can plot, otherwise a sentence saying what's missing. */
function whyNotReady() {
  for (const n of ALL_HUBS) {
    if (!hubs[n].connected) return `Hub ${n} is not connected (connect it, or press Simulate).`;
    if (!hubs[n].rightProgram) return `Hub ${n} is running the wrong program.`;
  }
  return null;
}

// ===========================================================================
// 3. FROM 0..1 TO MOTOR DEGREES
// ===========================================================================

/** 1, or -1 if hub n is marked "Reverse" in Settings. */
function sign(n) { return settings.calibration[`hub${n}Reverse`] ? -1 : 1; }

/** Hub n's position as the page thinks of it: degrees from home, + = toward the right/bottom edge.
 *  (hubs[n].axis is the raw number the hub reported; it's flipped for reversed hubs.) */
function axisPos(n) { return sign(n) * hubs[n].axis; }

/** Does hub n move the pen left/right on the drawing? (Otherwise up/down.) */
function movesHorizontally(n) {
  const isXCar = n !== 3;
  return settings.layout.swapAxes ? !isXCar : isXCar;
}

/** Where hub n must go (degrees from home, before Reverse) for the drawing point (x, y). */
function hubTarget(n, x, y) {
  const t = movesHorizontally(n) ? x : y;                      // 0..1 along this hub's direction
  const start = settings.calibration[`hub${n}Start`];
  const end = settings.calibration[`hub${n}End`];
  return Math.round(start + t * (end - start));                 // straight-line "map" from 0..1 to degrees
}

/** The opposite: hub n's last reported position as 0..1 (for the preview). */
function hubFraction(n) {
  const start = settings.calibration[`hub${n}Start`];
  const end = settings.calibration[`hub${n}End`];
  return end === start ? 0 : (axisPos(n) - start) / (end - start);
}

/** Where the pen is on the drawing, from the hubs' positions. null if not all connected. */
function penPosition() {
  if (!ALL_HUBS.every((n) => hubs[n].connected)) return null;
  const across = ALL_HUBS.filter((n) => movesHorizontally(n)).map(hubFraction);
  const down = ALL_HUBS.filter((n) => !movesHorizontally(n)).map(hubFraction);
  const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  return { x: average(across), y: average(down), down: penState === true };
}

// ===========================================================================
// 4. THE LOOP
// ===========================================================================
const plotState = {
  running: false,
  paused: false,
  stopRequested: false,
  index: -1,          // last point that was reached
  total: 0,
};
let onPlotChanged = () => {};    // app.js sets this to update the buttons and preview
let penState = null;             // true = down, false = up, null = not sure

/**
 * Plot a list of [x, y, p] points. For every point:
 *   1. pen up or down (only if it changes), wait for DONE
 *   2. send GO to all three hubs at once, wait for all three DONEs
 *   3. next point
 * At the end: pen up, go home.
 */
async function plotDrawing(points) {
  if (plotState.running) return;
  const problem = whyNotReady();
  if (problem) { log(problem, "error"); return; }
  if (points.length === 0) { log("The drawing is empty: load a sample (or draw something) first.", "error"); return; }

  Object.assign(plotState, { running: true, paused: false, stopRequested: false, index: -1, total: points.length });
  onPlotChanged();
  log(`▶ Plotting ${points.length} points`, "plot");
  const startTime = performance.now();
  penState = null;                         // don't trust the pen: send it up first
  try {
    await refreshPositions();              // the robot may have been pushed by hand
  } catch (err) {
    log(`✖ ${err.message}`, "error");
    plotState.running = false;
    onPlotChanged();
    return;
  }

  let i = 0;
  while (i < points.length && !plotState.stopRequested) {
    while (plotState.paused && !plotState.stopRequested) await sleep(100);
    if (plotState.stopRequested) break;
    const [x, y, p] = points[i];
    try {
      log(`point ${i + 1}/${points.length}  [${x}, ${y}, ${p}]  pen ${p ? "DOWN" : "up"}`, "plot");
      await setPen(i === 0 ? false : p === 1);   // always travel to the first point with the pen up
      await moveTo(x, y, p === 1);
      plotState.index = i;
      i++;
      onPlotChanged();
    } catch (err) {
      if (plotState.stopRequested) break;
      // Something went wrong (stall, timeout, a hub disconnected): stop the motors and pause.
      log(`✖ ${err.message}`, "error");
      await stopMotors();
      plotState.paused = true;
      onPlotChanged();
      log(`Paused at point ${i + 1}. Fix the problem (reconnect a hub?), then press Resume to try this point again, or Stop.`, "error");
    }
  }

  if (!plotState.stopRequested) {
    log(`Drawing finished in ${((performance.now() - startTime) / 1000).toFixed(1)} s. Pen up, going home.`, "plot");
    try { await goHome(); } catch (err) { log(`✖ ${err.message}`, "error"); }
  } else {
    log("■ Stopped", "plot");
  }
  plotState.running = false;
  plotState.paused = false;
  onPlotChanged();
}

/** Lift or lower the pen (hub 3), unless it already is. */
async function setPen(down) {
  if (penState === down) return;
  const target = down ? settings.calibration.penDown : settings.calibration.penUp;
  const answer = await hubs[3].request("PEN", [target, settings.speed.pen], 5000);
  if (answer.status === "STOPPED") throw new Error("stopped");
  if (answer.status === "STALL") {
    // Normal when a pen presses on the paper before reaching its angle: carry on.
    log(`Pen stopped at ${hubs[3].pen}° instead of ${target}° (pressing on the paper?). Carrying on.`, "warn");
  }
  penState = down;
}

/** Move the pen to drawing point (x, y) and wait until all three hubs say DONE. */
async function moveTo(x, y, drawingLine) {
  const targets = {};
  for (const n of ALL_HUBS) targets[n] = hubTarget(n, x, y);
  await moveHubs(targets, drawingLine && settings.speed.straightLines);
}

/**
 * Send GO to every hub at the same time, then wait for every answer.
 * straight = true: pick speeds so all hubs take the SAME time, so the pen
 * moves in a straight line (instead of an "L" shape).
 */
async function moveHubs(targets, straight) {
  const stale = ALL_HUBS.filter((n) => released.has(n));
  if (stale.length) await refreshPositions(stale);        // pushed by hand: ask where they are now
  const moves = ALL_HUBS.map((n) => {
    const topSpeed = n === 3 ? settings.speed.y : settings.speed.x;
    return { n, target: targets[n], topSpeed, distance: Math.abs(targets[n] - axisPos(n)) };
  });
  // How long would each motor need at top speed? The slowest one sets the time.
  const seconds = Math.max(...moves.map((m) => m.distance / m.topSpeed));
  for (const m of moves) {
    m.speed = straight && seconds > 0 ? Math.round(m.distance / seconds) : m.topSpeed;
    m.speed = Math.max(settings.speed.min, Math.min(m.topSpeed, m.speed));
  }
  const timeoutMs = 4000 + 3000 * seconds;           // generous: motors also speed up and slow down

  // All three requests go out together; Promise.all waits for all three answers.
  // sign() turns the page's direction into the hub's own motor direction.
  const answers = await Promise.all(moves.map((m) =>
    hubs[m.n].request("GO", [sign(m.n) * m.target, m.speed], timeoutMs)));

  answers.forEach((answer, k) => {
    const m = moves[k];
    if (answer.status === "STOPPED") throw new Error("stopped");
    if (answer.status === "STALL") throw new Error(`Hub ${m.n} got stuck at ${axisPos(m.n)}° on the way to ${m.target}°.`);
  });
}

/** Pen up, then every hub back to 0 (home). */
async function goHome() {
  await setPen(false);
  await moveHubs({ 1: 0, 2: 0, 3: 0 }, false);
}

function togglePause() {
  if (!plotState.running) return;
  plotState.paused = !plotState.paused;
  log(plotState.paused ? "⏸ Paused (after the current point)" : "▶ Resuming", "plot");
  onPlotChanged();
}

/** Stop button: end the drawing and stop all motors right away. */
async function stopPlot() {
  if (plotState.running) plotState.stopRequested = true;
  plotState.paused = false;
  await stopMotors();
  onPlotChanged();
}

/** Tell every connected hub to stop. Doesn't fail if one doesn't answer. */
function stopMotors() {
  return Promise.allSettled(ALL_HUBS.filter((n) => hubs[n].link).map((n) => hubs[n].request("STOP", [], 2000)));
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// ===========================================================================
// 5. CALIBRATION helpers (the Settings dialog calls these)
// ===========================================================================

/** "The plotter is at home right now": every connected hub's motors become 0. */
async function setHome() {
  const connected = ALL_HUBS.filter((n) => hubs[n].connected);
  if (connected.length === 0) throw new Error("Connect a hub first.");
  await Promise.all(connected.map((n) => hubs[n].request("ZERO")));
  for (const n of connected) released.delete(n);
  penState = null;
  log(`Home set: hub ${connected.join(", ")} now at 0°`, "info");
}

/** Which hubs a jog moves. */
function jogHubs(what) {
  if (what === "horizontal") return ALL_HUBS.filter((n) => movesHorizontally(n));
  if (what === "vertical") return ALL_HUBS.filter((n) => !movesHorizontally(n));
  if (what === "pen") return [3];
  return [Number(what.replace("hub", ""))];              // "hub1", "hub2", "hub3"
}

/**
 * Jog (drive by hand), one step of `delta` degrees. what:
 *   "horizontal"  the hub(s) that move the pen left/right  (+ = toward the RIGHT edge)
 *   "vertical"    the hub(s) that move the pen up/down     (+ = toward the BOTTOM edge)
 *   "hub1", "hub2", "hub3"   one hub alone (e.g. to square up the two X cars)
 *   "pen"         the pen motor, in its own motor degrees
 * "+" only means right/bottom once the Reverse boxes are set correctly.
 */
async function jog(what, delta) {
  const numbers = jogHubs(what);
  for (const n of numbers) if (!hubs[n].connected) throw new Error(`Hub ${n} is not connected.`);
  const stale = numbers.filter((n) => released.has(n));
  if (stale.length) await refreshPositions(stale);       // pushed by hand: ask where it is now
  if (what === "pen") {
    penState = null;
    const speed = settings.speed.pen;
    await hubs[3].request("PEN", [hubs[3].pen + delta, speed], 4000 + 3000 * Math.abs(delta) / speed);
    return;
  }
  await Promise.all(numbers.map((n) => {
    const speed = n === 3 ? settings.speed.y : settings.speed.x;
    // +delta for the page = sign(n) * delta in this hub's own motor degrees
    return hubs[n].request("GO", [hubs[n].axis + sign(n) * delta, speed], 4000 + 3000 * Math.abs(delta) / speed);
  }));
}

/** Hubs whose wheels were let go (FREE): their last known position may be wrong. */
const released = new Set();

/** Ask hubs where they are (WHERE). Default: every connected hub. */
async function refreshPositions(numbers = ALL_HUBS.filter((n) => hubs[n].connected)) {
  await Promise.all(numbers.map((n) => hubs[n].request("WHERE")));
  for (const n of numbers) released.delete(n);
}

/** Let go of the wheel motors so the robot can be pushed by hand. Any move locks them again. */
async function releaseMotors() {
  const connected = ALL_HUBS.filter((n) => hubs[n].connected);
  if (connected.length === 0) throw new Error("Connect a hub first.");
  await Promise.all(connected.map((n) => hubs[n].request("FREE")));
  for (const n of connected) released.add(n);
  log("Wheels released: push the robot by hand (the pen stays locked). Any jog or move locks them again.", "info");
}

/** Record where the pen is now as one edge of the drawing: "left", "right", "top" or "bottom". */
async function setEdge(edge) {
  const horizontal = edge === "left" || edge === "right";
  const key = edge === "left" || edge === "top" ? "Start" : "End";
  const numbers = jogHubs(horizontal ? "horizontal" : "vertical");
  for (const n of numbers) if (!hubs[n].connected) throw new Error(`Hub ${n} is not connected.`);
  await refreshPositions(numbers);                         // fresh numbers, even if pushed by hand
  for (const n of numbers) {
    settings.calibration[`hub${n}${key}`] = axisPos(n);
    log(`${edge.toUpperCase()} edge: hub ${n} at ${axisPos(n)}°`, "info");
  }
  saveSettings();
}

/** Record the pen motor's position as "up" or "down". */
async function setPenHere(which) {
  if (!hubs[3].connected) throw new Error("Hub 3 is not connected.");
  await refreshPositions([3]);
  settings.calibration[which === "up" ? "penUp" : "penDown"] = hubs[3].pen;
  log(`Pen ${which} = ${hubs[3].pen}°`, "info");
  saveSettings();
}

/** Move the pen to its calibrated "up" or "down" position. */
async function penTo(which) {
  penState = null;
  await setPen(which === "down");
}

/** Pen down, short pause, pen up. */
async function testPen() {
  penState = null;
  await setPen(true);
  await sleep(600);
  await setPen(false);
}

/** Visit the four corners with the pen UP, to check the calibration. */
function traceBorder() {
  return plotDrawing([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 0]]);
}
