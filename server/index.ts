import { createHash, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import type { Deck, Kit, Profile, SoloMode } from '../shared/types.ts';
import { DEFAULT_KIT, EMOTES } from '../shared/types.ts';
import { prompts } from './catalog.ts';
import { Room } from './room.ts';
import { FIRST_DAY, today } from './select.ts';
import { Solo } from './solo.ts';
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

const rooms = new Map<string, Room>();
const runs = new Map<string, Solo>();
const seen = new Map<string, Set<string>>();

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\p{C}<>]/gu, '').trim().slice(0, max) : '');
const deckOf = (v: unknown): Deck => (v === 'deep' ? 'deep' : 'classic');
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
const kitOf = (k: any): Kit => ({
  shirt: hex(k?.shirt, DEFAULT_KIT.shirt), trim: hex(k?.trim, DEFAULT_KIT.trim), shorts: hex(k?.shorts, DEFAULT_KIT.shorts), skin: hex(k?.skin, DEFAULT_KIT.skin), hair: hex(k?.hair, DEFAULT_KIT.hair),
  number: Number.isInteger(k?.number) && k.number > 0 && k.number < 100 ? k.number : DEFAULT_KIT.number, style: ['plain', 'stripes', 'hoops', 'sash'].includes(k?.style) ? k.style : 'plain',
});
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function newCode() {
  for (;;) { const c = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); if (!rooms.has(c)) return c; }
}

io.on('connection', (socket: Socket) => {
  let me: Profile | null = null;
  let room: Room | null = null;
  // A generous cap: nobody types 40 messages a second.
  let budget = 60;
  const refill = setInterval(() => { budget = Math.min(60, budget + 20); }, 500);

  /** Every message answers through its ack, with `error` when something is wrong. */
  const on = (name: string, fn: (d: any) => unknown, needsMe = true) => socket.on(name, async (data: any, ack?: any) => {
    const reply = typeof data === 'function' ? data : typeof ack === 'function' ? ack : () => {};
    if (budget-- <= 0) return reply({ error: 'Slow down a second' });
    if (needsMe && !me) return reply({ error: 'Not signed in yet' });
    try { reply((await fn(typeof data === 'function' ? {} : (data ?? {}))) ?? {}); } catch (e) { console.error(name, e); reply({ error: 'Something went wrong on our side' }); }
  });

  on('hello', async (d) => {
    const token = typeof d.token === 'string' ? d.token : '';
    if (token.length < 20 || token.length > 100) return { error: 'Bad token' };
    // The token is the secret; other players only ever see this hash.
    const id = createHash('sha256').update(token).digest('hex').slice(0, 20);
    me = await store.profile(id, text(d.nick, 16) || `Striker ${randomInt(100, 999)}`, d.kit && kitOf(d.kit));
    await socket.join(`u:${id}`);
    return { profile: me, day: today() - FIRST_DAY + 1 };
  }, false);

  on('profile:save', (d) => {
    me!.nick = text(d.nick, 16) || me!.nick;
    me!.kit = kitOf(d.kit);
    store.saveProfile(me!);
    return { profile: me };
  });
  on('me', () => ({ profile: me }));

  on('solo:start', async (d) => {
    const mode: SoloMode = ['daily', 'endless', 'blitz'].includes(d.mode) ? d.mode : 'endless';
    const deck = deckOf(d.deck);
    const mine = seen.get(me!.id) ?? seen.set(me!.id, new Set()).get(me!.id)!;
    const cur = runs.get(me!.id);
    // Refreshing mid-Daily resumes it, otherwise a reload would be a free retry.
    if (mode === 'daily' && cur?.mode === 'daily' && cur.deck === deck && cur.day === today() && !cur.over && !cur.practice) return { view: cur.view() };
    const run = new Solo(mode, deck, me!, store, mode === 'daily' ? new Set() : mine);
    if (mode === 'daily') run.practice = !!(await store.daily(run.day, deck, me!.id));
    runs.set(me!.id, run);
    return { view: run.view() };
  });
  on('solo:next', () => { const r = runs.get(me!.id); return r ? { view: r.next() } : { error: 'That match has ended' }; });
  on('solo:answer', (d) => { const r = runs.get(me!.id); return r ? r.answer(d.text === null ? null : text(d.text, 60)) : { error: 'That match has ended' }; });

  on('board', async (d) => {
    const day = Number.isInteger(d.day) ? Math.min(d.day, today()) : today();
    return { day, rows: await store.leaderboard(day, deckOf(d.deck)), played: { classic: !!(await store.daily(today(), 'classic', me!.id)), deep: !!(await store.daily(today(), 'deep', me!.id)) } };
  });
  on('report', (d) => {
    const p = prompts.get(String(d.prompt));
    if (p && text(d.text, 60)) store.report({ prompt: p.id, q: p.q, text: text(d.text, 60), by: me!.id });
  });

  const enter = async (r: Room) => {
    if (room && room !== r) exit(true);
    await socket.join(`r:${r.code}`);
    const error = r.join(me!);
    if (error) { await socket.leave(`r:${r.code}`); return { error }; }
    room = r;
    return { room: r.view() };
  };
  const exit = (forGood: boolean) => {
    const r = room;
    if (!r || !me) return;
    room = null;
    void socket.leave(`r:${r.code}`);
    // A second tab in the same room keeps the seat.
    const others = [...(io.sockets.adapter.rooms.get(`u:${me.id}`) ?? [])].some((s) => s !== socket.id && io.sockets.adapter.rooms.get(`r:${r.code}`)?.has(s));
    if (!others) r.leave(me.id, forGood);
  };
  on('room:create', (d) => {
    if (rooms.size >= 500) return { error: 'Every pitch is taken, try again in a minute' };
    const code = newCode();
    const r = new Room(code, store, { state: (v) => io.to(`r:${code}`).emit('room:state', v), event: (e) => io.to(`r:${code}`).emit('room:event', e) });
    r.verdictTo = (id, verdict) => io.to(`u:${id}`).emit('room:event', { type: 'verdict', id, verdict });
    if (d.mode === 'hotball') r.settings.mode = 'hotball';
    rooms.set(code, r);
    return enter(r);
  });
  on('room:join', (d) => {
    const r = rooms.get(text(d.code, 8).toUpperCase());
    return r ? enter(r) : { error: 'No room with that code' };
  });
  on('room:leave', () => exit(true));
  on('room:settings', (d) => room?.configure(me!.id, d));
  on('room:start', () => { const error = room?.start(me!.id); return error ? { error } : {}; });
  on('room:lobby', () => room?.toLobby(me!.id));
  on('room:answer', (d) => room?.answer(me!.id, text(d.text, 60)));
  on('room:typing', (d) => room?.typing(me!.id, text(d.text, 40)));
  on('room:emote', (d) => { if (room && EMOTES.includes(d.emote)) io.to(`r:${room.code}`).emit('room:event', { type: 'emote', id: me!.id, emote: d.emote }); });

  socket.on('disconnect', () => { clearInterval(refill); exit(false); });
});

setInterval(() => {
  for (const [code, r] of rooms) if (!r.online && Date.now() - r.idleSince > 10 * 60_000) { r.stop(); rooms.delete(code); }
  for (const [id, r] of runs) if (r.day < today() - 1) runs.delete(id);
}, 60_000).unref();

const port = Number(process.env.PORT ?? 3001);
http.listen(port, () => console.log(`Worldie on :${port}, ${prompts.size} prompts`));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { io.close(); void store.close().finally(() => process.exit(0)); });
