# ===== handheld.py: the HAND-HELD hub =====
# Hold this hub flat, like a tray, with the light matrix facing up.
# It measures how far you tilt it (front-back and left-right) and
# broadcasts those two numbers over Bluetooth with spikecomm.
# plate.py, running on the other hub, tilts the plate to match.
#
# IMPORTANT: start this program from the hub's REPL (for example with
# `mpremote run handheld.py`), NOT with the SPIKE App's Run button.
# spikecomm cannot use Bluetooth in programs started by the app. See README.md.

from spikecomm import Beacon
from hub import motion_sensor, button, light_matrix
import time

# ---------- Settings: change these to fit how YOU hold the hub ----------

PREFIX = "!F"           # the "channel" name for our broadcasts.
                        # plate.py MUST use the same one. If other groups are in
                        # the room, each group should pick a different one (like "!K").

# We send two numbers, in whole degrees:
#   front_back is POSITIVE when you tip the FAR edge (away from you) DOWN.
#   left_right is POSITIVE when you tip the RIGHT edge DOWN.
# Run this program, tilt the hub, and watch the printed numbers.
# If they don't follow those two rules, fix them here:
SWAP_AXES = False           # True if tipping forward changes left_right instead
                            # (you are holding the hub turned 90 degrees)
FLIP_FRONT_BACK = False     # True if front_back goes NEGATIVE when you tip forward
FLIP_LEFT_RIGHT = False     # True if left_right goes NEGATIVE when you tip right

SEND_EVERY_MS = 100         # how often we read the tilt and update the broadcast
PRINT_EVERY_MS = 500        # how often we print the numbers (only seen while plugged in)

# ---------- Reading the tilt ----------


def read_tilt():
    """Return (front_back, left_right) in whole degrees, with the settings above applied."""
    yaw, pitch, roll = motion_sensor.tilt_angles()   # tenths of a degree (we ignore yaw)
    front_back = round(pitch / 10)                   # whole degrees
    left_right = round(roll / 10)
    if SWAP_AXES:
        front_back, left_right = left_right, front_back
    if FLIP_FRONT_BACK:
        front_back = -front_back
    if FLIP_LEFT_RIGHT:
        left_right = -left_right
    return front_back, left_right


# ---------- Main program ----------

beacon = Beacon(PREFIX)
light_matrix.show_image(light_matrix.IMAGE_TARGET)
print("Hand-held hub ready. Tilt me! Press the LEFT button to make the current tilt 'level'.")

# The reading that counts as "level". At first that's the hub lying flat;
# pressing the LEFT button changes it to however you are holding the hub.
level_front_back = 0
level_left_right = 0

last_print = time.ticks_ms()

while True:
    front_back, left_right = read_tilt()

    if button.pressed(button.LEFT):
        level_front_back = front_back
        level_left_right = left_right
        print("New level set:", level_front_back, level_left_right)
        light_matrix.show_image(light_matrix.IMAGE_YES)   # quick "got it" picture
        time.sleep_ms(500)
        light_matrix.show_image(light_matrix.IMAGE_TARGET)

    # How far we are from "level".
    front_back = front_back - level_front_back
    left_right = left_right - level_left_right

    # THE SENDING HALF: one line. On the air this looks like "!F12;-5".
    # (If the numbers haven't changed, spikecomm doesn't re-send, so this is cheap.)
    beacon.broadcast(front_back, left_right)

    if time.ticks_diff(time.ticks_ms(), last_print) >= PRINT_EVERY_MS:
        print("front_back:", front_back, "  left_right:", left_right)
        last_print = time.ticks_ms()

    time.sleep_ms(SEND_EVERY_MS)
