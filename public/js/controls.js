// Local input for whichever seat this device holds. The handle and pedal move
// immediately; the value goes to the server at most 20 times a second, and
// only when it changes.

const SEND_GAP_MS = 50;

export class Controls {
  constructor({ send, track, thumb, pedal, pedalPlate }) {
    this.sendFn = send;
    this.track = track;
    this.thumb = thumb;
    this.pedal = pedal;
    this.pedalPlate = pedalPlate;
    this.seat = "spectator";
    this.enabled = false;
    this.r = 0;
    this.b = 0;
    this.keys = new Set();
    this.dragging = false;
    this.dragR = 0;
    this.pressing = false;
    this.keyBrake = false;
    this.last = { r: 0, b: 0, at: 0 };
    this.bind();
  }

  setSeat(seat) {
    if (seat === this.seat) return;
    this.seat = seat;
    this.r = 0;
    this.b = 0;
    this.last = { r: 0, b: 0, at: 0 };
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

  bind() {
    const typing = (e) => e.target.closest?.("input, textarea, select, dialog[open]") || document.querySelector("dialog[open]");
    addEventListener("keydown", (e) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.code;
      if (["KeyW", "KeyS", "ArrowUp", "ArrowDown"].includes(k)) {
        this.keys.add(k);
        e.preventDefault();
      } else if (k === "Space") {
        this.keyBrake = true;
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

    // Rein handle: drag vertically, springs back to the middle on release.
    const fromPointer = (e) => {
      const rect = this.track.getBoundingClientRect();
      const half = rect.height / 2 - 22;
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

    // Pedal: press and hold; pressure builds over 250 ms.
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
      } else {
        const up = this.keys.has("KeyW") || this.keys.has("ArrowUp");
        const down = this.keys.has("KeyS") || this.keys.has("ArrowDown");
        const target = active ? (up ? 1 : 0) - (down ? 1 : 0) : 0;
        const rate = target === 0 ? 7 : 5; // springs back a touch faster than it pulls
        this.r = approach(this.r, target, rate * dt);
      }
    } else if (this.seat === "brake") {
      const held = active && (this.pressing || this.keyBrake);
      this.b = approach(this.b, held ? 1 : 0, (held ? 4 : 8) * dt);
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
    const half = this.track.clientHeight / 2 - 22;
    this.thumb.style.setProperty("--rein-y", `${(-this.r * half).toFixed(1)}px`);
    this.track.setAttribute("aria-valuenow", this.r.toFixed(2));
    this.pedal.style.setProperty("--press", this.b.toFixed(3));
    this.pedal.setAttribute("aria-pressed", this.b > 0.05 ? "true" : "false");
  }
}

function approach(v, target, step) {
  if (v < target) return Math.min(target, v + step);
  if (v > target) return Math.max(target, v - step);
  return v;
}
