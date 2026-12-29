import { climb, EMBLEMS, FEEDBACK_KINDS, FRAMES, frameOf, MAX_LEVEL, PASSWORD_MIN, type FeedbackKind, type Look, type Notice, type PublicPage, type Showcase } from '@shared/career/career.ts';
import { getCar, GIFT, PAINTS } from '@shared/vehicle/cars.ts';
import type { Account } from '../net/account.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';
import { emblem, face } from './face.ts';

export const count = (n: number) => Math.round(n).toLocaleString('en');
export const carPicture = (id: string) => h('img', { className: 'car', src: `./cars/pictures/${id}.webp`, alt: '', draggable: false });
export const hours = (ms: number) => { const m = Math.floor(ms / 60_000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
export const progress = (xp: number) => { const c = climb(xp); return h('div', { className: 'climb' }, h('span', { className: 'bar' }, h('i', { style: `transform:scaleX(${c.share.toFixed(3)})` })), h('span', null, c.need ? `${count(c.into)} / ${count(c.need)} XP` : 'Highest level')); };

/** What a dialog needs from the app: draw again, go away, say something. */
export interface Host { redraw(): void; close(): void; say(text: string): void; account: Account }
export type Dialog = () => HTMLElement;
const message = (e: unknown) => (e as Error).message;

/** Log in, or make an account. `why` names what brought them here. */
export function loginDialog(host: Host, why: string, done?: () => void): Dialog {
  let how: 'login' | 'signup' = 'signup', name = '', password = '', wrong = '', busy = false;
  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    busy = true; wrong = ''; host.redraw();
    try { await host.account.enter(how, name, password); host.close(); done?.(); } catch (x) { wrong = message(x); busy = false; host.redraw(); }
  };
  const tab = (k: typeof how, text: string) => h('button', { type: 'button', aria: { pressed: String(how === k) }, onclick: () => { how = k; wrong = ''; host.redraw(); } }, text);
  return () => h('section', { className: 'panel ask login' },
    h('h2', null, how === 'signup' ? 'Join and get a car' : 'Welcome back'),
    why && h('p', null, why),
    how === 'signup' && h('div', { className: 'gift' }, carPicture(GIFT), h('div', null, h('b', null, 'Free car'), h('span', null, getCar(GIFT).name))),
    how === 'signup' && h('ul', { className: 'gains' }, h('li', null, icon('online'), 'Online'), h('li', null, icon('ride'), 'Free ride'), h('li', null, icon('level'), 'Levels'), h('li', null, icon('coin'), 'Money')),
    h('div', { className: 'seg', role: 'group', aria: { label: 'New or returning' } }, tab('signup', 'New here'), tab('login', 'I have an account')),
    h('form', { onsubmit: (e: Event) => void submit(e) },
      h('label', null, h('span', null, 'Username'), h('input', { name: 'username', autocomplete: 'username', maxLength: 16, spellcheck: false, required: true, value: name, oninput: (e) => { name = (e.target as HTMLInputElement).value; } })),
      h('label', null, h('span', null, 'Password'), h('input', { name: 'password', type: 'password', autocomplete: how === 'signup' ? 'new-password' : 'current-password', maxLength: 100, required: true, value: password, oninput: (e) => { password = (e.target as HTMLInputElement).value; } })),
      h('p', { className: 'hint' }, how === 'signup' ? `${PASSWORD_MIN} characters or more. No email needed.` : 'Forgot it? Write to us under "Having an issue?" with your username.'),
      h('p', { className: 'wrong', role: 'alert' }, wrong),
      h('div', { className: 'row' }, h('button', { className: 'go', type: 'submit', disabled: busy }, busy ? 'One moment' : how === 'signup' ? 'Create account' : 'Log in'), h('button', { type: 'button', className: 'plain', onclick: () => host.close() }, 'No thanks, later'))));
}

export function feedbackDialog(host: Host, where: () => string): Dialog {
  let kind: FeedbackKind = 'bug', text = '', wrong = '', busy = false, sent = false;
  const send = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    busy = true; wrong = ''; host.redraw();
    try { await host.account.feedback(kind, text, where()); sent = true; } catch (x) { wrong = message(x); }
    busy = false; host.redraw();
  };
  return () => sent
    ? h('section', { className: 'panel ask' }, h('h2', null, 'Thank you'), h('p', null, 'Your message has arrived. You will get a note here once it has been read.'), h('div', { className: 'row' }, h('button', { className: 'go', onclick: () => host.close() }, 'Done')))
    : h('section', { className: 'panel ask' }, h('h2', null, 'Having an issue?'),
      h('form', { onsubmit: (e: Event) => void send(e) },
        h('div', { className: 'seg', role: 'group', aria: { label: 'About' } }, ...Object.entries(FEEDBACK_KINDS).map(([k, t]) => h('button', { type: 'button', aria: { pressed: String(k === kind) }, onclick: () => { kind = k as FeedbackKind; host.redraw(); } }, t))),
        h('textarea', { rows: 6, maxLength: 2000, required: true, placeholder: 'Write here', value: text, aria: { label: 'Your message' }, oninput: (e) => { text = (e.target as HTMLTextAreaElement).value; } }),
        h('p', { className: 'hint' }, 'Your car, track and picture settings are sent along.'),
        h('p', { className: 'wrong', role: 'alert' }, wrong),
        h('div', { className: 'row' }, h('button', { className: 'go', type: 'submit', disabled: busy }, busy ? 'Sending' : 'Send'), h('button', { type: 'button', className: 'plain', onclick: () => host.close() }, 'Cancel'))));
}

export const noticeDialog = (host: Host, list: Notice[]): Dialog => () => h('section', { className: 'panel ask' }, h('h2', null, list.length === 1 ? list[0]!.title : 'While you were away'),
  // The welcome gift is better seen than read about.
  list.some((n) => n.title.startsWith(getCar(GIFT).name)) && h('div', { className: 'gift' }, carPicture(GIFT), h('div', null, h('b', null, 'Free car'), h('span', null, 'In your garage'))),
  ...list.map((n) => h('article', null, list.length > 1 && h('b', null, n.title), h('p', null, n.text))),
  h('div', { className: 'row' }, h('button', { className: 'go', onclick: () => { host.account.seen(list.map((n) => n.id)); host.close(); } }, 'Got it')));

/** Choose an emblem and colour, or a picture from this computer. */
export function pictureDialog(host: Host): Dialog {
  const me = host.account.me!;
  let look: Look = { ...me.look }, picture: string | null | undefined, wrong = '';
  const choose = () => {
    const i = h('input', { type: 'file', accept: 'image/*' });
    i.onchange = async () => { const f = i.files?.[0]; if (!f) return; try { picture = await shrink(f); wrong = ''; } catch { wrong = 'That file is not a picture we can open.'; } host.redraw(); };
    i.click();
  };
  const save = async () => { try { await host.account.dress({ look, ...(picture !== undefined && { picture }) }); host.close(); } catch (e) { wrong = message(e); host.redraw(); } };
  return () => {
    const photo = picture === undefined ? me.photo : picture ? 1 : 0, f = face({ ...me, look, photo }, 7);
    if (picture) f.querySelector('img')!.src = picture;
    return h('section', { className: 'panel ask picture' }, h('h2', null, 'Your picture'), f,
      h('div', { className: 'emblems', role: 'group', aria: { label: 'Emblem' } }, ...EMBLEMS.map((e) => h('button', { type: 'button', title: e, style: `background:${look.color}`, aria: { label: e, pressed: String(!photo && e === look.emblem) }, onclick: () => { look = { ...look, emblem: e }; picture = null; host.redraw(); } }, emblem(e, look.color)))),
      h('div', { className: 'paints', role: 'group', aria: { label: 'Background' } }, ...['#2a4a5c', ...PAINTS].map((c) => h('button', { type: 'button', style: `background:${c}`, title: c, aria: { label: `Background ${c}`, pressed: String(c === look.color) }, onclick: () => { look = { ...look, color: c }; host.redraw(); } })), h('input', { type: 'color', value: look.color, aria: { label: 'Any colour' }, onchange: (e) => { look = { ...look, color: (e.target as HTMLInputElement).value }; host.redraw(); } })),
      h('p', { className: 'wrong', role: 'alert' }, wrong),
      h('div', { className: 'row' }, h('button', { className: 'go', onclick: () => void save() }, 'Save'), h('button', { onclick: choose }, 'Use my own picture'), h('button', { className: 'plain', onclick: () => host.close() }, 'Cancel')));
  };
}
/** Crop to a square and shrink before it leaves this computer. */
async function shrink(f: File) {
  const b = await createImageBitmap(f), s = Math.min(b.width, b.height), c = h('canvas', { width: 192, height: 192 }), g = c.getContext('2d')!;
  g.fillStyle = '#14181b'; g.fillRect(0, 0, 192, 192); g.imageSmoothingQuality = 'high';
  g.drawImage(b, (b.width - s) / 2, (b.height - s) / 2, s, s, 0, 0, 192, 192);
  b.close();
  return c.toDataURL('image/jpeg', 0.86);
}

export function passwordDialog(host: Host): Dialog {
  let old = '', next = '', wrong = '';
  const save = async (e: Event) => { e.preventDefault(); try { await host.account.password(old, next); host.close(); host.say('Password changed. Other devices have been logged out.'); } catch (x) { wrong = message(x); host.redraw(); } };
  return () => h('section', { className: 'panel ask' }, h('h2', null, 'Change password'), h('form', { onsubmit: (e: Event) => void save(e) },
    h('label', null, h('span', null, 'Current password'), h('input', { type: 'password', autocomplete: 'current-password', required: true, value: old, oninput: (e) => { old = (e.target as HTMLInputElement).value; } })),
    h('label', null, h('span', null, 'New password'), h('input', { type: 'password', autocomplete: 'new-password', required: true, value: next, oninput: (e) => { next = (e.target as HTMLInputElement).value; } })),
    h('p', { className: 'wrong', role: 'alert' }, wrong),
    h('div', { className: 'row' }, h('button', { className: 'go', type: 'submit' }, 'Change password'), h('button', { type: 'button', className: 'plain', onclick: () => host.close() }, 'Cancel'))));
}

export interface ProfileActions { back(): void; show(i: number): void; put(i: number): void; clear(i: number): void; picture(): void; password(): void; leave(): void; /** What this visitor can do about being friends. */ friend?: { text: string; go?: () => void } | null }
/** A driver's page. Everyone sees the same one; only its owner can change it. */
export function profileView(p: PublicPage, mine: boolean, shown: number, shot: (s: Showcase) => string, act: ProfileActions) {
  const next = FRAMES.find((f) => f.level > p.level), frame = frameOf(p.level);
  const stat = (n: string, label: string) => h('div', null, h('b', null, n), h('span', null, label));
  return h('section', { className: 'panel wide profile' },
    h('button', { className: 'plain', onclick: act.back }, 'Back'),
    h('div', { className: 'who' }, mine ? h('button', { className: 'bare', title: 'Change picture', aria: { label: 'Change picture' }, onclick: act.picture }, face(p, 7.5)) : face(p, 7.5),
      h('div', null, h('h2', null, p.name), h('p', null, `Level ${p.level}${frame.id === 'plain' ? '' : `, ${frame.name}`}`), progress(p.xp), mine && h('button', { className: 'plain', onclick: act.picture }, 'Change picture'),
        act.friend && (act.friend.go ? h('button', { className: 'go befriend', onclick: act.friend.go }, act.friend.text) : h('p', { className: 'befriend' }, act.friend.text)))),
    h('div', { className: 'stats' }, stat(count(p.races), 'Races'), stat(count(p.wins), 'Wins'), stat(p.races ? `${Math.round((p.wins / p.races) * 100)}%` : '–', 'Won'), stat(count(p.podiums), 'Podiums'), stat(count(p.onlineWins), 'Online wins'), stat(hours(p.playMs), 'Played')),
    h('h3', null, mine ? 'Your best three cars' : 'Best three cars'),
    h('div', { className: 'slots' }, ...p.showcase.map((s, i) => {
      const el = h('div', { className: `slot${i === shown && s ? ' on' : ''}` },
        s ? h('button', { className: 'bare', aria: { pressed: String(i === shown) }, onclick: () => act.show(i) }, h('img', { className: 'car', src: shot(s), alt: '', draggable: false }), h('b', null, getCar(s.car).name)) : h('div', { className: 'none' }, h('span', null, 'Empty')),
        mine && h('button', { onclick: () => act.put(i) }, s ? 'Replace' : 'Add my car'), mine && s && h('button', { className: 'plain', onclick: () => act.clear(i) }, 'Remove'));
      el.dataset.key = `${i}${s ? s.car : ''}`;
      return el;
    })),
    mine && h('p', { className: 'hint' }, 'Adds the car you are driving now, exactly as you built it.'),
    h('h3', null, 'Frames'),
    h('div', { className: 'frames' }, ...FRAMES.slice(1).map((f) => { const el = h('div', { className: p.level >= f.level ? 'got' : '', title: `${f.name}, level ${f.level}` }, face({ ...p, level: f.level }, 3), h('span', null, String(f.level))); el.dataset.key = f.id; return el; })),
    h('p', { className: 'hint' }, next ? `${next.name} frame at level ${next.level}.` : `Level ${MAX_LEVEL}. There is nothing higher.`),
    mine && h('div', { className: 'row' }, h('button', { onclick: act.password }, 'Change password'), h('button', { onclick: act.leave }, 'Log out')));
}
