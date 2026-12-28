import { randomUUID } from 'node:crypto';
import type { ChangeStream, Collection } from 'mongodb';
import type { RoomEvent, RoomView } from '../shared/types.ts';
import { Room, type Note, type RoomState } from './room.ts';
import type { Store } from './store.ts';

/** `rooms` holds saved rooms (with `state`) and short-lived signals such as emotes (with `event`). */
interface RoomDoc { _id: string; v: number; state: RoomState; notes: Note[]; expires: Date }
interface SignalDoc { _id: string; room: string; from: string; event: RoomEvent; expires: Date }
type Doc = RoomDoc | SignalDoc;
export interface Out { state(code: string, v: RoomView): void; event(code: string, e: RoomEvent, to?: string): void }
interface Watched { users: number; v: number; told: number[]; state?: RoomState; timer?: NodeJS.Timeout; resync: NodeJS.Timeout }

const LIFE_MS = 3 * 3_600_000;
const later = (ms: number) => new Date(Date.now() + ms);

/**
 * Players in one room may be connected to different servers. Every change loads the room, applies
 * itself and saves only if nobody else got there first; a change stream tells the other servers.
 */
export class Hub {
  private me = randomUUID();
  private memory = new Map<string, RoomDoc>();
  private watched = new Map<string, Watched>();
  private lines = new Map<string, Promise<unknown>>();
  private typed = new Map<string, { text: string; timer?: NodeJS.Timeout }>();
  private stream?: ChangeStream;
  private closed = false;
  private c?: Collection<Doc>;

  constructor(private store: Store, private out: Out) {
    this.c = store.db?.collection<Doc>('rooms');
    this.c?.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }).catch((e) => console.error('rooms index', e.message));
  }

  private async load(code: string): Promise<RoomDoc | null> {
    if (this.c) return (await this.c.findOne({ _id: code, state: { $exists: true } })) as RoomDoc | null;
    const d = this.memory.get(code);
    return d && +d.expires > Date.now() ? structuredClone(d) : null;
  }
  private async save(d: RoomDoc, was: number): Promise<boolean> {
    if (this.c) return (await this.c.replaceOne({ _id: d._id, v: was } as object, d)).matchedCount === 1;
    if (this.memory.get(d._id)?.v !== was) return false;
    this.memory.set(d._id, structuredClone(d));
    return true;
  }
  async create(code: string): Promise<boolean> {
    const d: RoomDoc = { _id: code, v: 1, state: new Room(code, this.store).s, notes: [], expires: later(LIFE_MS) };
    if (this.c) { try { await this.c.insertOne(d); return true; } catch (e: any) { if (e.code === 11000) return false; throw e; } }
    for (const [k, x] of this.memory) if (+x.expires < Date.now()) this.memory.delete(k);
    if (this.memory.has(code)) return false;
    this.memory.set(code, structuredClone(d));
    return true;
  }

  /** Runs a change on a room. Resolves to undefined when the room doesn't exist. */
  act<T>(code: string, fn: (r: Room) => T): Promise<T | undefined> {
    const run = (this.lines.get(code) ?? Promise.resolve()).then(() => this.change(code, fn));
    const quiet = run.catch(() => {});
    this.lines.set(code, quiet);
    void quiet.then(() => { if (this.lines.get(code) === quiet) this.lines.delete(code); });
    return run;
  }
  private async change<T>(code: string, fn: (r: Room) => T): Promise<T | undefined> {
    for (let i = 0; i < 12; i++) {
      const d = await this.load(code);
      if (!d) return undefined;
      const r = new Room(code, this.store, d.state);
      r.tick();
      const result = fn(r);
      if (!r.dirty) { this.deliver(d); return result; }
      const next: RoomDoc = { _id: code, v: d.v + 1, state: r.s, notes: r.notes, expires: later(LIFE_MS) };
      if (await this.save(next, d.v)) { r.effects.forEach((f) => f()); this.deliver(next); return result; }
      await new Promise((ok) => setTimeout(ok, Math.random() * 15 * (i + 1)));
    }
    throw new Error(`room ${code} is too busy`);
  }

  /** Tells the players on this server about a saved version, once. */
  private deliver(d: RoomDoc) {
    const w = this.watched.get(d._id);
    if (!w) return;
    if (!w.told.includes(d.v)) {
      w.told = [...w.told.slice(-30), d.v];
      // Nothing to replay for someone who has only just arrived.
      if (w.v > 0) for (const { e, to } of d.notes) this.out.event(d._id, e, to);
    }
    if (d.v <= w.v) return;
    w.v = d.v; w.state = d.state;
    const r = new Room(d._id, this.store, d.state);
    this.out.state(d._id, r.view());
    clearTimeout(w.timer);
    // Every server with players here tries; the first to save wins and the rest find nothing left to do.
    if (r.nextAt !== null) w.timer = setTimeout(() => { this.act(d._id, () => {}).catch((e) => console.error('tick', e.message)); }, Math.max(0, r.nextAt - Date.now()) + 5);
  }

  watch(code: string) {
    const w = this.watched.get(code);
    if (w) { w.users++; return; }
    // The change stream does the work. This only covers a gap in it.
    const resync = setInterval(() => { if (this.c) this.load(code).then((d) => d && this.deliver(d)).catch(() => {}); }, 4000);
    this.watched.set(code, { users: 1, v: 0, told: [], resync });
    this.listen();
  }
  unwatch(code: string) {
    const w = this.watched.get(code);
    if (!w || --w.users > 0) return;
    clearTimeout(w.timer); clearInterval(w.resync);
    this.watched.delete(code);
  }
  private listen() {
    if (!this.c || this.stream || this.closed) return;
    const s = (this.stream = this.c.watch([{ $match: { operationType: { $in: ['insert', 'replace'] } } }], { maxAwaitTimeMS: 5000 }));
    s.on('change', (x: any) => {
      const d = x.fullDocument as Doc;
      if ('state' in d) this.deliver(d);
      else if (d.from !== this.me && this.watched.has(d.room)) this.out.event(d.room, d.event);
    });
    s.on('error', (e) => {
      if (this.stream !== s) return;
      console.error('change stream', e.message);
      this.stream = undefined;
      s.close().catch(() => {});
      setTimeout(() => { if (this.watched.size) this.listen(); }, 1000);
    });
  }

  /** Things worth showing now but not worth keeping. */
  signal(code: string, event: RoomEvent) {
    this.out.event(code, event);
    this.c?.insertOne({ _id: `~${randomUUID()}`, room: code, from: this.me, event, expires: later(60_000) }).catch((e) => console.error('signal', e.message));
  }
  /** Shows what the player with the ball is typing, at most four times a second. */
  typing(code: string, id: string, text: string) {
    const s = this.watched.get(code)?.state;
    if (s?.phase !== 'passing' || s.holder !== id) return;
    const t = this.typed.get(id) ?? { text };
    this.typed.set(id, t);
    t.text = text;
    t.timer ??= setTimeout(() => {
      this.typed.delete(id);
      const now = this.watched.get(code)?.state;
      if (now?.phase === 'passing' && now.holder === id) this.signal(code, { type: 'typing', id, text: t.text });
    }, 250);
  }
  close() { this.closed = true; for (const w of this.watched.values()) { clearTimeout(w.timer); clearInterval(w.resync); } this.stream?.close().catch(() => {}); }
}
