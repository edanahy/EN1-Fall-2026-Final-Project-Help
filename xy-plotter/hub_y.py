# ===== hub_y.py: the Y hub of the XY plotter (hub 3: Y axis + pen lift) =====
#
# Same idea as hub_x.py (read that one first), plus a second "part": the pen.
#   GO;id;degrees;speed    moves along the Y axis   -> DONE;id;position
#   PEN;id;degrees;speed   moves the pen motor      -> DONE;id;pen position
# The page decides which pen angle means "up" and which means "down"
# (Settings > Pen), so this file only needs to know the ports.
#
# HOW TO RUN (more in README.md):
#   1. Put the plotter at HOME with the PEN UP. Wherever the motors are when
#      this program starts counts as position 0 (axis AND pen).
#   2. Start it from the hub's REPL over USB:   mpremote run hub_y.py
#      NOT with the SPIKE App's Run button (spikecomm can't use Bluetooth then).
#   3. When it prints "Waiting for the web page", unplug the USB cable.
#
# Hub screen:  Y = running hub_y.py, waiting for the web page
#              ? = web page connected
#              3 = your hub number (the page decides it)

from spikecomm import Peripheral, encode, decode
from hub import port, light_matrix, sound
import motor
import time

# ---------- Settings: change these to match YOUR robot ----------

# The motor(s) that move this hub along the Y axis, as (port, direction).
# Two motors? List both, e.g. [(port.A, 1), (port.C, -1)]. See hub_x.py.
# (Moves the "wrong" way? Tick "Reverse" for hub 3 in the page's Settings instead.)
AXIS_MOTORS = [(port.A, 1)]

# The motor(s) that lift and lower the pen.
PEN_MOTORS = [(port.B, 1)]

TOLERANCE = 3       # degrees: this close to the target counts as "arrived"
STALL_MS = 1000     # not moving (and not arrived) for this long? Stop and report a stall.
                    # (The pen often "stalls" when it presses on the paper: the page allows that.)
MAX_SPEED = 1000    # degrees per second, never faster

ROLE = "Y"          # tells the page which program this is. Leave it.

# ---------- Bluetooth: the web page connects to this hub ----------

# (The browser's Bluetooth list usually shows the hub's own name instead.)
p = Peripheral("Plotter-" + ROLE)
p.advertise()

inbox = []          # commands from the page, waiting for the main loop


def on_message(msg):
    # Runs by itself whenever the page sends something. Keep it short.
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

# ---------- Motors (same functions as hub_x.py) ----------


def make_part(motors):
    return {"motors": motors, "home": [0] * len(motors), "move": None}


axis = make_part(AXIS_MOTORS)
pen = make_part(PEN_MOTORS)
PARTS = [axis, pen]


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
        goal = part["home"][i] + direction * target
        degrees = goal - motor.relative_position(motor_port)
        if degrees != 0:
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
        reply("DONE", move["id"], pos)
    elif abs(pos - move["last_pos"]) > 1:
        move["last_pos"] = pos
        move["last_change"] = now
    elif time.ticks_diff(now, move["last_change"]) > STALL_MS:
        part["move"] = None
        stop_motors(part)
        reply("STALL", move["id"], pos)
        say("{} stuck at {} degrees, wanted {}".format(
            "pen" if part is pen else "Y axis", pos, move["target"]))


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

hub_number = 0      # the page tells us (HI command)


def identify():
    """TEST: beep and blink our number, so you can see which hub is which."""
    for i in range(max(1, hub_number)):
        sound.beep(880, 120, 100)
        light_matrix.clear()
        time.sleep_ms(200)
        light_matrix.write(str(hub_number) if hub_number else "?")
        time.sleep_ms(300)


def handle(msg):
    global hub_number
    values = decode(msg)            # "PEN;18;60;300" -> ["PEN", 18, 60, 300]
    if len(values) < 2:
        say("ignored: " + msg)
        return
    name, cmd_id = values[0], values[1]

    if name == "HI":                # HI;id;number        -> you are hub <number>
        hub_number = values[2]
        light_matrix.write(str(hub_number))
        reply("HELLO", cmd_id, ROLE, position(axis), position(pen))
    elif name == "GO":              # GO;id;degrees;speed  -> move along Y
        if axis["move"] is not None:
            cancel_move(axis)
        start_move(axis, cmd_id, values[2], values[3])
    elif name == "PEN":             # PEN;id;degrees;speed -> move the pen motor
        if pen["move"] is not None:
            cancel_move(pen)
        start_move(pen, cmd_id, values[2], values[3])
    elif name == "ZERO":            # ZERO;id             -> this spot is home (axis AND pen)
        set_home(axis)
        set_home(pen)
        reply("POS", cmd_id, 0, 0)
    elif name == "WHERE":           # WHERE;id            -> where are you?
        reply("POS", cmd_id, position(axis), position(pen))
    elif name == "STOP":            # STOP;id             -> stop everything now
        for part in PARTS:
            cancel_move(part)
        reply("OK", cmd_id)
    elif name == "FREE":            # FREE;id             -> let go of the Y wheels (push by hand)
        cancel_move(axis)
        stop_motors(axis, motor.COAST)      # the pen stays locked, so it can't drop
        reply("POS", cmd_id, position(axis), position(pen))
    elif name == "TEST":            # TEST;id             -> beep + blink
        identify()
        reply("OK", cmd_id)
    else:
        reply("ERR", cmd_id, "hub_y.py does not know " + str(name))

# ---------- Main loop ----------


for part in PARTS:
    set_home(part)      # where we are right now = home (pen should be UP)
    stop_motors(part)   # hold still
light_matrix.write(ROLE)   # "Y": this hub runs hub_y.py and waits for the page
print("hub_y.py ready. Waiting for the web page ... (you can unplug USB now)")

was_connected = False
try:
    while True:
        connected = p.is_connected
        if connected and not was_connected:
            print("Web page connected")
            light_matrix.write("?")
        elif was_connected and not connected:
            print("Web page disconnected: stopping the motors")
            for part in PARTS:              # safety: never move on without the page
                stop_motors(part)
                part["move"] = None
            light_matrix.write(ROLE)        # back to "waiting"
        was_connected = connected

        while inbox:
            msg = inbox.pop(0)
            try:
                handle(msg)
            except Exception as e:
                say("error doing '{}': {}".format(msg, e))

        for part in PARTS:
            check_move(part)
        time.sleep_ms(10)
finally:
    for part in PARTS:
        stop_motors(part)
    p.stop_advertising()
    p.disconnect()
    light_matrix.clear()
    print("Stopped")
