/* ============================================================================
 * hublink.js: talking to ONE hub.
 *
 *   BluetoothLink  a real hub running hub_x.py / hub_y.py (spikecomm Peripheral)
 *   SimulatedLink  a pretend hub in the page that answers exactly like the real one
 *   Hub            what the rest of the page uses: hub.request("GO", [1830, 400])
 *                  sends "GO;17;1830;400" and waits for the answer with id 17
 *
 * Every command is   NAME;id;values...   and every answer is   STATUS;id;values...
 *   HI;id;number      -> HELLO;id;role;axis;pen     (role is "X" or "Y")
 *   GO;id;deg;speed   -> DONE;id;axis   or STALL;id;axis   or STOPPED;id;axis
 *   PEN;id;deg;speed  -> DONE;id;pen    or STALL;id;pen    or STOPPED;id;pen   (hub 3 only)
 *   ZERO;id           -> POS;id;0;0     (this spot is home)
 *   WHERE;id          -> POS;id;axis;pen
 *   STOP;id           -> OK;id
 *   FREE;id           -> POS;id;axis;pen  (wheel motors let go: push the robot by hand)
 *   TEST;id           -> OK;id          (hub beeps and blinks its number)
 * Positions are the hub's own motor degrees from home. (The page flips them
 * for hubs marked "Reverse" in Settings; see axisPos() in plotter.js.)
 *   anything wrong    -> ERR;id;text
 * The hub can also send  LOG;text  at any time (shown in the terminal).
 * ========================================================================== */
"use strict";

// spikecomm's Peripheral is a "Nordic UART Service" (NUS): a common way to send
// lines of text over Bluetooth LE. These IDs come from spikecomm's README.
const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_TO_HUB  = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";   // page writes here
const NUS_TO_PAGE = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";   // hub's answers arrive here

const SIM_SPEEDUP  = 3;    // simulated hubs move this many times faster than real ones
const SIM_DELAY_MS = 30;   // pretend Bluetooth delay for simulated hubs

// ---------------------------------------------------------------------------
// A real hub over Web Bluetooth (same steps as spikecomm's examples/web_drive/simple.html)
// ---------------------------------------------------------------------------
class BluetoothLink {
  constructor() {
    this.device = null;
    this.toHub = null;
    this.partial = "";                    // text received but not yet a whole line
    this.decoder = new TextDecoder();
    this.writes = Promise.resolve();      // Bluetooth allows one write at a time
    this.onLine = () => {};               // set by Hub
    this.onDisconnect = () => {};         // set by Hub
  }

  get name() { return (this.device && this.device.name) || "hub"; }

  /** Opens the browser's Bluetooth picker. Must start from a button click. */
  async connect() {
    if (!navigator.bluetooth) throw new Error("This browser has no Web Bluetooth. Use Chrome or Edge.");
    this.device = await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS_SERVICE] }] });
    this.device.addEventListener("gattserverdisconnected", () => this.onDisconnect());
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(NUS_SERVICE);
    const toPage = await service.getCharacteristic(NUS_TO_PAGE);
    toPage.addEventListener("characteristicvaluechanged", (e) => this._onData(e.target.value));
    await toPage.startNotifications();
    this.toHub = await service.getCharacteristic(NUS_TO_HUB);
  }

  // A message can arrive in several pieces: collect text until a "\n".
  _onData(value) {
    this.partial += this.decoder.decode(value, { stream: true });
    const lines = this.partial.split("\n");
    this.partial = lines.pop();
    for (const line of lines) if (line.trim()) this.onLine(line.trim());
  }

  /** Send one line. Writes of at most 20 bytes, one after another (spikecomm's rule). */
  send(text) {
    const bytes = new TextEncoder().encode(text + "\n");
    const job = this.writes.then(async () => {
      for (let i = 0; i < bytes.length; i += 20) {
        await this.toHub.writeValueWithResponse(bytes.slice(i, i + 20));
      }
    });
    this.writes = job.catch(() => {});    // one failed write must not block the next ones
    return job;
  }

  disconnect() {
    if (this.device && this.device.gatt.connected) this.device.gatt.disconnect();
  }
}

// ---------------------------------------------------------------------------
// A pretend hub. It follows the same commands as hub_x.py / hub_y.py, so you
// can build and test the page before the robot exists (or with only some hubs).
// ---------------------------------------------------------------------------
class SimulatedLink {
  constructor(role) {
    this.role = role;                                     // "X" or "Y"
    this.name = "simulated " + role + " hub";
    this.parts = { axis: { pos: 0, move: null }, pen: { pos: 0, move: null } };
    this.number = 0;
    this.timer = null;
    this.onLine = () => {};
    this.onDisconnect = () => {};
  }

  async connect() {
    let last = performance.now();
    this.timer = setInterval(() => {                     // move the pretend motors
      const now = performance.now();
      this._tick((now - last) / 1000);
      last = now;
    }, 20);
  }

  send(text) {
    setTimeout(() => this._handle(text), SIM_DELAY_MS);
    return Promise.resolve();
  }

  disconnect() {
    clearInterval(this.timer);
    this.onDisconnect();
  }

  _reply(...values) { setTimeout(() => this.onLine(values.join(";")), SIM_DELAY_MS); }

  _handle(text) {
    const [name, id, a, b] = text.trim().split(";");
    const axis = this.parts.axis, pen = this.parts.pen;
    const startMove = (part) => {
      if (part.move) this._reply("STOPPED", part.move.id, Math.round(part.pos));
      part.move = { id, target: Number(a), speed: Math.max(10, Math.abs(Number(b))) };
    };
    if (name === "HI") { this.number = Number(a); this._reply("HELLO", id, this.role, Math.round(axis.pos), Math.round(pen.pos)); }
    else if (name === "GO") startMove(axis);
    else if (name === "PEN" && this.role === "Y") startMove(pen);
    else if (name === "ZERO") { axis.pos = 0; pen.pos = 0; this._reply("POS", id, 0, 0); }
    else if (name === "WHERE") this._reply("POS", id, Math.round(axis.pos), Math.round(pen.pos));
    else if (name === "FREE") {                         // nobody can push a pretend robot, but answer like the real one
      if (axis.move) this._reply("STOPPED", axis.move.id, Math.round(axis.pos));
      axis.move = null;
      this._reply("POS", id, Math.round(axis.pos), Math.round(pen.pos));
    }
    else if (name === "STOP") {
      for (const part of [axis, pen]) {
        if (part.move) this._reply("STOPPED", part.move.id, Math.round(part.pos));
        part.move = null;
      }
      this._reply("OK", id);
    }
    else if (name === "TEST") { this._reply("LOG", `beep x${this.number || 1} (simulated)`); this._reply("OK", id); }
    else this._reply("ERR", id, `simulated ${this.role} hub does not know ${name}`);
  }

  _tick(seconds) {
    for (const part of Object.values(this.parts)) {
      const m = part.move;
      if (!m) continue;
      const step = m.speed * SIM_SPEEDUP * seconds;
      const left = m.target - part.pos;
      if (Math.abs(left) <= step) {
        part.pos = m.target;
        part.move = null;
        this._reply("DONE", m.id, Math.round(part.pos));
      } else {
        part.pos += Math.sign(left) * step;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Hub: the page's view of hub 1, 2 or 3
// ---------------------------------------------------------------------------
class Hub {
  constructor(number, expectedRole) {
    this.number = number;               // 1, 2 or 3 (decided by which Connect button you used)
    this.expectedRole = expectedRole;   // "X" (hub_x.py) or "Y" (hub_y.py)
    this.link = null;
    this.simulated = false;
    this.role = null;                   // what the hub says it is (from HELLO)
    this.axis = 0;                      // last reported positions, degrees from home
    this.pen = 0;
    this.nextId = 1;
    this.waiting = new Map();           // id -> the request waiting for that answer
    this.onChange = () => {};           // app.js redraws the card when something changes
  }

  /** Connected, and the hub has said hello. */
  get connected() { return !!this.link && this.role !== null; }
  get rightProgram() { return this.role === this.expectedRole; }

  /** simulated = false opens the Bluetooth picker (call from a click!). */
  async connect(simulated) {
    if (this.link) this.disconnect();
    const link = simulated ? new SimulatedLink(this.expectedRole) : new BluetoothLink();
    link.onLine = (line) => this._onLine(line);
    link.onDisconnect = () => this._lost(link);
    await link.connect();
    this.link = link;
    this.simulated = simulated;
    log(`Hub ${this.number}: connected to ${link.name}. Saying hi...`, "info");
    await this.request("HI", [this.number]);          // the hub shows our number and says HELLO
    if (!this.rightProgram) {
      log(`Hub ${this.number} should run ${this.expectedRole === "Y" ? "hub_y.py" : "hub_x.py"}, ` +
          `but this hub says it is "${this.role}". Disconnect and pick the other hub.`, "error");
    }
    this.onChange();
  }

  disconnect() { if (this.link) this.link.disconnect(); }

  /** Send a raw line (the terminal's command box uses this too). */
  send(text) {
    if (!this.link) return Promise.reject(new Error(`Hub ${this.number} is not connected`));
    log(`→ hub ${this.number}  ${text}`, "sent");
    return this.link.send(text);
  }

  /**
   * Send a command and wait for its answer. Resolves with { status, values }:
   * status is "DONE", "STALL", "STOPPED", "OK", "POS" or "HELLO".
   * Rejects if the hub answers ERR, disconnects, or takes longer than timeoutMs.
   */
  request(name, values = [], timeoutMs = 5000) {
    const id = this.nextId;
    this.nextId = (this.nextId % 9999) + 1;
    const text = [name, id, ...values].join(";");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`Hub ${this.number} did not answer "${text}" within ${(timeoutMs / 1000).toFixed(1)} s`));
      }, timeoutMs);
      this.waiting.set(id, { name, resolve, reject, timer });
      this.send(text).catch((err) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        reject(err);
      });
    });
  }

  _onLine(line) {
    const parts = line.split(";");
    const status = parts[0];
    if (status === "LOG") {                            // free text from the hub program
      log(`  hub ${this.number} says: ${parts.slice(1).join(";")}`, "hub");
      return;
    }
    log(`← hub ${this.number}  ${line}`, "received");
    const id = Number(parts[1]);
    const w = this.waiting.get(id);

    // Remember positions from every answer.
    if (status === "HELLO") {
      this.role = parts[2];
      this.axis = Number(parts[3]);
      this.pen = Number(parts[4]) || 0;
    } else if (status === "POS") {
      this.axis = Number(parts[2]);
      this.pen = Number(parts[3]) || 0;
    } else if (status === "DONE" || status === "STALL" || status === "STOPPED") {
      if (w && w.name === "PEN") this.pen = Number(parts[2]);
      else if (w) this.axis = Number(parts[2]);
    }

    if (w) {
      clearTimeout(w.timer);
      this.waiting.delete(id);
      if (status === "ERR") w.reject(new Error(`Hub ${this.number}: ${parts.slice(2).join(";")}`));
      else w.resolve({ status, values: parts.slice(2) });
    }
    this.onChange();
  }

  _lost(link) {
    if (link !== this.link) return;                    // an old connection
    this.link = null;
    this.role = null;
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new Error(`Hub ${this.number} disconnected`));
    }
    this.waiting.clear();
    log(`Hub ${this.number} disconnected`, "error");
    this.onChange();
  }
}
