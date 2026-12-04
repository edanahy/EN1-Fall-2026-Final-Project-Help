# XY Plotter: one web page drives three SPIKE hubs, point by point

## What this demonstrates

A web page holds a drawing as a list of `[x, y, pen]` points and sends it over Bluetooth to **three SPIKE Prime hubs**, **one point at a time**. After every point the page **waits until all three hubs answer "DONE"** before it sends the next one. Hubs 1 and 2 drive the two X cars; hub 3 drives the Y axis and lifts and lowers the pen.

This is the plumbing (connection, data structure, feedback loop, calibration). **The drawing canvas is yours to build**: the page shows a placeholder and sample drawings instead.

## How it works

```
 Chrome (laptop or Android tablet)                        three SPIKE Prime hubs
 ┌──────────────────────────────────────────┐
 │ drawing.js  drawing = [[x, y, p], ...]   │  GO;17;1830;400 ──▶  Hub 1  X car     hub_x.py
 │ plotter.js  0..1  ->  motor degrees      │  ◀── DONE;17;1829
 │             send GO to all 3 hubs,       │  GO;17;1795;393 ──▶  Hub 2  X car     hub_x.py
 │             wait for 3 x DONE, repeat    │  ◀── DONE;17;1796
 │ hublink.js  Bluetooth (or simulated hub) │  PEN;9;60;300   ──▶  Hub 3  Y + pen   hub_y.py
 │ app.js      buttons, terminal, Settings  │  ◀── DONE;9;60
 └──────────────────────────────────────────┘
```

**Architecture:** the page is **rung 1** (pure browser: no server, no install; double-clicking `index.html` works in Chrome on a laptop, and for the tablet you host it on GitHub Pages). The hubs run **rung 4** standalone programs that use the instructor's [`spikecomm`](https://github.com/edanahy/spikecomm) library (a copy of v1.2.0 is in this folder). Why `spikecomm`? LEGO's own Bluetooth connection lets a page start programs and read what they print, but it **can't send data into a running program**. `spikecomm` can, in both directions. The catch: its programs must be started from the hub's REPL over USB (see below).

### 1. The drawing (the data structure), in [drawing.js](drawing.js)

Each point is `[x, y, p]`:

| | meaning |
|---|---|
| `x` | 0 = left edge of the paper, 1 = right edge |
| `y` | 0 = top edge, 1 = bottom edge (the same way a canvas counts pixels) |
| `p` | 1 = pen **down** while moving to this point (draws), 0 = pen **up** (just travels) |

`x` and `y` are **fractions of the paper**, so the same drawing works for any canvas size and any robot size. **Your canvas must have the same shape (aspect ratio) as the paper**: Settings › Paper shape, and the placeholder on the page tells you the canvas size to use.

Functions your canvas calls (all in `drawing.js`):

| Function | What it does |
|---|---|
| `clearDrawing()` | empty the drawing |
| `addPixelPoint(px, py, canvasWidth, canvasHeight, p)` | add a point from canvas pixels |
| `addPoint(x, y, p)` | add a point in 0..1 units |
| `addStroke([[x, y], ...])` | travel to the first point, draw through the rest |
| `loadDrawing([[x, y, p], ...])` | replace the whole drawing |

`MIN_POINT_SPACING` skips points that are too close together (a stylus makes a lot of them, and every point is one stop-and-go of the robot).

### 2. The conversation with the hubs (one line of text per message)

Every command is `NAME;id;values` and every answer repeats the id: `STATUS;id;values`. The id tells the page which command is being answered.

| Page sends | Hub answers | Meaning |
|---|---|---|
| `HI;id;2` | `HELLO;id;X;axis;pen` | "You are hub 2." The hub shows **2** on its screen and says which program it runs (`X` or `Y`) |
| `GO;id;1830;400` | `DONE;id;1829` (or `STALL`, `STOPPED`) | drive to 1830 degrees from home at 400 degrees/second; answer when there |
| `PEN;id;60;300` | `DONE;id;60` | hub 3 only: move the pen motor |
| `ZERO;id` | `POS;id;0;0` | "this spot is home" |
| `WHERE;id` | `POS;id;axis;pen` | report positions |
| `STOP;id` | `OK;id` | stop now |
| `FREE;id` | `POS;id;axis;pen` | let go of the wheel motors so you can push the robot by hand (the pen stays locked); any move locks them again |
| `TEST;id` | `OK;id` | beep N times and blink the number N (to find which hub is which) |
| | `LOG;text` | free text from the hub, shown in the terminal |

### 3. One point = one trip around the loop, in `plotDrawing()` in [plotter.js](plotter.js)

1. If `p` changed, send `PEN` to hub 3 and wait for `DONE`.
2. Turn `x, y` into motor degrees for each hub (`hubTarget()`), using the calibration.
3. Send `GO` to all three hubs at once and **wait for all three `DONE`s**.
4. Next point. At the end: pen up, go home.

**Straight lines:** when drawing, the page gives each hub a speed so that all of them take the same time (`moveHubs()`). Otherwise a diagonal line would come out as an "L".

**When something goes wrong** (a car gets stuck, a hub disconnects, no answer in time), the page stops all motors and **pauses**. Fix the problem, then press **Resume** to retry that point, or **Stop**.

### 4. Calibration lives in the page

The hubs only know their wiring (ports and directions). Everything else is in **⚙ Settings › Setup & calibration**: where home is, which motor positions are the paper's edges, pen up and down angles, speeds, and paper shape. You change these by jogging the robot and pressing "Set ... here", with no need to restart the hub programs. They are saved in the browser (`localStorage`). The starting values are `DEFAULT_SETTINGS` at the top of `plotter.js`.

The top of that dialog is a **jog panel** that stays on screen while you scroll through the settings below it (the motors are locked while the programs run, so this is how you move the robot):

- **Arrow pad** ▲ ◀ ▶ ▼ moves the **pen on the paper** (whichever hubs that takes). Pick the **Step** (1, 10, 100 or 1000 motor degrees). Tap = one step; **hold = keep going** until you let go. The arrow keys work too, on a laptop.
- **One X car −/+** moves hub 1 or hub 2 alone, to square up the two cars. **Pen motor** buttons move the pen lift, and **UP / DOWN** go to the saved pen positions.
- **✋ Release wheels** lets go of the wheel motors so you can **push the robot by hand** (the pen stays locked). The next "Set … here" button, jog or plot asks the hubs where they ended up, then locks the wheels again.
- Below the jog panel, the readout shows each hub's position and where that is on the paper (x, y from 0 to 1).

Getting the directions right (step 2 in the dialog, **before** setting the edges):

- **A hub moves the wrong way** (for example the two X cars are mirrored, so ▶ drives one forward and the other backward)? Tick **Reverse** for that hub. The page then flips that hub's numbers, so "+" always means "toward the RIGHT (or BOTTOM) edge" and both X cars show the same positions. You don't need to change or restart the hub program.
- **X and Y swapped on your robot** (▶ should move the Y hub)? Tick **Swap axes**.

## What you need

- 3 LEGO SPIKE Prime hubs (SPIKE App 3 firmware) with `spikecomm.py` on each.
- Motors, as the code expects them now (change them at the top of the `.py` files to match your build):
  - hubs 1 and 2: the wheel motor on **port A** (`AXIS_MOTORS`; two wheel motors are one more line)
  - hub 3: the Y motor on **port A** (`AXIS_MOTORS`) and the pen-lift motor on **port B** (`PEN_MOTORS`)
- A computer with a USB cable and `mpremote`, to start the hub programs (every time the hubs are turned on).
- Use Chrome, Edge, or another Chromium browser (laptop, Chromebook or Android tablet).
- No accounts and no keys.

## How to run it

### A. Try it with no robot (1 minute)

1. Double-click `index.html` (Chrome).
2. Press **Simulate** on all three hub cards.
3. Load a sample, press **▶ Plot**. Watch the preview and the terminal.

Simulated hubs answer exactly like the real programs (`SimulatedLink` in `hublink.js`). You can also simulate only the hubs you haven't built yet.

### B. With the real hubs

**Once per hub:** copy `spikecomm.py` onto it (SPIKE App closed): `mpremote cp spikecomm.py :spikecomm.py`

**Every time the hubs are turned on:**

> ⚠ **Start the hub programs from the REPL over USB, NOT with the SPIKE App's Run button or the hub's program menu.** Programs started that way can't use Bluetooth, and you'll get `ImportError: spikecomm can't use Bluetooth in a program started from a program slot...`

1. **Put the plotter at home**: pen **up**, at your home corner (mark it with tape, because every number is measured from home).
2. Plug **one hub at a time** into the computer and start its program:

   | Hub | Command (same on Mac and Windows) |
   |---|---|
   | hub 1 and hub 2 (X cars) | `mpremote run hub_x.py` |
   | hub 3 (Y + pen) | `mpremote run hub_y.py` |

   When it prints `Waiting for the web page`, **unplug the USB cable**. The program keeps running, and the hub screen shows **X** (hub_x.py) or **Y** (hub_y.py) while it waits for the page. (If the command isn't found, try `python3 -m mpremote run hub_x.py` on Mac or `python -m mpremote run hub_x.py` on Windows. To stop a program, plug it back in and press Ctrl-C, or turn the hub off.)
3. **Open the page**: on a laptop, double-click `index.html`. On the tablet, open it from your own GitHub Pages site (`https://<your-name>.github.io/<your-repo>/...`).
4. **Connect**: press **Connect** on card 1 and pick a hub. The Bluetooth list shows each hub by its own name (the one it has in the SPIKE App), so renaming your hubs in the SPIKE App to something like "Plotter 1", "Plotter 2" and "Plotter 3" makes this easier. The hub you pick now shows **1** on its screen. Do the same for 2 and 3. Press **Test** on a card: that hub beeps and blinks its number. If you picked the Y hub for card 1 or 2, the card turns red: press Disconnect and pick the other one.
5. **Calibrate** (the first time, or after changing the robot): **⚙ Settings**, then follow steps 1 to 5 in the dialog, using the jog panel at the top to move the robot. In short:
   1. set home;
   2. press ▶ and ▼ and tick **Reverse** for any hub that goes the wrong way (and **Swap axes** if needed);
   3. jog the pen to the LEFT, RIGHT, TOP and BOTTOM edges, pressing each "Set ... edge here";
   4. set the pen up and down;
   5. use **Check: visit the 4 corners**.
6. Load a drawing and press **▶ Plot**.

## What to look at

- [drawing.js](drawing.js): the data structure, and the functions your canvas will call (example code at the top).
- [plotter.js](plotter.js): `plotDrawing()` (the feedback loop), `hubTarget()` (0..1 → degrees), `moveHubs()` (all three GOs at once, straight-line speeds), `DEFAULT_SETTINGS`.
- [hub_x.py](hub_x.py) / [hub_y.py](hub_y.py): the settings at the top (ports, directions), `handle()` (the commands), `check_move()` (where `DONE` is sent).
- [hublink.js](hublink.js): `Hub.request()` sends a command and waits for the answer with the same id. `SimulatedLink` is the whole hub protocol in a few lines of JavaScript.
- **The terminal**: every message to (→) and from (←) the hubs, plus the plotter's own steps. Type a command at the bottom (for example `WHERE;1` or `TEST;1`) to talk to one hub directly. In Chrome's DevTools console you can also call `hubs[2].request("WHERE")`, `plotDrawing(drawing)` and so on.

## Where to go next (make it yours)

- **Build the drawing canvas** (see the top of `drawing.js`). Give it the paper's shape, then use pointer events → `addPixelPoint(...)`.
- **A kid-friendly screen:** a big canvas and a big Plot button. Hide the hub cards, terminal and Settings behind a "grown-ups" button.
- **Faster drawings:** raise `MIN_POINT_SPACING`, or join nearly-straight runs of points into one. Fewer points means fewer stops.
- **Smoother drawings:** send the next point before the current one is done (the hub would keep a short queue).
- **Homing with a sensor:** a touch/force sensor at the home corner, and a `HOME` command in the hub programs that drives until it is pressed.
- **Keep the X cars together:** after each point, compare hub 1 and hub 2 positions and nudge the one that's behind.
- **Save and load drawings** (`localStorage`, or download the list as a file), or **pause for a colour change** between strokes.

## Left out on purpose / limitations

- **No drawing canvas** (that's your part).
- **Partly tested on real hubs** (laptop, Chrome, `file://`): three hubs connected to one page, numbering, the wrong-program check, the Test beeps (1, 2 and 3 beeps) and jogging all worked. Also tested:
  - the hub programs, in regular Python with pretend motors (commands, DONE, STALL, STOP, FREE, disconnect, two wheel motors);
  - the page with simulated hubs, in Chrome from `file://` (including real mouse and keyboard jogging) and in automated tests.
  
  Not yet confirmed on real hubs: a complete drawing, the Reverse boxes, Release wheels / `FREE`, the X and Y screen letters, and Chrome on Android.
- The `Peripheral` name (`Plotter-X`, `Plotter-Y`) does not show in Chrome's Bluetooth list (it shows each hub's own name), so the page relies on the hub's HELLO answer instead.
- **Wheels slip.** Positions are counted in wheel degrees, so the cars slowly drift, and the two X cars can drift apart (twisting the Y beam). Re-home between drawings. A rail or guide, and a homing sensor, help a lot.
- **One point at a time:** the robot stops at every point, so curves are slow and a bit jerky.
- Straight lines are close, not perfect (motors speed up and slow down a little differently).
- **Settings are saved per browser and per web address**: your laptop's `file://` copy and the tablet's GitHub Pages copy each need calibrating (or type the numbers in).
- No automatic reconnect: after a drop, press Connect again (the hub program keeps running, and the plot pauses until you Resume).

## Troubleshooting

- **`ImportError: spikecomm can't use Bluetooth...`**: the program was started with the SPIKE App's Run button or the hub menu. Use `mpremote run hub_x.py`.
- **The hub isn't in the Bluetooth list:** its program isn't running (the screen should show X or Y while it waits), it is already connected to another page or tab, or the SPIKE App is connected to it. Use Chrome, Edge, or another Chromium browser.
- **A card is red ("wrong program"):** you picked the Y hub for card 1 or 2, or an X hub for card 3. Disconnect and pick the other hub.
- **"Hub 2 got stuck..." and the plot pauses:** something is blocking that car, or it's at the end of its track. Fix it, then press **Resume**.
- **The two X cars drive in opposite directions:** tick **Reverse** for one of them (Settings, step 2), then set the edges again.
- **The drawing comes out in the wrong place, mirrored or rotated:** start the hub programs (or press Set home) with the pen at home, re-set the edges in Settings, and check **Swap axes**.
- **The pen doesn't touch the paper, or presses too hard:** Settings › Pen: jog it, then "Set pen DOWN here".
