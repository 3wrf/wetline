import { PROTOCOL_VERSION } from '@shared/constants.ts';
import { decode, encodeState } from '@shared/net/codec.ts';
import type { ClientMessage, NetCar, Profile, RoomConfig, ServerMessage, Snapshot } from '@shared/net/protocol.ts';
import { Room } from '@shared/race/room.ts';

export interface TransportEvents {
  message(m: ServerMessage): void;
  snapshot(s: Snapshot): void;
  closed(reason: string): void;
}

/** The game talks to a room through this and cannot tell whether the room is local or remote. */
export interface Transport {
  readonly solo: boolean;
  /** Best estimate of the room's clock, in milliseconds. */
  now(): number;
  /** Round trip in milliseconds, 0 when local. */
  readonly rtt: number;
  send(m: ClientMessage): void;
  sendState(c: NetCar): void;
  /** Called once a frame. */
  pump(dtMs: number): void;
  close(): void;
}

/** A Room running in this page: single player with the same rules as online. Its clock stops when paused. */
export class SoloTransport implements Transport {
  readonly solo = true;
  readonly rtt = 0;
  paused = false;
  private clock = 1_000_000;
  private readonly room = new Room('SOLO', () => this.clock);
  private readonly id: number;

  constructor(events: TransportEvents, profile: Profile, config: Partial<RoomConfig>) {
    this.room.applyConfig({ ...config, open: false });
    this.id = this.room.add({ control: (m) => events.message(m), snapshot: (s) => events.snapshot(s) }, profile);
  }
  now() { return this.clock; }
  send(m: ClientMessage) { this.room.handle(this.id, m); }
  sendState(c: NetCar) { this.room.receiveState(this.id, c); }
  pump(dtMs: number) {
    if (this.paused) return;
    this.clock += dtMs;
    this.room.tick();
  }
  close() { this.room.remove(this.id); }
}

/** A Room on a server. */
export class SocketTransport implements Transport {
  readonly solo = false;
  rtt = 0;
  private offset = 0;
  private samples: { rtt: number; offset: number }[] = [];
  private pingTimer = 0;
  private closed = false;

  private constructor(private readonly ws: WebSocket) {}

  static connect(events: TransportEvents, profile: Profile): Promise<SocketTransport> {
    return new Promise((ok, fail) => {
      const url = new URL('/ws', location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      const t = new SocketTransport(ws);
      let ready = false;
      const timeout = setTimeout(() => ws.close(), 6000);
      ws.onopen = () => {
        t.send({ type: 'hello', version: PROTOCOL_VERSION, profile });
        for (let i = 0; i < 4; i++) setTimeout(() => t.ping(), i * 120);
        t.pingTimer = window.setInterval(() => t.ping(), 2000);
      };
      ws.onmessage = (e) => {
        if (e.data instanceof ArrayBuffer) {
          const m = decode(e.data);
          if (m && 'snapshot' in m) events.snapshot(m.snapshot);
          return;
        }
        const m = JSON.parse(e.data as string) as ServerMessage;
        if (m.type === 'pong') return t.onPong(m.t, m.now);
        if (m.type === 'welcome') { ready = true; clearTimeout(timeout); ok(t); return; }
        events.message(m);
      };
      ws.onclose = () => {
        clearTimeout(timeout);
        clearInterval(t.pingTimer);
        if (!ready) fail(new Error('Could not reach the race server.'));
        else if (!t.closed) events.closed('Lost connection to the race server.');
      };
    });
  }

  private ping() { this.send({ type: 'ping', t: performance.now() }); }
  private onPong(sent: number, serverNow: number) {
    const at = performance.now(), rtt = at - sent;
    this.samples.push({ rtt, offset: serverNow + rtt / 2 - at });
    if (this.samples.length > 10) this.samples.shift();
    // The fastest recent round trip has the least queueing, so the best clock estimate.
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.offset = best.offset;
    this.rtt = best.rtt;
  }
  now() { return performance.now() + this.offset; }
  send(m: ClientMessage) { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  sendState(c: NetCar) { if (this.ws.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 8192) this.ws.send(encodeState(c)); }
  pump() {}
  close() { this.closed = true; this.ws.close(); }
}
