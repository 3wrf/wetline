import type { CarInput } from '@shared/vehicle/physics.ts';

const KEYS: Record<string, keyof typeof state> = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyQ: 'lookLeft', KeyE: 'lookRight', Space: 'hand', ShiftLeft: 'boost', ShiftRight: 'boost',
};
const state = { up: false, down: false, left: false, right: false, hand: false, boost: false, lookLeft: false, lookRight: false };
export type Action = 'reset' | 'camera' | 'pause' | 'music' | 'next' | 'previous';
const ACTIONS: Record<string, Action> = { KeyR: 'reset', KeyC: 'camera', Escape: 'pause', KeyM: 'music', KeyN: 'next', KeyB: 'previous' };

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
  private quietUntil = 0;
  /** Shake the gamepad, if it can. A stronger knock is never cut short by a weaker buzz. */
  rumble(strength: number, ms: number) {
    const now = performance.now();
    if (now < this.quietUntil) return;
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (!pad?.vibrationActuator) return;
    this.quietUntil = now + ms * 0.8;
    void pad.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 }).catch(() => {});
  }
  /** Turn the head: 1 left, -1 right. Q and E, or the right stick. */
  get glance() {
    const stick = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard')?.axes[2] ?? 0;
    return (state.lookLeft ? 1 : 0) - (state.lookRight ? 1 : 0) || (Math.abs(stick) > 0.3 ? -stick : 0);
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
    for (const [b, action] of [[3, 'camera'], [2, 'reset'], [9, 'pause'], [12, 'music'], [15, 'next'], [14, 'previous']] as const) {
      const down = !!pad.buttons[b]?.pressed;
      if (down && !this.padHeld.has(b)) this.onAction(action);
      if (down) this.padHeld.add(b); else this.padHeld.delete(b);
    }
  }
}
