# Finball (tilt one hub, a plate tilts to match)

## 1. What this demonstrates

You hold one SPIKE Prime hub like a tray. When you tilt it, a **plate** on a second hub tilts the same way. The hand-held hub measures its tilt with its built-in motion sensor (the IMU) and broadcasts it over Bluetooth. The plate hub turns two motors to match.

The ball, the maze, the game, and a sturdier two-motor plate are yours to add. This is just the working skeleton.

## 2. How it works

```
 HAND-HELD HUB (handheld.py)                      PLATE HUB (plate.py)
 ┌──────────────────────────┐                     ┌─────────────────────────────┐
 │ motion sensor (IMU)      │                     │ listens for the tilt        │
 │   tilt_angles()          │                     │        │                    │
 │        │                 │  Beacon.broadcast() │        ▼                    │
 │        ▼                 │  "!F12;-5"  ~~~~~~► │ motor A  ← front_back (12)  │
 │ front_back, left_right   │      Bluetooth      │ motor B  ← left_right (-5)  │
 │ (whole degrees)          │   ~10 times/second  │                             │
 └──────────────────────────┘                     └─────────────────────────────┘
                                                      Scanner.listen()
```

**Architecture rung 4:** standalone code that runs on the hubs themselves. There is no web page, server, or extra install on the computer, other than a tool to copy files onto the hubs and start them.

**Why spikecomm Beacon mode?** A Beacon is a one-way broadcast with no pairing. The receiver always gets the *latest* value, which is exactly what we want for a tilt: we only care where the hand is *now*, not every in-between reading.

**The message** is two whole numbers. This "agreement" between the two programs is what lets you check each hub on its own:

| Position | Name | Meaning |
|---|---|---|
| `[0]` | `front_back` | degrees of tilt. **Positive = the far edge (away from you) is tipped DOWN** |
| `[1]` | `left_right` | degrees of tilt. **Positive = the right edge is tipped DOWN** |

On the air it looks like `!F12;-5` (12° forward, 5° to the left). spikecomm packs and unpacks it for you.

**How the plate follows:** each motor's position when `plate.py` starts counts as **level**. When a new tilt arrives, the motor turns to *level + tilt* degrees (times a scale you can change), and **holds** there.

## 3. What you need

- **Two LEGO SPIKE Prime hubs** (SPIKE App 3 firmware), both with **`spikecomm` installed** (`import spikecomm` must work on each).
- **Hand-held hub:** nothing plugged in. Just the hub.
- **Plate hub:** a flat plate that can tilt two ways. A motor in port **A** tilts it front-back, a motor in port **B** tilts it left-right. (Ports and directions are set in `plate.py`, see section 5.)
- A computer with Python 3 and `mpremote` (`pip install mpremote`) and a USB cable.

**Installing spikecomm on a hub** (skip if already done): close the SPIKE App, plug in one hub, then
`mpremote cp spikecomm.py :spikecomm.py`. The file is in this folder. Repeat for the other hub. Full details are in the [spikecomm README](https://github.com/edanahy/spikecomm).

## 4. How to run it

> ### ⚠ Start these programs from the REPL, NOT the SPIKE App's Run button
> spikecomm can't use Bluetooth in programs that the hub starts itself (the app's Run button or the hub's program menu). You will get `ImportError: spikecomm can't use Bluetooth in a program started from a program slot...`. Use `mpremote run` as shown below.

1. **Level the plate by hand.** Whatever position the motors are in when `plate.py` starts counts as "level".
2. Close the SPIKE App. Plug **both** hubs into the computer and turn them on.
3. Find each hub's USB port:
   ```
   mpremote connect list
   ```
   | | macOS / Linux | Windows |
   |---|---|---|
   | Port looks like | `/dev/cu.usbmodem1234` | `COM5` |
4. Open **two terminal windows** (one per hub), `cd` into this `finball` folder in each, and run:

   | | Terminal 1 (hand-held hub) | Terminal 2 (plate hub) |
   |---|---|---|
   | macOS / Linux | `mpremote connect /dev/cu.usbmodemAAAA run handheld.py` | `mpremote connect /dev/cu.usbmodemBBBB run plate.py` |
   | Windows | `mpremote connect COM5 run handheld.py` | `mpremote connect COM6 run plate.py` |

   (Use your own port names from step 3. If only one hub is plugged in, you can leave out `connect ...`.)
5. The plate hub's screen changes from ✗ to ✓ when it hears the hand-held hub.
6. **Unplug the hand-held hub.** Its program keeps running on battery. Hold it flat, light matrix up, and tilt it. The plate follows.
7. To stop: plug the hub back in, click in its terminal and press **Ctrl-C**. When you're done with a hub, press **Ctrl-D** at its `>>>` prompt (or restart it) so the SPIKE App works normally again.

The two hubs can be started in either order.

**On the hand-held hub, press the LEFT button** to make "however I'm holding it right now" count as level. Handy if holding it perfectly flat is uncomfortable.

## 5. Getting the directions right (do this first!)

Every build is different, so expect to flip a direction or two. Check the two hubs **one at a time**:

**Step 1: the hand-held hub (`handheld.py`).** Run it while it's still plugged in and watch the numbers it prints. Hold it flat, light matrix up.
- Tip the far edge down. `front_back` should go **up** (positive).
- Tip the right edge down. `left_right` should go **up** (positive).
- If tipping forward changes `left_right` instead, set `SWAP_AXES = True` (you're holding the hub turned 90°). Then fix any number that goes the wrong way with `FLIP_FRONT_BACK` / `FLIP_LEFT_RIGHT`.

**Step 2: the plate (`plate.py`).** Stand behind the plate, facing the same way you face when holding the hand-held hub.
- Tip the hand-held hub forward. The plate's **far edge should go down**. Tip it right, and the plate's right edge should go down.
- If the **wrong motor** moves, swap `"front_back"` and `"left_right"` in the `MOTORS` list.
- If the right motor moves the **wrong way**, change that motor's `1` to `-1`.

**Adding a second motor to an axis (for a heavier plate):** add one line to `MOTORS`, e.g. `(port.C, "front_back", -1),`. Both motors of a pair get the same target at the same moment, so they move together. ⚠ If one of them goes the wrong way, the two motors **fight each other** and can break your build. Test the new motor with its connection to the plate loosened first, and make sure the plate is level (both motors relaxed) when you start.

## 6. What to look at

- **`handheld.py`, `read_tilt()`:** how `motion_sensor.tilt_angles()` becomes two numbers in degrees, and where the swap/flip settings are applied.
- **`handheld.py`, `beacon.broadcast(front_back, left_right)`:** *this one line is the "sending" half of spikecomm.*
- **`plate.py`, the `MOTORS` list and settings at the top:** ports, directions, scale, limits. Most changes happen here.
- **`plate.py`, `on_tilt()` and `scanner.listen(on_tilt)`:** the "receiving" half. The function is called automatically whenever a broadcast is heard. It just saves the numbers.
- **`plate.py`, bottom loop:** hand tilt → `new_target` → `move_motor()`. Note the three safety ideas: **limit** (never past `MAX_MOTOR_DEGREES`), **ignore tiny changes** (`MIN_MOVE_DEGREES`), and **go back to level if the signal is lost** (`LOST_SIGNAL_MS`).

## 7. Where to go next (make it yours)

- **Tune the feel:** `MOTOR_DEGREES_PER_TILT` (bigger = more sensitive), `MOTOR_SPEED`, `MAX_MOTOR_DEGREES`. If you have gears or a lever between the motor and the plate, this scale is how you correct for it.
- **Build the game:** a ball, walls, holes, a start and a goal. Add a color or distance sensor on the plate hub to notice when the ball reaches the goal, and play a sound (`from hub import sound`).
- **Two motors per axis** for a heavier plate (see section 5).
- **Bubble level display:** light up one pixel on the hand-held hub's 5×5 screen that moves as you tilt (`light_matrix.set_pixel(x, y, 100)`).
- **Smoother motion:** instead of "go to this angle", try a *proportional controller*: `motor.run(port, speed)` with `speed = K * (target - current_position)`, updated every 20 ms. Compare how the two feel.
- **Game modes:** reverse the controls for a "hard mode", or add a button on the hand-held hub that sends a third number (e.g. "launch!").

## 8. Left out on purpose / limitations

- **Beacon = latest value only, about 10 updates a second.** Plenty for a tilting plate. Very fast hand flicks are smoothed out.
- **Tilt is measured relative to gravity, held flat.** If you hold the hub on its side or upside down, the numbers get strange. Hold it light-matrix-up. (To hold it a different way, `motion_sensor.set_yaw_face()` in the SPIKE docs may help. We haven't tried it.)
- **Level = where the motors were at start.** If the plate is crooked when you start `plate.py`, it stays crooked. There is no automatic leveling.
- No ball, no game, no score, no sounds.
- **Classroom note:** the Beacon `PREFIX` (`"!F"`) is the "channel". If several groups run this in the same room, one hand-held hub would steer everyone's plates! Each group should pick a different prefix (in **both** files), like `"!K"`, `"!M"`. Don't pick two where one starts with the other (like `"!F"` and `"!F1"`).

**Test status: Not yet tested on hardware.** The code was checked on a computer with pretend ("mock") hubs: the tilt numbers, swap/flip settings, LEFT-button leveling, motor directions, the speed/limit/ignore-tiny-changes settings, a two-motor pair, and "lost signal → back to level" all behaved as designed. The parts it is built from are tested on real hubs: Beacon/Scanner and `tilt_angles()` in spikecomm's `tilt_arrow` example, and `run_for_degrees` in the `wack-a-pirate` project. Not yet confirmed on a real hub:
- **which way pitch and roll count as positive** (that's why the `FLIP_` settings exist),
- **that a new `run_for_degrees` cleanly takes over from one that's still moving** (the plate is re-aimed up to 10 times a second),
- `button.pressed(button.LEFT)` and `motor.stop(..., stop=motor.HOLD)` (taken from the SPIKE 3 docs).

## 9. Troubleshooting

- **`ImportError: spikecomm can't use Bluetooth...`**: you started the program with the SPIKE App's Run button. Use `mpremote run` (section 4).
- **`ImportError: no module named 'spikecomm'`**: spikecomm isn't on that hub. Install it (section 3).
- **The plate screen stays ✗ (no signal):** make sure `PREFIX` is identical in both files, that both programs printed their "ready" message, and that you started them with `mpremote run`. To see what spikecomm is doing, change `Beacon(PREFIX)` to `Beacon(PREFIX, verbose=True)` and `Scanner(PREFIX)` to `Scanner(PREFIX, verbose=True)`.
- **The plate tilts the wrong way, or the wrong motor moves:** follow section 5, one hub at a time.
- **The plate is jerky or buzzes:** raise `MIN_MOVE_DEGREES` (e.g. to 3 or 4) or lower `MOTOR_SPEED`. If it moves in little jumps instead of smoothly, that's the motor being re-aimed while it is still moving. Try the "smoother motion" idea in section 7.
- **`mpremote` can't connect / port busy:** close the SPIKE App and any other serial programs. On Windows PowerShell, if `mpremote` isn't found, try `python -m mpremote ...`.
