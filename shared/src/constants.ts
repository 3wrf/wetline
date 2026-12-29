export const PROTOCOL_VERSION = 3;
export const PHYSICS_HZ = 120;
export const PHYSICS_DT = 1 / PHYSICS_HZ;
/** How often a client reports its own car. */
export const CLIENT_SEND_HZ = 30;
/** How often a room broadcasts every car. */
export const SNAPSHOT_HZ = 30;
export const MAX_PLAYERS = 8;
export const COUNTDOWN_MS = 4000;
/** After the winner finishes, the rest have this long to cross the line. */
export const FINISH_GRACE_MS = 60_000;
export const GRAVITY = 9.81;
