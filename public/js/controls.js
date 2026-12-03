// Local input for whichever seat this device holds. The rein grip and the
// brake lever move immediately; the value goes to the server at most 20 times
// a second, and only when it changes.

const SEND_GAP_MS = 50;
const canVibrate = typeof navigator !== "undefined" && "vibrate" in navigator;

export class Controls {
  constructor({ send, track, thumb, ropes, pedal, onBrakeStart }) {
    this.sendFn = send;
    this.track = track;
    this.thumb = thumb;
    this.ropes = ropes;
    this.pedal = pedal;
    this.onBrakeStart = onBrakeStart;
    this.seat = "spectator";
    this.enabled = false;
    this.r = 0;
    this.b = 0;
    this.keys = new Set();
    this.dragging = false;
    this.dragR = 0;
    this.pressing = false;
    this.keyBrake = false;
    this.wasHeld = false;
    this.buzzAt = 0;
    this.usedKeys = false;
    this.keyUsed = { reins: false, brake: false }; // has this seat's own key been pressed yet?
    this.side = 0; // which side of centre the rein grip was on, for the haptic tick
    this.last = { r: 0, b: 0, at: 0 };
    this.painted = { r: NaN, b: NaN, h: 0 };
    this.bind();
  }

  setSeat(seat) {
    if (seat === this.seat) return;
    this.seat = seat;
    this.r = 0;
    this.b = 0;
    this.last = { r: 0, b: 0, at: 0 };
    this.painted.r = NaN;
    this.paint();
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) {
      this.keys.clear();
      this.dragging = false;
      this.pressing = false;
      this.keyBrake = false;
    }
  }

  get held() {
    return this.enabled && (this.pressing || this.keyBrake);
  }

  bind() {
    const typing = (e) => e.target.closest?.("input, textarea, select, dialog[open]") || document.querySelector("dialog[open]");
    addEventListener("keydown", (e) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.code;
      if (["KeyW", "KeyS", "ArrowUp", "ArrowDown"].includes(k)) {
        this.keys.add(k);
        this.usedKeys = true;
        if (this.seat === "reins" && this.enabled) this.keyUsed.reins = true;
        e.preventDefault();
      } else if (k === "Space") {
        this.keyBrake = true;
        this.usedKeys = true;
        if (this.seat === "brake" && this.enabled) this.keyUsed.brake = true;
        e.preventDefault();
      }
    });
    addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
      if (e.code === "Space") this.keyBrake = false;
    });
    addEventListener("blur", () => {
      this.keys.clear();
      this.keyBrake = false;
      this.pressing = false;
      this.dragging = false;
    });

    // Rein grip: drag vertically anywhere on the track, springs back on release.
    const fromPointer = (e) => {
      const rect = this.track.getBoundingClientRect();
      const half = rect.height / 2 - 30;
      return Math.max(-1, Math.min(1, -(e.clientY - (rect.top + rect.height / 2)) / half));
    };
    this.track.addEventListener("pointerdown", (e) => {
      this.track.setPointerCapture(e.pointerId);
      this.dragging = true;
      this.dragR = fromPointer(e);
      e.preventDefault();
    });
    this.track.addEventListener("pointermove", (e) => {
      if (this.dragging) this.dragR = fromPointer(e);
    });
    const endDrag = () => { this.dragging = false; };
    this.track.addEventListener("pointerup", endDrag);
    this.track.addEventListener("pointercancel", endDrag);
    this.track.addEventListener("lostpointercapture", endDrag);
    this.track.addEventListener("keydown", (e) => {
      if (e.code === "ArrowUp" || e.code === "ArrowDown") e.preventDefault();
    });

    // Brake lever: press and hold; pressure builds over a quarter second.
    this.pedal.addEventListener("pointerdown", (e) => {
      this.pedal.setPointerCapture(e.pointerId);
      this.pressing = true;
      e.preventDefault();
    });
    const release = () => { this.pressing = false; };
    this.pedal.addEventListener("pointerup", release);
    this.pedal.addEventListener("pointercancel", release);
    this.pedal.addEventListener("lostpointercapture", release);
    this.pedal.addEventListener("contextmenu", (e) => e.preventDefault());
    this.pedal.addEventListener("keydown", (e) => {
      if (e.code === "Enter") { this.pressing = true; e.preventDefault(); }
    });
    this.pedal.addEventListener("keyup", (e) => {
      if (e.code === "Enter") this.pressing = false;
    });
  }

  /** Advance by dt seconds: ramp values, repaint, maybe send. */
  update(dt) {
    const active = this.enabled;
    if (this.seat === "reins") {
      if (this.dragging && active) {
        this.r = this.dragR;
        // a small tick under the thumb each time the grip passes the middle
        const side = this.r > 0.08 ? 1 : this.r < -0.08 ? -1 : 0;
        if (side !== this.side) {
          if (side === 0 && canVibrate) navigator.vibrate(8);
          this.side = side;
        }
      } else {
        const up = this.keys.has("KeyW") || this.keys.has("ArrowUp");
        const down = this.keys.has("KeyS") || this.keys.has("ArrowDown");
        const target = active ? (up ? 1 : 0) - (down ? 1 : 0) : 0;
        const rate = target === 0 ? 7 : 5; // springs back a touch faster than it pulls
        this.r = approach(this.r, target, rate * dt);
      }
    } else if (this.seat === "brake") {
      const held = this.held;
      this.b = approach(this.b, held ? 1 : 0, (held ? 4 : 8) * dt);
      if (held && !this.wasHeld) {
        this.onBrakeStart?.();
        if (canVibrate) navigator.vibrate(18);
        this.buzzAt = performance.now();
      } else if (held && canVibrate && performance.now() - this.buzzAt > 150) {
        // a low rumble while the runners scrape
        navigator.vibrate(9);
        this.buzzAt = performance.now();
      }
      this.wasHeld = held;
    }
    this.paint();
    this.maybeSend();
  }

  maybeSend() {
    if (!this.enabled || this.seat === "spectator") return;
    const now = performance.now();
    if (now - this.last.at < SEND_GAP_MS) return;
    const key = this.seat === "reins" ? "r" : "b";
    const v = Math.round(this[key] * 100) / 100;
    const prev = this.last[key];
    if (v === prev) return;
    if (Math.abs(v - prev) < 0.04 && v !== 0 && Math.abs(v) !== 1) return;
    this.last[key] = v;
    this.last.at = now;
    this.sendFn({ type: "in", [key]: v });
  }

  paint() {
    if (this.seat === "reins") this.paintReins();
    if (this.seat === "brake" && this.b !== this.painted.b) {
      this.painted.b = this.b;
      this.pedal.style.setProperty("--press", this.b.toFixed(3));
      this.pedal.setAttribute("aria-pressed", this.b > 0.05 ? "true" : "false");
    }
  }

  paintReins() {
    const w = this.track.clientWidth;
    const h = this.track.clientHeight;
    if (!w || (this.r === this.painted.r && h === this.painted.h)) return;
    this.painted.r = this.r;
    this.painted.h = h;
    const half = h / 2 - 30;
    const y = -this.r * half;
    this.thumb.style.setProperty("--rein-y", `${y.toFixed(1)}px`);
    // climbing pulls the grip narrow; diving lets it go wide
    this.thumb.style.setProperty("--rein-sx", (1 - Math.max(0, this.r) * 0.06).toFixed(3));
    this.track.setAttribute("aria-valuenow", this.r.toFixed(2));
    this.track.toggleAttribute("data-taut", this.r > 0.3);
    const gw = this.thumb.offsetWidth || 112;
    const cy = h / 2 + y;
    const top = -26;
    const slack = 26 * (1 - Math.max(0, this.r)) + 10 * Math.max(0, -this.r);
    const [a, b] = this.ropes;
    const c = this.thumb.offsetLeft + gw / 2; // the grip may sit off-centre
    const ax = c - Math.min(40, w * 0.18);
    const bx = c + Math.min(40, w * 0.18);
    const lx = c - gw / 2 - 2;
    const rx = c + gw / 2 + 2;
    a.setAttribute("d", `M${ax} ${top} Q${(ax + lx) / 2 - slack} ${(top + cy) / 2} ${lx} ${cy}`);
    b.setAttribute("d", `M${bx} ${top} Q${(bx + rx) / 2 + slack} ${(top + cy) / 2} ${rx} ${cy}`);
  }
}

function approach(v, target, step) {
  if (v < target) return Math.min(target, v + step);
  if (v > target) return Math.max(target, v - step);
  return v;
}
