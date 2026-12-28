import type { NetCar, Snapshot } from './protocol.ts';

// Car state is sent dozens of times a second, so it travels as packed binary.
// Everything else is JSON, which is easier to read and extend.
const TAG_STATE = 1, TAG_SNAPSHOT = 2;
const CAR_BYTES = 30;

function writeCar(v: DataView, o: number, c: NetCar, now: number) {
  v.setUint8(o, c.id);
  v.setUint16(o + 1, Math.max(0, Math.min(65535, Math.round(now - c.t))));
  v.setFloat32(o + 3, c.x);
  v.setFloat32(o + 7, c.z);
  v.setInt16(o + 11, Math.round((c.yaw / Math.PI) * 32767));
  v.setInt16(o + 13, q(c.vf, 200));
  v.setInt16(o + 15, q(c.vl, 200));
  v.setInt16(o + 17, q(c.yawRate, 3000));
  v.setInt8(o + 19, Math.max(-127, Math.min(127, Math.round(c.steer * 127))));
  v.setUint8(o + 20, Math.max(0, Math.min(255, Math.round(c.slip * 255))));
  v.setUint8(o + 21, c.flags);
  v.setFloat64(o + 22, c.distance);
}
const q = (x: number, scale: number) => Math.max(-32767, Math.min(32767, Math.round(x * scale)));

function readCar(v: DataView, o: number, now: number): NetCar {
  return {
    id: v.getUint8(o),
    t: now - v.getUint16(o + 1),
    x: v.getFloat32(o + 3),
    z: v.getFloat32(o + 7),
    yaw: (v.getInt16(o + 11) / 32767) * Math.PI,
    vf: v.getInt16(o + 13) / 200,
    vl: v.getInt16(o + 15) / 200,
    yawRate: v.getInt16(o + 17) / 3000,
    steer: v.getInt8(o + 19) / 127,
    slip: v.getUint8(o + 20) / 255,
    flags: v.getUint8(o + 21),
    distance: v.getFloat64(o + 22),
  };
}

/** Client to server: just this player's car. */
export function encodeState(c: NetCar): ArrayBuffer {
  const buf = new ArrayBuffer(9 + CAR_BYTES), v = new DataView(buf);
  v.setUint8(0, TAG_STATE);
  v.setFloat64(1, c.t);
  writeCar(v, 9, c, c.t);
  return buf;
}

export function encodeSnapshot(s: Snapshot): ArrayBuffer {
  const buf = new ArrayBuffer(10 + s.cars.length * CAR_BYTES), v = new DataView(buf);
  v.setUint8(0, TAG_SNAPSHOT);
  v.setFloat64(1, s.now);
  v.setUint8(9, s.cars.length);
  s.cars.forEach((c, i) => writeCar(v, 10 + i * CAR_BYTES, c, s.now));
  return buf;
}

/** Returns null for anything malformed: this parses untrusted bytes. */
export function decode(buf: ArrayBuffer): { state: NetCar } | { snapshot: Snapshot } | null {
  if (buf.byteLength < 10) return null;
  const v = new DataView(buf);
  const now = v.getFloat64(1);
  if (!Number.isFinite(now)) return null;
  if (v.getUint8(0) === TAG_STATE && buf.byteLength === 9 + CAR_BYTES) return { state: readCar(v, 9, now) };
  if (v.getUint8(0) === TAG_SNAPSHOT) {
    const n = v.getUint8(9);
    if (buf.byteLength !== 10 + n * CAR_BYTES) return null;
    return { snapshot: { now, cars: Array.from({ length: n }, (_, i) => readCar(v, 10 + i * CAR_BYTES, now)) } };
  }
  return null;
}
