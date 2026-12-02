# ===== plate.py: the PLATE hub =====
# Listens for the tilt that handheld.py broadcasts, and turns motors so the
# plate tilts the same way as the hand-held hub.
#
# Before you start: level the plate BY HAND. Whatever position the motors
# are in when this program starts counts as "level".
#
# IMPORTANT: start this program from the hub's REPL (for example with
# `mpremote run plate.py`), NOT with the SPIKE App's Run button.
# spikecomm cannot use Bluetooth in programs started by the app. See README.md.

from spikecomm import Scanner
from hub import port, light_matrix
import motor
import time

# ---------- Settings: change these to fit YOUR build ----------

PREFIX = "!F"           # MUST match PREFIX in handheld.py

# One line per motor: (port, which tilt it follows, direction)
#   which tilt:  "front_back" or "left_right"
#   direction:   1, or -1 if this motor tilts the plate the WRONG way
# Heavier plate? Add a second motor for an axis. A motor on the OPPOSITE side
# of the plate, facing the other way, usually needs the opposite direction, e.g.
#     (port.C, "front_back", -1),
#     (port.D, "left_right", -1),
MOTORS = [
    (port.A, "front_back", 1),
    (port.B, "left_right", 1),
]

MOTOR_DEGREES_PER_TILT = 1.0    # 1.0 = the plate copies your hand exactly. 2.0 = twice as much,
                                # 0.5 = half. Also use this to make up for gears or levers.
MAX_MOTOR_DEGREES = 30          # a motor never turns further than this from level (protects your build)
MOTOR_SPEED = 300               # degrees per second (small motors max out at 660)
MIN_MOVE_DEGREES = 2            # ignore changes smaller than this, so a shaky hand doesn't make the motors buzz
LOST_SIGNAL_MS = 1000           # nothing heard from handheld.py for this long? Go back to level.

# ---------- Setup ----------

# "Level" for each motor is wherever it is right now, when the program starts.
level_position = []
for motor_port, axis, direction in MOTORS:
    if axis != "front_back" and axis != "left_right":
        raise ValueError("MOTORS: '" + axis + "' should be \"front_back\" or \"left_right\"")
    level_position.append(motor.relative_position(motor_port))
    motor.stop(motor_port, stop=motor.HOLD)     # hold the plate level until the first tilt arrives

# Where each motor was last told to go, in degrees away from level.
target = [0] * len(MOTORS)

# ---------- Listening for the hand-held hub ----------

# The latest tilt from handheld.py. The listener below fills this in.
latest = {"front_back": 0, "left_right": 0, "time": None}


def on_tilt(values):
    # Called by spikecomm every time a broadcast is heard (about 10 times a second).
    # Keep this short: just save the numbers. The main loop does the real work.
    # values looks like [12, -5] = [front_back, left_right]
    if len(values) == 2:
        latest["front_back"] = values[0]
        latest["left_right"] = values[1]
        latest["time"] = time.ticks_ms()


# THE RECEIVING HALF: from now on, on_tilt() runs by itself whenever a broadcast arrives.
scanner = Scanner(PREFIX)
scanner.listen(on_tilt)

# ---------- Helper functions ----------


def hearing_hub():
    """True if we heard from handheld.py recently."""
    if latest["time"] is None:
        return False
    return time.ticks_diff(time.ticks_ms(), latest["time"]) < LOST_SIGNAL_MS


def limit(value, low, high):
    """Keep value between low and high."""
    return max(low, min(high, value))


def move_motor(i, degrees_from_level):
    """Start motor number i turning toward `degrees_from_level` (0 = level)."""
    motor_port = MOTORS[i][0]
    goal = level_position[i] + degrees_from_level
    degrees = goal - motor.relative_position(motor_port)
    if degrees != 0:
        # run_for_degrees starts the motor and returns right away (we don't wait).
        # If the hand moves again before this move is done, the next call takes over.
        # HOLD makes the motor push back when it stops, so the plate stays put.
        motor.run_for_degrees(motor_port, degrees, MOTOR_SPEED, stop=motor.HOLD)


# ---------- Main program ----------

print("Plate hub ready. Waiting for handheld.py ...")
light_matrix.show_image(light_matrix.IMAGE_NO)
was_hearing = False

while True:
    hearing = hearing_hub()

    # Show on the screen (and print) whenever the signal comes or goes.
    if hearing != was_hearing:
        if hearing:
            print("Hearing the hand-held hub. Tilt it!")
            light_matrix.show_image(light_matrix.IMAGE_YES)
        else:
            print("Lost the hand-held hub. Going back to level.")
            light_matrix.show_image(light_matrix.IMAGE_NO)
        was_hearing = hearing

    for i in range(len(MOTORS)):
        motor_port, axis, direction = MOTORS[i]

        if hearing:
            tilt = latest[axis]     # latest["front_back"] or latest["left_right"]
        else:
            tilt = 0                # no signal: go back to level

        # Hand tilt (degrees) -> how far this motor should turn from level.
        new_target = round(direction * tilt * MOTOR_DEGREES_PER_TILT)
        new_target = limit(new_target, -MAX_MOTOR_DEGREES, MAX_MOTOR_DEGREES)

        if abs(new_target - target[i]) >= MIN_MOVE_DEGREES:
            move_motor(i, new_target)
            target[i] = new_target

    time.sleep_ms(50)
