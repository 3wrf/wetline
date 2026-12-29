import type { Card, Circle, Friend, Invite } from '@shared/career/career.ts';
import { getTrackDef } from '@shared/track/tracks.ts';
import type { Dialog, Host } from './people.ts';
import { h } from './dom.ts';
import { face } from './face.ts';
import { icon } from './icons.ts';

export interface FriendActions { back(): void; add(name: string): void; remove(id: string): void; join(code: string): void; open(id: string): void }

const ago = (at: number) => {
  const m = Math.max(1, Math.round((Date.now() - at) / 60_000)), say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  return m < 60 ? say(m, 'minute') : m < 1440 ? say(Math.round(m / 60), 'hour') : say(Math.round(m / 1440), 'day');
};
const DOING: Record<string, string> = { Menu: 'In the menu', Race: 'In a race', 'Free ride': 'On a free ride', Online: 'Online', Garage: 'In the garage' };
const doing = (f: Friend) => (f.room ? `${f.room.racing ? 'Driving' : 'In a room'}, ${getTrackDef(f.room.track).name}` : f.here ? (DOING[f.here] ?? 'Here') : `Last here ${ago(f.seen)}`);
const picture = (c: Card, open: (id: string) => void, on = false) => h('button', { className: `bare${on ? ' on' : ''}`, title: `Open the profile of ${c.name}`, onclick: () => open(c.id) }, face(c, 3));
const row = (key: string, className: string, ...body: Parameters<typeof h>[2][]) => { const el = h('li', { className }, ...body); el.dataset.key = key; return el; };

/** The friend list. It outlives redraws, so half a typed name survives them. */
export class FriendsView {
  private name = '';
  /** The friend whose removal waits for a second click. */
  private sure = '';
  constructor(private readonly act: FriendActions, private readonly redraw: () => void) {}
  /** The request went out: ready for the next name. */
  clear() { this.name = ''; const i = document.querySelector<HTMLInputElement>('.friends .add input'); if (i) i.value = ''; }

  draw(c: Circle) {
    const { act } = this, here = c.friends.filter((f) => f.here).length;
    const drop = (id: string) => (this.sure === id
      ? h('button', { className: 'bad', onclick: () => { this.sure = ''; act.remove(id); } }, 'Remove?')
      : h('button', { className: 'plain', title: 'Remove friend', aria: { label: 'Remove friend' }, onclick: () => { this.sure = id; this.redraw(); } }, icon('cross')));
    return h('section', { className: 'panel wide friends' }, h('button', { className: 'plain', onclick: () => { this.sure = ''; act.back(); } }, 'Back'), h('h2', null, 'Friends'),
      h('form', { className: 'row add', onsubmit: (e: Event) => { e.preventDefault(); if (this.name.trim()) act.add(this.name); } },
        h('input', { placeholder: 'Username', maxLength: 16, autocomplete: 'off', spellcheck: false, value: this.name, aria: { label: 'Username of a friend' }, oninput: (e) => { this.name = (e.target as HTMLInputElement).value; } }),
        h('button', { className: 'go', type: 'submit' }, 'Add friend')),
      h('ul', { className: 'pals asks' }, ...c.asks.map((q) => row(`ask-${q.id}`, 'wants', picture(q, act.open), h('div', null, h('b', null, q.name), h('span', null, 'Wants to be friends')),
        h('button', { className: 'go', onclick: () => act.add(q.name) }, 'Accept'), h('button', { onclick: () => act.remove(q.id) }, 'No')))),
      h('h3', null, c.friends.length ? `${here} of ${c.friends.length} here now` : 'No friends yet'),
      c.friends.length ? null : h('p', null, 'Type the username of a friend above. They get a request they can accept.'),
      h('ul', { className: 'pals' },
        ...c.friends.map((f) => row(f.id, f.here ? '' : 'away', picture(f, act.open, !!f.here), h('div', null, h('b', null, f.name), h('span', null, doing(f))),
          f.room && h('button', { className: 'go', disabled: f.room.full, onclick: () => act.join(f.room!.code) }, f.room.full ? 'Full' : 'Join'), drop(f.id))),
        ...c.sent.map((q) => row(`sent-${q.id}`, 'away', picture(q, act.open), h('div', null, h('b', null, q.name), h('span', null, 'Request sent')), h('button', { className: 'plain', onclick: () => act.remove(q.id) }, 'Take back')))));
  }
}

export const inviteDialog = (host: Host, i: Invite, join: () => void): Dialog => () => h('section', { className: 'panel ask called' }, face(i.from, 6), h('h2', null, `${i.from.name} wants to race`), h('p', null, getTrackDef(i.track).name),
  h('div', { className: 'row' }, h('button', { className: 'go', onclick: () => { host.close(); join(); } }, 'Join'), h('button', { className: 'plain', onclick: () => host.close() }, 'Not now')));

/** Friends who are around and could be called into this room. */
export function callFriends(c: Circle, code: string, called: ReadonlySet<string>, invite: (f: Friend) => void) {
  const free = c.friends.filter((f) => f.here && f.room?.code !== code);
  const el = h('div', { className: 'callbox' }, free.length ? h('h3', null, 'Invite friends') : null, ...free.map((f) => {
    const done = called.has(f.id), b = h('button', { className: 'call', disabled: done, onclick: () => invite(f) }, face(f, 1.9), h('b', null, f.name), h('span', null, done ? 'Invited' : 'Invite'));
    b.dataset.key = f.id;
    return b;
  }));
  return el;
}
