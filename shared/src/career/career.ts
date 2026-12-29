import { clamp } from '../math.ts';
import type { Build } from '../vehicle/build.ts';
import type { Profile, RoomConfig } from '../net/protocol.ts';

/** Levels, prize money and what they show. Pure rules, used by the server to pay out and by the menus to explain. */
export const MAX_LEVEL = 100;
/** Experience needed to climb from `level` to the next one. */
export const stepXp = (level: number) => 100 + 16 * (level - 1);
/** Experience at which `level` begins. */
export const levelXp = (level: number) => { const n = clamp(Math.floor(level), 1, MAX_LEVEL) - 1; return 100 * n + 8 * n * (n - 1); };
export const MAX_XP = levelXp(MAX_LEVEL);
export function levelOf(xp: number) {
  let n = 1;
  while (n < MAX_LEVEL && xp >= levelXp(n + 1)) n++;
  return n;
}
/** Level, and how far along it: 0 to 1. */
export function climb(xp: number) {
  const level = levelOf(xp), into = xp - levelXp(level), need = level === MAX_LEVEL ? 0 : stepXp(level);
  return { level, into: need ? into : 0, need, share: need ? into / need : 1 };
}

/** The frame round a driver's picture. A new one every ten levels. */
export const FRAMES = [
  { level: 1, id: 'plain', name: 'No frame' }, { level: 10, id: 'bronze', name: 'Bronze' }, { level: 20, id: 'silver', name: 'Silver' }, { level: 30, id: 'gold', name: 'Gold' },
  { level: 40, id: 'platinum', name: 'Platinum' }, { level: 50, id: 'emerald', name: 'Emerald' }, { level: 60, id: 'sapphire', name: 'Sapphire' }, { level: 70, id: 'amethyst', name: 'Amethyst' },
  { level: 80, id: 'ruby', name: 'Ruby' }, { level: 90, id: 'obsidian', name: 'Obsidian' }, { level: 100, id: 'inferno', name: 'Inferno' },
] as const;
export type FrameId = (typeof FRAMES)[number]['id'];
export const frameOf = (level: number) => FRAMES[clamp(Math.floor(level / 10), 0, FRAMES.length - 1)]!;

export interface Reward { xp: number; money: number }
/** What a finished race pays. Longer races, tougher rivals and real opponents pay more. */
export function reward(r: { place: number; field: number; humans: number; laps: number; lapM: number; botSkill: number }): Reward {
  const length = clamp((r.laps * r.lapM) / 9000, 0.3, 2.5), beaten = r.field > 1 ? (r.field - r.place) / (r.field - 1) : 0;
  const win = r.place === 1 && r.field > 1 ? Math.min(1, (r.field - 1) / 3) : 0;
  const k = length * (r.humans > 1 ? 1.5 : 0.8 + 0.4 * clamp(r.botSkill, 0, 1));
  return { xp: Math.round(k * (40 + 110 * beaten + 40 * win)), money: Math.round((k * (250 + 750 * beaten + 500 * win)) / 10) * 10 };
}

/** Pictures a driver can pick without uploading one. Drawn by the client. */
export const EMBLEMS = ['helmet', 'tyre', 'flag', 'peak', 'bolt', 'shield', 'piston', 'wolf'] as const;
export type Emblem = (typeof EMBLEMS)[number];
export interface Look { emblem: Emblem; color: string }
export const DEFAULT_LOOK: Look = { emblem: 'helmet', color: '#2a4a5c' };

/** What others see beside a driver's name. */
export interface Card { id: string; name: string; level: number; look: Look; /** Changes whenever the uploaded picture does; 0 without one. */ photo: number }
export type Showcase = Pick<Profile, 'car' | 'build'>;
/** A driver's public page. */
export interface PublicPage extends Card { xp: number; races: number; wins: number; podiums: number; onlineWins: number; playMs: number; since: number; showcase: (Showcase | null)[] }
/** What the signed-in driver knows about themself. */
export interface Me extends PublicPage { /** Only the owner is told where their page is. */ office?: string; money: number; garage: { at: number; car: string; builds: Record<string, unknown> } | null }
export interface Notice { id: string; at: number; title: string; text: string }
/** A friend, or someone who may become one. `here` is empty while they are away. */
export interface Friend extends Card { here: string; seen: number; room: { code: string; track: string; full: boolean; racing: boolean } | null }
export interface Invite { id: string; from: Card; code: string; track: string }
/** Friends, people who asked to be one, people this driver asked, and rooms they were called to. */
export interface Circle { friends: Friend[]; asks: Card[]; sent: Card[]; invites: Invite[] }
export const MAX_FRIENDS = 100;
export const SHOWCASE_SLOTS = 3;
export const NAME_RULE = /^[\p{L}\p{N}_-]{3,16}$/u;
export const PASSWORD_MIN = 6;
export const FEEDBACK_KINDS = { bug: 'Something is broken', change: 'Something to change', idea: 'Something to add' } as const;
export type FeedbackKind = keyof typeof FEEDBACK_KINDS;
/** A solo race the server has agreed to pay for when it ends. */
export type SoloRace = Pick<RoomConfig, 'track' | 'laps' | 'bots' | 'botSkill'>;

/** Cars that will be sold for prize money, shown as a black shape for now. Names and shapes are our own. */
export const EXCLUSIVES: readonly { id: string; name: string; price: number; base: string; neon: string; shape: Partial<Build>; blurb: string }[] = [
  { id: 'halvard-v12', name: 'Halvard V12', price: 85_000, base: 'vanta-gt', neon: '#ff3b30', shape: { wing: 'none', front: 'splitter', rear: 'race' }, blurb: 'A long-nosed grand tourer with twelve cylinders. Built to cross a country before dinner.' },
  { id: 'nocturne-e', name: 'Nocturne E', price: 120_000, base: 'solace-e', neon: '#2fd6ff', shape: { wing: 'duck', skirts: 'race' }, blurb: 'Electric, silent and very quick off the line. Made for the night circuits.' },
  { id: 'corvane-r', name: 'Corvane R', price: 160_000, base: 'halcyon-s', neon: '#8dff3a', shape: { wing: 'gt', front: 'race', top: 'scoop' }, blurb: 'A track car with number plates. Stiff, loud, and planted at speed.' },
  { id: 'solvane-one', name: 'Solvane One', price: 250_000, base: 'zephyr-lm', neon: '#b45cff', shape: { wing: 'gt', front: 'race', bonnet: 'louvres' }, blurb: 'The fastest thing we have drawn so far. Only for drivers who have earned it.' },
];
