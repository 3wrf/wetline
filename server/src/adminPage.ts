/** The owner's page. Self-contained: one document, one style, one script, no outside files. All player text goes in as text. */
export const ADMIN_PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="dark"><title>Office</title>
<style>
:root{--ink:#0d1012;--card:#14191c;--line:#2b3337;--bone:#ece9e2;--soft:#a3aaaa;--signal:#f2c200;--bad:#ff7d6a;--good:#79d98c;font:15px/1.45 'Segoe UI',system-ui,sans-serif;color:var(--bone);background:var(--ink)}
*{box-sizing:border-box}body{margin:0;min-height:100vh}[hidden]{display:none!important}
h1,h2,h3,p{margin:0}h1{font-size:1.3rem}h2{font-size:1.25rem}h3{font-size:.95rem;color:var(--soft);font-weight:600}
button,input,textarea,select{font:inherit;color:inherit;background:#1c2327;border:1px solid var(--line);border-radius:5px;padding:.45rem .8rem}
button{cursor:pointer}button:hover{border-color:var(--soft)}button.go{background:var(--signal);border-color:var(--signal);color:#17140a;font-weight:600}button.bad{color:var(--bad)}button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:2px solid var(--signal);outline-offset:2px}input{min-width:0}textarea{width:100%;min-height:5rem;resize:vertical}
#door{min-height:100vh;display:grid;place-content:center}#door form{display:grid;gap:.8rem;width:min(20rem,90vw)}
header{display:flex;flex-wrap:wrap;gap:.6rem 1.2rem;align-items:center;padding:1rem 1.6rem;border-bottom:1px solid var(--line)}
nav{display:flex;flex-wrap:wrap;gap:.3rem;margin-right:auto}nav button{background:none;border-color:transparent;color:var(--soft)}nav button[aria-pressed=true]{color:var(--bone);background:#1c2327}
nav b{background:var(--signal);color:#17140a;border-radius:9px;padding:0 .45rem;font-size:.8rem;margin-left:.35rem}
main{padding:1.4rem 1.6rem 4rem;display:grid;gap:1.2rem;max-width:84rem}
.warn{background:#3a1f19;padding:.7rem 1.6rem;color:#ffd2c8}
.sums{display:flex;flex-wrap:wrap;gap:.5rem 2.4rem}.sums div{display:grid}.sums b{font-size:1.8rem;line-height:1.15;font-variant-numeric:tabular-nums}.sums span{color:var(--soft)}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th{text-align:left;color:var(--soft);font-weight:400}th button{padding:0;border:0;background:none;color:inherit}th button[aria-pressed=true]{color:var(--bone)}
td,th{padding:.5rem .9rem .5rem 0;border-bottom:1px solid var(--line);white-space:nowrap}tr.pick{cursor:pointer}tr.pick:hover td{background:#161c1f}
.on{color:var(--good)}.off{color:var(--soft)}.no{color:var(--bad)}
.split{display:grid;grid-template-columns:minmax(0,1fr);gap:1.4rem}.split.open{grid-template-columns:minmax(0,1fr) 23rem}
aside{background:var(--card);border-radius:8px;padding:1.2rem;display:grid;gap:1rem;align-content:start;align-self:start;position:sticky;top:1rem}
aside .who{display:flex;gap:.8rem;align-items:center}aside img{width:3.4rem;height:3.4rem;border-radius:50%;object-fit:cover}
aside form{display:grid;gap:.4rem}.line{display:flex;gap:.4rem;flex-wrap:wrap}.line input{flex:1}
.letter{background:var(--card);border-radius:8px;padding:1rem 1.2rem;display:grid;gap:.7rem}.letter.new{box-shadow:inset 3px 0 var(--signal)}.letter p{white-space:pre-wrap;overflow-wrap:anywhere;max-width:80ch}.letter header{padding:0;border:0;gap:.2rem .9rem}.letter small,.dim{color:var(--soft)}
#say{position:fixed;left:50%;bottom:1.6rem;transform:translateX(-50%);background:var(--bone);color:var(--ink);border-radius:5px;padding:.6rem 1rem;opacity:0;transition:opacity .2s;pointer-events:none}#say.on{opacity:1}
@media(max-width:900px){.split.open{grid-template-columns:minmax(0,1fr)}.split.open aside{order:-1;position:static}header,main{padding-inline:1rem}}
</style></head><body>
<div id="door"><form><h1>Password</h1><input type="password" autocomplete="current-password" aria-label="Password" autofocus><button class="go">Enter</button><p class="no" role="alert"></p></form></div>
<div id="office" hidden><div class="warn" id="warn" hidden></div><header><nav id="tabs"></nav><span class="dim" id="when"></span><button id="out">Lock</button></header><main id="room"></main></div>
<div id="say" role="status"></div>
<script nonce="__NONCE__">
(() => {
  const base = '__BASE__', $ = (s) => document.querySelector(s);
  let d = null, tab = 'now', picked = null, sort = 'seen', find = '', unread = true, timer = 0;
  const el = (t, p, ...kids) => { const e = document.createElement(t); for (const [k, v] of Object.entries(p || {})) k.startsWith('aria-') || k === 'role' ? e.setAttribute(k, v) : (e[k] = v); e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false).map((k) => (k instanceof Node ? k : String(k)))); return e; };
  const say = (t) => { const s = $('#say'); s.textContent = t; s.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => s.classList.remove('on'), 3500); };
  const num = (n) => Math.round(n).toLocaleString('en'), span = (ms) => { const m = Math.floor(ms / 60000), h = Math.floor(m / 60); return h ? h + ' h ' + (m % 60) + ' min' : m + ' min'; };
  const ago = (t) => { const s = (d.now - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 129600 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const ask = async (what, body) => {
    const r = await fetch(base + '/' + what, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    // Logged out of the game elsewhere: the page is no longer theirs to see.
    if (r.status === 404 && base === '/office') location.href = '/';
    if (r.status === 401 && what !== 'in') lock();
    if (!r.ok) throw new Error(j.error || 'The server did not answer.');
    return j;
  };
  const act = async (b, done) => { try { d = await ask('do', b); draw(true); if (done) say(done); } catch (e) { say(e.message); } };
  const lock = () => { clearInterval(timer); d = null; $('#office').hidden = true; $('#door').hidden = false; $('#room').replaceChildren(); $('#door input').focus(); };
  const load = async (force) => { try { d = await ask('data'); $('#door').hidden = true; $('#office').hidden = false; draw(force); return true; } catch (e) { if (d) say(e.message); return false; } };
  const begin = async () => { if (await load(true)) { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) load(false); }, 8000); } };

  const TABS = { now: 'In the game now', players: 'Players', mail: 'Feedback', all: 'Message everyone' };
  const busy = () => { const a = document.activeElement; return $('#room').contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'); };
  function draw(force) {
    const fresh = d.feedback.filter((f) => !f.seenAt).length;
    $('#tabs').replaceChildren(...Object.entries(TABS).map(([k, t]) => el('button', { 'aria-pressed': k === tab, onclick: () => { tab = k; picked = null; draw(true); } }, t, k === 'mail' && fresh ? el('b', null, fresh) : null)));
    const w = !d.ready ? 'The storage is not answering yet: ' + d.trouble : d.trouble ? 'Could not save: ' + d.trouble : d.storage === 'postgres' || location.hostname === 'localhost' ? '' : 'Accounts are not stored permanently. Set DATABASE_URL on the host, or they are lost at the next restart.';
    $('#warn').hidden = !w; $('#warn').textContent = w;
    $('#when').textContent = 'Updated ' + new Date(d.now).toLocaleTimeString('en-GB');
    // Never redraw under someone who is typing.
    if (!force && busy()) return;
    const y = scrollY; $('#room').replaceChildren(...{ now, players, mail, all }[tab]()); scrollTo(0, y);
  }
  const table = (heads, rows) => el('div', { className: 'scroll' }, el('table', null, el('thead', null, el('tr', null, heads.map((h) => el('th', null, h)))), el('tbody', null, rows)));
  const name = (id) => (d.players.find((p) => p.id === id) || { name: id }).name;
  const open = (id) => { tab = 'players'; picked = id; draw(true); };

  function now() {
    const today = d.players.filter((p) => d.now - p.seen < 864e5).length;
    return [
      el('div', { className: 'sums' }, [['Playing now', d.online.length], ['Accounts', d.players.length], ['Played today', today], ['Time played in all', span(d.players.reduce((s, p) => s + p.playMs, 0))]].map(([t, v]) => el('div', null, el('b', null, v), el('span', null, t)))),
      d.online.length ? table(['Player', 'Where', 'Here for', 'Played this visit'], d.online.map((o) => el('tr', o.player ? { className: 'pick', onclick: () => open(o.player) } : null, el('td', null, o.player ? name(o.player) : el('span', { className: 'off' }, 'Guest ' + o.guest)), el('td', null, o.where), el('td', null, span(d.now - o.since)), el('td', null, span(o.playMs))))) : el('p', { className: 'dim' }, 'Nobody is in the game right now.'),
      el('h2', null, 'Online rooms'),
      d.rooms.length ? table(['Code', 'Host', 'Track', 'Drivers', 'State', ''], d.rooms.map((r) => el('tr', null, el('td', null, r.code), el('td', null, r.host), el('td', null, r.track), el('td', null, r.players + ' of ' + r.capacity), el('td', null, r.phase + (r.open ? '' : ', private')), el('td', null, el('button', { onclick: () => { if (confirm('Close room ' + r.code + ' and send everyone out?')) act({ do: 'close', id: r.code }, 'Room closed'); } }, 'Close'))))) : el('p', { className: 'dim' }, 'No rooms are open.'),
    ];
  }

  const COLS = [['name', 'Player'], ['level', 'Level'], ['xp', 'XP'], ['money', 'Money'], ['races', 'Races'], ['wins', 'Wins'], ['playMs', 'Time played'], ['seen', 'Last here']];
  function players() {
    const list = d.players.filter((p) => p.id.includes(find.toLowerCase())).sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b[sort] - a[sort])), p = d.players.find((x) => x.id === picked);
    const box = el('input', { type: 'search', placeholder: 'Find a player', value: find, 'aria-label': 'Find a player', oninput: () => { find = box.value; draw(true); const b = $('#room input[type=search]'); b.focus(); b.setSelectionRange(find.length, find.length); } });
    return [el('div', { className: 'line' }, box), el('div', { className: 'split' + (p ? ' open' : '') },
      list.length ? table(COLS.map(([k, t]) => el('button', { 'aria-pressed': k === sort, onclick: () => { sort = k; draw(true); } }, t)), list.slice(0, 500).map((q) => el('tr', { className: 'pick', onclick: () => { picked = q.id; draw(true); } }, el('td', null, el('span', { className: q.banned ? 'no' : q.online ? 'on' : '' }, q.name)), el('td', null, q.level), el('td', null, num(q.xp)), el('td', null, num(q.money)), el('td', null, num(q.races)), el('td', null, num(q.wins)), el('td', null, span(q.playMs)), el('td', { className: q.online ? 'on' : '' }, q.banned ? 'Closed' : q.online ? 'In the game' : ago(q.seen))))) : el('p', { className: 'dim' }, d.players.length ? 'No player has that name.' : 'Nobody has made an account yet.'),
      p ? person(p) : null)];
  }
  function person(p) {
    const row = (title, type, value, ...buttons) => { const i = el('input', { type, value, 'aria-label': title }); return el('form', { onsubmit: (e) => { e.preventDefault(); buttons[0][1](i.value); } }, el('h3', null, title), el('div', { className: 'line' }, i, buttons.map(([t, f], n) => el('button', { type: n ? 'button' : 'submit', onclick: n ? () => f(i.value) : null }, t)))); };
    const set = (what, note) => ['Set', (value) => act({ do: what, id: p.id, value }, note)];
    return el('aside', null,
      el('div', { className: 'who' }, p.photo ? el('img', { src: '/api/photo/' + encodeURIComponent(p.id) + '?v=' + p.photo, alt: '' }) : null, el('div', null, el('h2', null, p.name), el('span', { className: p.banned ? 'no' : p.online ? 'on' : 'dim' }, p.banned ? 'Account closed' : p.online ? 'In the game now' : 'Last here ' + ago(p.seen)))),
      el('p', { className: 'dim' }, 'Joined ' + new Date(p.created).toLocaleDateString('en-GB') + '. Played ' + span(p.playMs) + '. ' + num(p.podiums) + ' podiums, ' + num(p.onlineWins) + ' online wins.'),
      row('Money: ' + num(p.money), 'number', 1000, ['Give', (v) => act({ do: 'give', id: p.id, value: Math.abs(+v), tell: true }, 'Money given')], ['Take', (v) => act({ do: 'give', id: p.id, value: -Math.abs(+v), tell: false }, 'Money taken')], ['Set to', (v) => act({ do: 'money', id: p.id, value: v }, 'Money set')]),
      row('XP', 'number', p.xp, set('xp', 'XP set')), row('Level', 'number', p.level, set('level', 'Level set')), row('Races', 'number', p.races, set('races', 'Races set')), row('Wins', 'number', p.wins, set('wins', 'Wins set')),
      row('Send a message', 'text', '', ['Send', (text) => act({ do: 'message', id: p.id, text }, 'Message sent')]),
      row('New password, if they forgot theirs', 'text', '', ['Set', (value) => act({ do: 'password', id: p.id, value }, 'Password changed. Tell them the new one.')]),
      el('div', { className: 'line' }, p.photo ? el('button', { onclick: () => act({ do: 'picture', id: p.id }, 'Picture removed') }, 'Remove picture') : null,
        el('button', { className: 'bad', onclick: () => { if (p.banned || confirm('Close the account of ' + p.name + '? They are sent out and cannot log in until you open it again.')) act({ do: p.banned ? 'unban' : 'ban', id: p.id }, p.banned ? 'Account opened' : 'Account closed'); } }, p.banned ? 'Open account' : 'Close account'),
        el('button', { className: 'bad', onclick: () => { if (confirm('Delete ' + p.name + ' for good? Level, money and picture are lost and cannot be brought back.')) { picked = null; act({ do: 'erase', id: p.id }, 'Player deleted'); } } }, 'Delete'),
        el('button', { onclick: () => { picked = null; draw(true); } }, 'Done')));
  }

  const KINDS = { bug: 'Something is broken', change: 'Something to change', idea: 'Something to add' };
  function mail() {
    const list = d.feedback.filter((f) => !unread || !f.seenAt);
    return [el('div', { className: 'line' }, el('button', { 'aria-pressed': unread, onclick: () => { unread = !unread; draw(true); } }, unread ? 'Show all' : 'Show unread only')),
      ...(list.length ? list.map((f) => {
        const answer = el('input', { type: 'text', maxLength: 500, placeholder: 'Answer, if you like', value: f.reply, 'aria-label': 'Answer' });
        return el('article', { className: 'letter' + (f.seenAt ? '' : ' new') },
          el('header', null, el('b', null, f.name), el('span', null, KINDS[f.kind]), el('small', null, ago(f.at)), f.player && d.players.some((p) => p.id === f.player) ? el('button', { onclick: () => open(f.player) }, 'Open player') : null),
          el('p', null, f.text), f.where ? el('small', null, f.where) : null,
          el('div', { className: 'line' }, answer, el('button', { className: 'go', onclick: () => act({ do: 'read', id: f.id, text: answer.value }, 'They will be told you read it') }, f.seenAt ? 'Tell them again' : 'I read it, tell them'), el('button', { className: 'bad', onclick: () => { if (confirm('Delete this message?')) act({ do: 'drop', id: f.id }, 'Message deleted'); } }, 'Delete')),
          f.seenAt ? el('small', null, 'Read ' + ago(f.seenAt)) : null);
      }) : [el('p', { className: 'dim' }, unread && d.feedback.length ? 'Nothing unread.' : 'Nobody has written yet.')])];
  }
  function all() {
    const t = el('textarea', { maxLength: 500, 'aria-label': 'Message' });
    return [el('p', { className: 'dim' }, 'Every player with an account sees this the next time they are in the game.'), t, el('div', null, el('button', { className: 'go', onclick: () => { if (t.value.trim() && confirm('Send this to all ' + d.players.length + ' players?')) act({ do: 'everyone', text: t.value }, 'Sent'); } }, 'Send to everyone'))];
  }

  $('#door form').onsubmit = async (e) => { e.preventDefault(); const i = $('#door input'), no = $('#door .no'); no.textContent = ''; try { await ask('in', { password: i.value }); i.value = ''; await begin(); } catch (x) { no.textContent = x.message; } };
  const own = base === '/office';
  if (own) $('#out').textContent = 'Back to the game';
  $('#out').onclick = async () => { if (own) return void (location.href = '/'); await ask('out').catch(() => {}); lock(); };
  void begin();
})();
</script></body></html>`;
