import { createHash, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import type { Deck, Kit, Profile, SoloMode } from '../shared/types.ts';
import { DEFAULT_KIT, EMOTES } from '../shared/types.ts';
import { prompts } from './catalog.ts';
import { Hub } from './hub.ts';
import type { Room } from './room.ts';
import { FIRST_DAY, today } from './select.ts';
import { Solo, type SoloState } from './solo.ts';
import { Store } from './store.ts';

const store = new Store();
await store.connect(process.env.MONGODB_URI);

const app = express();
app.disable('x-powered-by');
app.get('/api/health', (_q, r) => { r.json({ ok: true, prompts: prompts.size, database: store.persistent }); });
const web = resolve('dist/web');
if (existsSync(web)) {
  app.use('/assets', express.static(`${web}/assets`, { immutable: true, maxAge: '1y' }));
  app.use(express.static(web));
  app.use((_q, r) => { r.sendFile(`${web}/index.html`); });
}
const http = createServer(app);
const io = new Server(http, { maxHttpBufferSize: 20_000, pingInterval: 10_000, pingTimeout: 8_000 });

const hub = new Hub(store, {
  state: (code, v) => { io.to(`r:${code}`).emit('room:state', v); },
  event: (code, e, to) => { io.to(to ? `u:${to}` : `r:${code}`).emit('room:event', e); },
});
/** Vercel ends a connection when its function reaches the time limit, so players reconnect first, at a quiet moment. */
const RECYCLE_MS = process.env.VERCEL ? 240_000 : 0;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\p{C}<>]/gu, '').trim().slice(0, max) : '');
const deckOf = (v: unknown): Deck => (v === 'deep' ? 'deep' : 'classic');
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
const kitOf = (k: any): Kit => ({
  shirt: hex(k?.shirt, DEFAULT_KIT.shirt), trim: hex(k?.trim, DEFAULT_KIT.trim), shorts: hex(k?.shorts, DEFAULT_KIT.shorts), skin: hex(k?.skin, DEFAULT_KIT.skin), hair: hex(k?.hair, DEFAULT_KIT.hair),
  number: Number.isInteger(k?.number) && k.number > 0 && k.number < 100 ? k.number : DEFAULT_KIT.number, style: ['plain', 'stripes', 'hoops', 'sash'].includes(k?.style) ? k.style : 'plain',
});
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

io.on('connection', (socket: Socket) => {
  const auth = socket.handshake.auth ?? {};
  let me: Profile | null = null;
  let code = '';
  // A generous cap: nobody types 40 messages a second.
  let budget = 60;
  const refill = setInterval(() => { budget = Math.min(60, budget + 20); }, 500);

  const login = async () => {
    const token = typeof auth.token === 'string' ? auth.token : '';
    if (token.length < 20 || token.length > 100) return;
    // The token is the secret; other players only ever see this hash.
    const id = createHash('sha256').update(token).digest('hex').slice(0, 20);
    me = await store.profile(id, `Striker ${randomInt(100, 999)}`, auth.kit && kitOf(auth.kit));
    await socket.join(`u:${id}`);
    // Reconnecting mid-game: take the seat back before handling anything sent in the meantime.
    if (auth.room) await enter(codeOf(auth.room));
  };
  const codeOf = (v: unknown) => text(v, 8).toUpperCase();
  const act = <T,>(fn: (r: Room) => T) => (code ? hub.act(code, fn) : undefined);

  /** Messages are handled strictly in order. Each answers through its ack, with `error` when something is wrong. */
  let line: Promise<unknown> = Promise.resolve();
  const on = (name: string, fn: (d: any) => unknown) => socket.on(name, (data: any, ack?: any) => {
    const reply = typeof data === 'function' ? data : typeof ack === 'function' ? ack : () => {};
    if (budget-- <= 0) return reply({ error: 'Slow down a second' });
    line = line.then(async () => {
      if (!me) return reply({ error: 'Not signed in yet' });
      try { reply((await fn(typeof data === 'function' ? {} : (data ?? {}))) ?? {}); } catch (e) { console.error(name, e); reply({ error: 'Something went wrong on our side' }); }
    });
  });

  on('hello', () => ({ profile: me, day: today() - FIRST_DAY + 1, recycle: RECYCLE_MS }));
  on('profile:save', (d) => {
    me!.nick = text(d.nick, 16) || me!.nick;
    me!.kit = kitOf(d.kit);
    store.saveProfile(me!);
    return { profile: me };
  });
  on('me', async () => ({ profile: (me = await store.profile(me!.id, me!.nick, me!.kit)) }));

  on('solo:start', async (d) => {
    const mode: SoloMode = ['daily', 'endless', 'blitz'].includes(d.mode) ? d.mode : 'endless';
    const deck = deckOf(d.deck), cur = await store.run(me!.id);
    // Refreshing mid-Daily resumes it, otherwise a reload would be a free retry.
    if (mode === 'daily' && cur?.mode === 'daily' && cur.deck === deck && cur.day === today() && !cur.over && !cur.practice) return { view: Solo.load(cur, me!, store).view() };
    const run = new Solo(mode, deck, me!, store, new Set(cur?.seen));
    if (mode === 'daily') run.practice = !!(await store.daily(run.day, deck, me!.id));
    await store.saveRun(me!.id, run.dump());
    return { view: run.view() };
  });
  const solo = async <T,>(fn: (r: Solo) => T) => {
    const state: SoloState | undefined = await store.run(me!.id);
    if (!state) return { error: 'That match has ended' };
    const run = Solo.load(state, me!, store), out = fn(run);
    await store.saveRun(me!.id, run.dump());
    return out;
  };
  on('solo:next', () => solo((r) => ({ view: r.next() })));
  on('solo:answer', (d) => solo((r) => r.answer(d.text === null ? null : text(d.text, 60), d.index)));

  on('board', async (d) => {
    const day = Number.isInteger(d.day) ? Math.min(d.day, today()) : today();
    return { day, rows: await store.leaderboard(day, deckOf(d.deck)), played: { classic: !!(await store.daily(today(), 'classic', me!.id)), deep: !!(await store.daily(today(), 'deep', me!.id)) } };
  });
  on('report', (d) => {
    const p = prompts.get(String(d.prompt));
    if (p && text(d.text, 60)) store.report({ prompt: p.id, q: p.q, text: text(d.text, 60), by: me!.id });
  });

  const enter = async (c: string) => {
    if (code && code !== c) await exit(true);
    await socket.join(`r:${c}`);
    if (code !== c) hub.watch(c);
    code = c;
    const r = await hub.act(c, (x) => { const error = x.join(me!, socket.id); return error ? { error } : { room: x.view() }; });
    if (r?.room) return r;
    await drop();
    return { error: r?.error ?? 'No room with that code' };
  };
  const drop = async () => { const c = code; code = ''; if (c) { hub.unwatch(c); await socket.leave(`r:${c}`); } };
  const exit = async (forGood: boolean) => {
    if (!code || !me) return;
    const id = me.id;
    try { await act((r) => r.leave(id, socket.id, forGood)); } finally { await drop(); }
  };
  on('room:create', async () => {
    for (let i = 0; i < 20; i++) { const c = newCode(); if (await hub.create(c)) return enter(c); }
    return { error: 'Every pitch is taken, try again in a minute' };
  });
  on('room:join', (d) => enter(codeOf(d.code)));
  on('room:leave', () => exit(true));
  on('room:ping', () => act((r) => r.ping(me!, socket.id)));
  on('room:settings', (d) => act((r) => r.configure(me!.id, d)));
  on('room:start', async () => { const error = await act((r) => r.start(me!.id)); return error ? { error } : {}; });
  on('room:lobby', () => act((r) => r.toLobby(me!.id)));
  on('room:answer', (d) => act((r) => r.answer(me!.id, d.text === null ? null : text(d.text, 60))));
  on('room:watched', (d) => act((r) => r.watched(me!.id, Number(d.round))));
  on('room:typing', (d) => { if (code) hub.typing(code, me!.id, text(d.text, 40)); });
  on('room:emote', (d) => { if (code && EMOTES.includes(d.emote)) hub.signal(code, { type: 'emote', id: me!.id, emote: d.emote }); });

  line = login().catch((e) => console.error('login', e));
  socket.on('disconnect', () => { clearInterval(refill); line = line.then(() => exit(false)).catch((e) => console.error('disconnect', e.message)); });
});

const port = Number(process.env.PORT ?? 3001);
// On Vercel the platform does the listening.
export default http;
if (!process.env.VERCEL) http.listen(port, () => console.log(`Worldie on :${port}, ${prompts.size} prompts`));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { io.close(); hub.close(); void store.close().finally(() => process.exit(0)); });
