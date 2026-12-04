/* ============================================================================
 * drawing.js: THE DRAWING (the data structure) and the functions to fill it.
 *
 * A drawing is a list of points. Each point is [x, y, p]:
 *
 *     x  0 = left edge of the paper,  1 = right edge      (0.5 = the middle)
 *     y  0 = top edge of the paper,   1 = bottom edge     (same way a canvas counts pixels)
 *     p  1 = pen DOWN while moving to this point (draws a line)
 *        0 = pen UP while moving to this point (just travels there)
 *
 * Example: a single line across the middle of the paper
 *     [[0.1, 0.5, 0],     travel (pen up) to the left end
 *      [0.9, 0.5, 1]]     draw (pen down) to the right end
 *
 * x and y are FRACTIONS of the paper, not pixels or motor degrees. That way the
 * same drawing works for any canvas size and any robot size: the page turns
 * them into motor degrees later (plotter.js), using the calibration.
 * Your canvas must have the SAME SHAPE (aspect ratio) as the paper, or the
 * drawing gets stretched. Settings > Paper shape.
 *
 * ---- Hooking up YOUR drawing canvas (the part you build) ----
 *
 *     canvas.addEventListener("pointerdown", (e) => {
 *       penIsDown = true;
 *       addPixelPoint(e.offsetX, e.offsetY, canvas.clientWidth, canvas.clientHeight, 0);  // travel here
 *     });
 *     canvas.addEventListener("pointermove", (e) => {
 *       if (penIsDown) addPixelPoint(e.offsetX, e.offsetY, canvas.clientWidth, canvas.clientHeight, 1);  // draw
 *     });
 *     canvas.addEventListener("pointerup", () => { penIsDown = false; });
 *
 *     clearButton.onclick = () => clearDrawing();
 *
 * (Use clientWidth/clientHeight, the size the canvas is SHOWN at, because
 * offsetX/offsetY are measured in shown pixels too.)
 * ========================================================================== */
"use strict";

let drawing = [];                 // <-- the data structure: [[x, y, p], [x, y, p], ...]

// Points closer than this to the previous one are skipped while drawing (pen down).
// A stylus makes a LOT of points; every point is one stop-and-go of the robot.
// Bigger = fewer points = faster plotting but less detail. (0.005 = half a percent of the paper)
const MIN_POINT_SPACING = 0.005;

let onDrawingChanged = () => {};  // app.js sets this to redraw the preview

/** Empty the drawing. */
function clearDrawing() {
  drawing.length = 0;
  onDrawingChanged();
}

/**
 * Add one point. x, y from 0 to 1 (values outside are pulled back onto the paper).
 * p: 1 = draw a line to this point, 0 = travel here with the pen up.
 */
function addPoint(x, y, p) {
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const point = [round4(clamp01(x)), round4(clamp01(y)), p ? 1 : 0];
  const last = drawing[drawing.length - 1];
  if (last && point[2] === 1 && Math.hypot(point[0] - last[0], point[1] - last[1]) < MIN_POINT_SPACING) {
    return;                       // too close to the last point: skip it
  }
  drawing.push(point);
  onDrawingChanged();
}

/** Same as addPoint, but from canvas pixels: (px, py) on a canvas that is width x height. */
function addPixelPoint(px, py, width, height, p) {
  addPoint(px / width, py / height, p);
}

/** Add a whole stroke: a list of [x, y]. Travels to the first point, then draws through the rest. */
function addStroke(xyList) {
  xyList.forEach(([x, y], i) => addPoint(x, y, i === 0 ? 0 : 1));
}

/** Replace the whole drawing with a list of [x, y, p] points. */
function loadDrawing(points) {
  drawing = points.map(([x, y, p]) => [x, y, p]);
  onDrawingChanged();
}

function round4(v) { return Math.round(v * 10000) / 10000; }

// ---------------------------------------------------------------------------
// Sample drawings (instead of a drawing canvas). Each one is drawn on a square
// and then fitted into the middle of the paper, so a circle stays a circle.
// `aspect` = paper width / paper height.
// ---------------------------------------------------------------------------
const SAMPLE_DRAWINGS = {
  "Square": (aspect) => fitSquare([
    [0.1, 0.1, 0], [0.9, 0.1, 1], [0.9, 0.9, 1], [0.1, 0.9, 1], [0.1, 0.1, 1],
  ], aspect),

  "House": (aspect) => fitSquare([
    [0.2, 0.45, 0], [0.8, 0.45, 1], [0.8, 0.9, 1], [0.2, 0.9, 1], [0.2, 0.45, 1],   // walls
    [0.5, 0.15, 1], [0.8, 0.45, 1],                                                  // roof
    [0.44, 0.9, 0], [0.44, 0.7, 1], [0.56, 0.7, 1], [0.56, 0.9, 1],                  // door (pen up to get there)
    [0.28, 0.55, 0], [0.38, 0.55, 1], [0.38, 0.65, 1], [0.28, 0.65, 1], [0.28, 0.55, 1], // window
  ], aspect),

  "Smiley": (aspect) => fitSquare([
    ...circle(0.5, 0.5, 0.4, 0, 360, 32),       // face
    ...circle(0.36, 0.38, 0.05, 0, 360, 8),     // left eye
    ...circle(0.64, 0.38, 0.05, 0, 360, 8),     // right eye
    ...circle(0.5, 0.5, 0.25, 20, 160, 10),     // smile (y points down, so 20..160 degrees is the bottom)
  ], aspect),
};

/** Points around a circle (or part of one): travel to the start, then draw. */
function circle(cx, cy, r, fromDeg, toDeg, steps) {
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const a = (fromDeg + (toDeg - fromDeg) * i / steps) * Math.PI / 180;
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a), i === 0 ? 0 : 1]);
  }
  return points;
}

/** Squeeze a drawing made on a square into the middle of a paper of shape `aspect`. */
function fitSquare(points, aspect) {
  return points.map(([x, y, p]) => aspect >= 1
    ? [round4(0.5 + (x - 0.5) / aspect), round4(y), p]      // wide paper: narrow it
    : [round4(x), round4(0.5 + (y - 0.5) * aspect), p]);    // tall paper: shorten it
}
