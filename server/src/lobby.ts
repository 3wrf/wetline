import { cleanProfile, Room, type RoomSink } from '../../shared/src/race/room.ts';
import type { Card } from '../../shared/src/career/career.ts';
import type { RoomConfig, RoomListing } from '../../shared/src/net/protocol.ts';

// No I, O, 0 or 1: codes get read out loud.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Every live room on this server. */
export class Lobby {
  private readonly rooms = new Map<string, Room>();
  constructor(private readonly now: () => number, private readonly maxRooms = 200) {}

  create(config: Partial<RoomConfig>): Room | null {
    if (this.rooms.size >= this.maxRooms) return null;
    let code: string;
    do code = Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
    while (this.rooms.has(code));
    const room = new Room(code, this.now);
    room.applyConfig(config);
    this.rooms.set(code, room);
    return room;
  }

  find(code: unknown): Room | undefined {
    return typeof code === 'string' ? this.rooms.get(code.trim().toUpperCase()) : undefined;
  }

  join(room: Room, sink: RoomSink, profile: unknown, who?: Card): number {
    return room.add(sink, cleanProfile(profile), who);
  }

  leave(room: Room, id: number) {
    room.remove(id);
    if (room.size === 0) this.rooms.delete(room.code);
  }

  list(): RoomListing[] {
    return [...this.rooms.values()].filter((r) => r.config.open).map((r) => r.listing());
  }

  all() { return [...this.rooms.values()]; }
  /** Asked to close a room: the server hangs up on everyone in it. */
  onShut: (room: Room) => void = () => {};
  shut(code: string) { const r = this.rooms.get(code); if (r) this.onShut(r); }

  tick() { for (const r of this.rooms.values()) r.tick(); }
}
