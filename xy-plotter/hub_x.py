# ===== hub_x.py: an X car of the XY plotter =====
# The SAME file runs on hub 1 AND hub 2 (the web page tells each one its number).
#
# The web page (index.html) is the boss. It sends this hub short text commands
# such as "GO;17;1830;400" (command number 17: drive to 1830 degrees at 400
# degrees per second) and waits for the answer "DONE;17;1829" before it moves
# on to the next point of the drawing.
#
# This hub only knows how ITS motors are wired. Everything else (where the
# paper's edges are, how fast to go, the drawing itself) lives in the web page.
#
# HOW TO RUN (more in README.md):
#   1. Put the plotter at HOME: pen up, at the corner you chose as home.
#      Wherever the motors are when this program starts counts as position 0.
#   2. Start this program from the hub's REPL over USB, for example:
#          mpremote run hub_x.py
#      NOT with the SPIKE App's Run button or the hub's program menu:
#      spikecomm can't use Bluetooth in programs started that way.
#   3. When it prints "Waiting for the web page", unplug the USB cable.
#
# Hub screen:  X = running hub_x.py, waiting for the web page
#              ? = web page connected
#              1 or 2 = your hub number (the page decides it)

from spikecomm import Peripheral, encode, decode
from hub import port, light_matrix, sound
import motor
import time

# ---------- Settings: change these to match YOUR robot ----------

# The motor(s) that turn this car's wheels, as (port, direction).
# Two wheel motors? List both. Motors that face opposite ways usually need
# opposite directions, for example:
#     AXIS_MOTORS = [(port.A, 1), (port.B, -1)]
# Check with the jog buttons in the page's Settings: if the wheels fight
# each other, flip one direction. Positions are measured on the FIRST motor.
# (Whole car drives the "wrong" way? Don't change it here: tick "Reverse"
# for this hub in the page's Settings instead. No restart needed.)
AXIS_MOTORS = [(port.A, 1)]

TOLERANCE = 3       # degrees: this close to the target counts as "arrived"
STALL_MS = 1000     # not moving (and not arrived) for this long? Stop and report a stall.
MAX_SPEED = 1000    # degrees per second, never faster (small motor max 660, medium 1110, large 1050)

ROLE = "X"          # tells the page which program this is (hub_y.py says "Y"). Leave it.

# ---------- Bluetooth: the web page connects to this hub ----------

# (The browser's Bluetooth list usually shows the hub's own name from the SPIKE
# App instead of this one, so don't rely on it: the page checks the role.)
p = Peripheral("Plotter-" + ROLE)
p.advertise()

inbox = []          # commands from the page, waiting for the main loop


def on_message(msg):
    # spikecomm runs this by itself whenever the page sends something.
    # Keep it short: just save the command. The main loop does the work.
    inbox.append(msg)


p.listen(on_message)


def reply(*values):
    """Answer the page. reply("DONE", 17, 1829) sends "DONE;17;1829"."""
    p.send(encode(*values))


def say(text):
    """Print on the USB console AND show it in the web page's terminal."""
    print(text)
    if p.is_connected:
        p.send("LOG;" + text)

# ---------- Motors ----------
# A "part" is a group of motors that move together (here: the wheels).
# The page talks in degrees measured from HOME, so each motor remembers
# where it was at home.


def make_part(motors):
    return {"motors": motors, "home": [0] * len(motors), "move": None}


axis = make_part(AXIS_MOTORS)


def set_home(part):
    """Where the motors are right now becomes position 0."""
    for i in range(len(part["motors"])):
        part["home"][i] = motor.relative_position(part["motors"][i][0])


def position(part):
    """How far from home, in degrees (measured on the first motor)."""
    motor_port, direction = part["motors"][0]
    return (motor.relative_position(motor_port) - part["home"][0]) * direction


def start_move(part, cmd_id, target, speed):
    """Start the motors toward `target` (degrees from home). Does NOT wait."""
    target = int(target)
    speed = max(10, min(MAX_SPEED, abs(int(speed))))
    for i in range(len(part["motors"])):
        motor_port, direction = part["motors"][i]
        goal = part["home"][i] + direction * target       # this motor's own goal
        degrees = goal - motor.relative_position(motor_port)
        if degrees != 0:
            # Starts the motor and returns right away. HOLD = keep pushing to stay put afterwards.
            motor.run_for_degrees(motor_port, degrees, speed, stop=motor.HOLD)
    part["move"] = {"id": cmd_id, "target": target,
                    "last_pos": position(part), "last_change": time.ticks_ms()}


def check_move(part):
    """The main loop calls this over and over: answer DONE when we arrive, STALL if stuck."""
    move = part["move"]
    if move is None:
        return
    pos = position(part)
    now = time.ticks_ms()
    if abs(pos - move["target"]) <= TOLERANCE:
        part["move"] = None
        reply("DONE", move["id"], pos)                    # <-- the feedback the page waits for
    elif abs(pos - move["last_pos"]) > 1:
        move["last_pos"] = pos                            # still moving: all good
        move["last_change"] = now
    elif time.ticks_diff(now, move["last_change"]) > STALL_MS:
        part["move"] = None
        stop_motors(part)
        reply("STALL", move["id"], pos)
        say("stuck at {} degrees, wanted {}".format(pos, move["target"]))


def stop_motors(part, how=motor.HOLD):
    """Stop the motors. HOLD = stay locked in place; COAST = let them turn freely."""
    for motor_port, direction in part["motors"]:
        motor.stop(motor_port, stop=how)


def cancel_move(part):
    """Stop, and tell the page that its move was interrupted."""
    stop_motors(part)
    if part["move"] is not None:
        reply("STOPPED", part["move"]["id"], position(part))
        part["move"] = None

# ---------- Commands from the page ----------
# Every command looks like  NAME;id;values...  and every answer repeats the id,
# so the page knows which command is being answered.

hub_number = 0      # the page tells us (HI command)


def identify():
    """TEST: beep and blink our number, so you can see which hub is which.
    (Blocks the loop for a moment, which is fine while the plotter is idle.)"""
    for i in range(max(1, hub_number)):
        sound.beep(880, 120, 100)
        light_matrix.clear()
        time.sleep_ms(200)
        light_matrix.write(str(hub_number) if hub_number else "?")
        time.sleep_ms(300)


def handle(msg):
    global hub_number
    values = decode(msg)            # "GO;17;1830;400" -> ["GO", 17, 1830, 400]
    if len(values) < 2:
        say("ignored: " + msg)
        return
    name, cmd_id = values[0], values[1]

    if name == "HI":                # HI;id;number       -> you are hub <number>
        hub_number = values[2]
        light_matrix.write(str(hub_number))
        reply("HELLO", cmd_id, ROLE, position(axis), 0)
    elif name == "GO":              # GO;id;degrees;speed -> drive there, answer DONE when there
        if axis["move"] is not None:
            cancel_move(axis)
        start_move(axis, cmd_id, values[2], values[3])
    elif name == "ZERO":            # ZERO;id            -> this spot is home (position 0)
        set_home(axis)
        reply("POS", cmd_id, 0, 0)
    elif name == "WHERE":           # WHERE;id           -> where are you?
        reply("POS", cmd_id, position(axis), 0)
    elif name == "STOP":            # STOP;id            -> stop right now
        cancel_move(axis)
        reply("OK", cmd_id)
    elif name == "FREE":            # FREE;id            -> let go of the wheels, so you can push by hand
        cancel_move(axis)
        stop_motors(axis, motor.COAST)      # the next GO locks them again
        reply("POS", cmd_id, position(axis), 0)
    elif name == "TEST":            # TEST;id            -> beep + blink
        identify()
        reply("OK", cmd_id)
    else:                           # e.g. PEN: only hub_y.py has a pen
        reply("ERR", cmd_id, "hub_x.py does not know " + str(name))

# ---------- Main loop ----------


set_home(axis)          # where we are right now = home
stop_motors(axis)       # hold still
light_matrix.write(ROLE)   # "X": this hub runs hub_x.py and waits for the page
print("hub_x.py ready. Waiting for the web page ... (you can unplug USB now)")

was_connected = False
try:
    while True:
        connected = p.is_connected
        if connected and not was_connected:
            print("Web page connected")
            light_matrix.write("?")
        elif was_connected and not connected:
            print("Web page disconnected: stopping the motors")
            stop_motors(axis)               # safety: never drive on without the page
            axis["move"] = None
            light_matrix.write(ROLE)        # back to "waiting"
        was_connected = connected

        while inbox:
            msg = inbox.pop(0)
            try:
                handle(msg)
            except Exception as e:          # a bad command must not crash the hub
                say("error doing '{}': {}".format(msg, e))

        check_move(axis)
        time.sleep_ms(10)
finally:
    # Ctrl-C (or an error) ends the loop: stop everything and stop advertising.
    stop_motors(axis)
    p.stop_advertising()
    p.disconnect()
    light_matrix.clear()
    print("Stopped")
