import { MongoClient, type Collection, type Db } from 'mongodb';
import type { Deck, Kit, LeaderRow, Profile, Stats, Tier } from '../shared/types.ts';
import { DEFAULT_KIT, EMPTY_STATS } from '../shared/types.ts';
import type { SoloState } from './solo.ts';

export interface DailyRow extends LeaderRow { day: number; deck: Deck }
interface ProfileDoc extends Omit<Profile, 'id'> { _id: string }
interface RunDoc { _id: string; state: SoloState; expires: Date }
interface ReportDoc { prompt: string; q: string; text: string; by: string; at: Date }

/**
 * MongoDB is the source of truth, because several servers may be running at once.
 * Without MONGODB_URI the game still runs, it just forgets on restart.
 */
export class Store {
  private client?: MongoClient;
  db?: Db;
  private c?: { profiles: Collection<ProfileDoc>; dailies: Collection<DailyRow & { _id: string }>; reports: Collection<ReportDoc>; runs: Collection<RunDoc> };
  private profiles = new Map<string, Profile>();
  private dailies = new Map<string, DailyRow>();
  private runs = new Map<string, SoloState>();
  private memoryReports: ReportDoc[] = [];
  get persistent() { return !!this.c; }

  async connect(uri?: string) {
    if (!uri) { console.warn('MONGODB_URI is not set: scores and profiles will be lost on restart'); return; }
    this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000, maxPoolSize: 8 });
    await this.client.connect();
    const db = (this.db = this.client.db(process.env.MONGODB_DB ?? 'worldie'));
    this.c = { profiles: db.collection('profiles'), dailies: db.collection('dailies'), reports: db.collection('reports'), runs: db.collection('runs') };
    await this.c.dailies.createIndex({ day: 1, deck: 1, score: -1 });
    await this.c.runs.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
    console.log('MongoDB connected');
  }
  async close() { await this.client?.close(); }

  /** Writes happen in the background: a slow database must not stall a shot. */
  private save(what: string, p: Promise<unknown> | undefined) { p?.catch((e) => console.error(`save ${what} failed:`, e.message)); }

  async profile(id: string, nick: string, kit?: Kit): Promise<Profile> {
    const doc = await this.c?.profiles.findOne({ _id: id });
    let p = this.profiles.get(id);
    if (!p) this.profiles.set(id, (p = { id, nick, kit: kit ?? DEFAULT_KIT, stats: { ...EMPTY_STATS } }));
    if (doc) Object.assign(p, { nick: doc.nick ?? p.nick, kit: doc.kit ?? p.kit, stats: { ...EMPTY_STATS, ...doc.stats } });
    else this.saveProfile(p);
    return p;
  }
  saveProfile({ id, nick, kit }: Profile) { this.save('profile', this.c?.profiles.updateOne({ _id: id }, { $set: { nick, kit } }, { upsert: true })); }
  /** Adds to a player's counters, whichever server they are on. */
  add(id: string, by: Partial<Record<'games' | 'goals' | 'worldies' | 'roomWins', number>>) {
    const p = this.profiles.get(id);
    if (p) for (const [k, n] of Object.entries(by)) p.stats[k as 'games'] += n!;
    this.save('stats', this.c?.profiles.updateOne({ _id: id }, { $inc: Object.fromEntries(Object.entries(by).map(([k, n]) => [`stats.${k}`, n!])) }, { upsert: true }));
  }
  /** Applies a change to a player's stats, writing only what changed. */
  bump(p: Profile, change: (s: Stats) => void) {
    const was = { ...p.stats };
    change(p.stats);
    const inc: Record<string, number> = {}, set: Record<string, unknown> = {};
    for (const k of Object.keys(p.stats) as (keyof Stats)[]) {
      if (p.stats[k] === was[k]) continue;
      if (k === 'games' || k === 'goals' || k === 'worldies' || k === 'roomWins') inc[`stats.${k}`] = p.stats[k] - was[k];
      else set[`stats.${k}`] = p.stats[k];
    }
    const ops = { ...(Object.keys(inc).length && { $inc: inc }), ...(Object.keys(set).length && { $set: set }) };
    if (Object.keys(ops).length) this.save('stats', this.c?.profiles.updateOne({ _id: p.id }, ops as object, { upsert: true }));
  }

  async run(id: string): Promise<SoloState | undefined> { return this.c ? (await this.c.runs.findOne({ _id: id }))?.state : this.runs.get(id); }
  async saveRun(id: string, state: SoloState) {
    if (this.c) await this.c.runs.replaceOne({ _id: id }, { state, expires: new Date(Date.now() + 2 * 86_400_000) }, { upsert: true });
    else this.runs.set(id, structuredClone(state));
  }

  async daily(day: number, deck: Deck, id: string): Promise<DailyRow | undefined> {
    const key = `${day}:${deck}:${id}`;
    const row = this.dailies.get(key) ?? (await this.c?.dailies.findOne({ _id: key }, { projection: { _id: 0 } })) ?? undefined;
    if (row) this.dailies.set(key, row as DailyRow);
    return row as DailyRow | undefined;
  }
  async saveDaily(day: number, deck: Deck, p: Profile, score: number, tiers: Tier[]) {
    const key = `${day}:${deck}:${p.id}`;
    const row: DailyRow = { day, deck, id: p.id, nick: p.nick, kit: p.kit, score, tiers };
    this.dailies.set(key, row);
    this.save('daily', this.c?.dailies.updateOne({ _id: key }, { $setOnInsert: row }, { upsert: true }));
  }
  async leaderboard(day: number, deck: Deck): Promise<LeaderRow[]> {
    const rows = this.c
      ? await this.c.dailies.find({ day, deck }, { projection: { _id: 0 } }).sort({ score: -1 }).limit(50).toArray()
      : [...this.dailies.values()].filter((r) => r.day === day && r.deck === deck).sort((a, b) => b.score - a.score).slice(0, 50);
    return rows.map(({ id, nick, kit, score, tiers }) => ({ id, nick, kit, score, tiers }));
  }
  report(r: Omit<ReportDoc, 'at'>) {
    const doc = { ...r, at: new Date() };
    if (this.c) this.save('report', this.c.reports.insertOne(doc)); else if (this.memoryReports.length < 1000) this.memoryReports.push(doc);
  }
}
