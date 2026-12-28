import type { CarInput } from '@shared/vehicle/physics.ts';

const KEYS: Record<string, keyof typeof state> = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  Space: 'hand', ShiftLeft: 'boost', ShiftRight: 'boost',
};
const state = { up: false, down: false, left: false, right: false, hand: false, boost: false };
export type Action = 'reset' | 'camera' | 'pause';
const ACTIONS: Record<string, Action> = { KeyR: 'reset', KeyC: 'camera', Escape: 'pause' };

/** Keyboard and gamepad, read as one set of pedals. */
export class Input {
  /** Off while menus are open, so typing a name does not steer. */
  enabled = false;
  private padHeld = new Set<number>();
  constructor(private readonly onAction: (a: Action) => void) {
    addEventListener('keydown', (e) => {
      if (!this.enabled || e.ctrlKey || e.metaKey) return;
      const k = KEYS[e.code], a = ACTIONS[e.code];
      if (k) state[k] = true;
      if (a && !e.repeat) onAction(a);
      if (k || a) e.preventDefault();
    });
    addEventListener('keyup', (e) => { const k = KEYS[e.code]; if (k) state[k] = false; });
    addEventListener('blur', () => this.clear());
  }
  clear() { for (const k of Object.keys(state) as (keyof typeof state)[]) state[k] = false; }

  read(out: CarInput) {
    out.steer = (state.left ? 1 : 0) - (state.right ? 1 : 0);
    out.throttle = state.up ? 1 : 0;
    out.brake = state.down ? 1 : 0;
    out.handbrake = state.hand;
    out.boost = state.boost;
    if (!this.enabled) { out.steer = out.throttle = out.brake = 0; out.handbrake = out.boost = false; return; }
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (!pad) return;
    const x = pad.axes[0] ?? 0, dead = 0.09, a = Math.abs(x) < dead ? 0 : ((Math.abs(x) - dead) / (1 - dead)) * Math.sign(x);
    // A gentle curve gives fine control around straight ahead.
    if (a) out.steer = -Math.sign(a) * Math.abs(a) ** 1.5;
    out.throttle = Math.max(out.throttle, pad.buttons[7]?.value ?? 0);
    out.brake = Math.max(out.brake, pad.buttons[6]?.value ?? 0);
    out.boost ||= !!pad.buttons[0]?.pressed;
    out.handbrake ||= !!pad.buttons[1]?.pressed;
    for (const [b, action] of [[3, 'camera'], [2, 'reset'], [9, 'pause']] as const) {
      const down = !!pad.buttons[b]?.pressed;
      if (down && !this.padHeld.has(b)) this.onAction(action);
      if (down) this.padHeld.add(b); else this.padHeld.delete(b);
    }
  }
}
