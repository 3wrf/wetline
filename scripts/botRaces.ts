/** Runs full computer races on every track and prints finish gaps, to catch bots that get stuck. */
import { cleanProfile, Room } from '../shared/src/race/room.ts';
import type { ServerMessage, Snapshot } from '../shared/src/net/protocol.ts';
import { TRACKS } from '../shared/src/track/tracks.ts';

const only = process.argv[2];
for (const d of TRACKS) if (!only || d.id === only) for (const skill of [0, 0.5, 1]) {
  let clock = 1000, snap: Snapshot | undefined;
  const room = new Room('BOTS', () => clock, 7 + skill * 10);
  room.add({ control(_: ServerMessage) {}, snapshot(s: Snapshot) { snap = s; } }, cleanProfile({ name: 'Idle', car: 'vanta-gt' }));
  room.applyConfig({ track: d.id, bots: 7, laps: 2, botSkill: skill });
  room.handle(room.hostId, { type: 'start' });
  const slow = new Map<number, number>(), worst = new Map<number, number>();
  const racers = (room as unknown as { racers: Map<number, { entrant: { name: string; car: string; bot: boolean }; progress: { finished: boolean; finishMs: number; laps: number; distance: number } }> }).racers;
  for (let t = 0; t < 260_000; t += 16) {
    clock += 16; room.tick();
    if (t > 12_000) for (const c of snap!.cars) {
      const s = Math.abs(c.vf) < 2 && !racers.get(c.id)?.progress.finished ? (slow.get(c.id) ?? 0) + 16 : 0;
      slow.set(c.id, s); worst.set(c.id, Math.max(worst.get(c.id) ?? 0, s));
    }
    if ([...racers.values()].every((r) => !r.entrant.bot || r.progress.finished)) break;
  }
  console.log(d.id, skill, [...racers].filter(([, r]) => r.entrant.bot).map(([id, r]) =>
    `${r.entrant.name}/${r.entrant.car}: ${r.progress.finished ? (r.progress.finishMs / 1000).toFixed(1) + 's' : `DNF laps ${r.progress.laps}`}${(worst.get(id) ?? 0) > 1500 ? ` stopped ${(worst.get(id)! / 1000).toFixed(1)}s` : ''}`).join(' | '));
}
