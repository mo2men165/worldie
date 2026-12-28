import { MongoClient, type Collection } from 'mongodb';
import type { Deck, Kit, LeaderRow, Profile, Stats, Tier } from '../shared/types.ts';
import { DEFAULT_KIT, EMPTY_STATS } from '../shared/types.ts';
import { answerKey, answersByKey, noPicks, prompts, type Picks } from './catalog.ts';

export interface DailyRow extends LeaderRow { day: number; deck: Deck }
interface PickDoc { _id: string; plays: number; by: Record<string, number> }
interface ProfileDoc extends Omit<Profile, 'id'> { _id: string }
interface ReportDoc { prompt: string; q: string; text: string; by: string; at: Date }

/**
 * Everything is served from memory and written through to MongoDB.
 * Without MONGODB_URI the game still runs, it just forgets on restart.
 */
export class Store {
  private client?: MongoClient;
  private c?: { profiles: Collection<ProfileDoc>; picks: Collection<PickDoc>; firsts: Collection<{ _id: string }>; dailies: Collection<DailyRow & { _id: string }>; reports: Collection<ReportDoc> };
  private profiles = new Map<string, Profile>();
  private picks = new Map<string, Picks>();
  private firsts = new Set<string>();
  private dailies = new Map<string, DailyRow>();
  private memoryReports: ReportDoc[] = [];
  get persistent() { return !!this.c; }

  async connect(uri?: string) {
    if (!uri) { console.warn('MONGODB_URI is not set: scores and profiles will be lost on restart'); return; }
    this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
    await this.client.connect();
    const db = this.client.db(process.env.MONGODB_DB ?? 'worldie');
    this.c = { profiles: db.collection('profiles'), picks: db.collection('picks'), firsts: db.collection('firsts'), dailies: db.collection('dailies'), reports: db.collection('reports') };
    await this.c.dailies.createIndex({ day: 1, deck: 1, score: -1 });
    for await (const d of this.c.picks.find()) {
      const prompt = prompts.get(d._id);
      if (!prompt) continue;
      const ids = answersByKey(prompt);
      this.picks.set(d._id, { plays: d.plays, by: new Map(Object.entries(d.by ?? {}).filter(([k]) => ids.has(k)).map(([k, v]) => [ids.get(k)!, v])) });
    }
    console.log(`MongoDB connected, ${this.picks.size} prompts have picks`);
  }
  async close() { await this.client?.close(); }

  /** Writes happen in the background: a slow database must not stall a shot. */
  private save(what: string, p: Promise<unknown> | undefined) { p?.catch((e) => console.error(`save ${what} failed:`, e.message)); }

  async profile(id: string, nick: string, kit?: Kit): Promise<Profile> {
    let p = this.profiles.get(id);
    if (!p) {
      const doc = await this.c?.profiles.findOne({ _id: id });
      p = this.profiles.get(id) ?? { id, nick: doc?.nick ?? nick, kit: doc?.kit ?? kit ?? DEFAULT_KIT, stats: { ...EMPTY_STATS, ...doc?.stats } };
      this.profiles.set(id, p);
    }
    return p;
  }
  saveProfile(p: Profile) {
    const { id, ...rest } = p;
    this.save('profile', this.c?.profiles.replaceOne({ _id: id }, rest, { upsert: true }));
  }
  bump(p: Profile, change: (s: Stats) => void) { change(p.stats); this.saveProfile(p); }

  picksFor(prompt: string): Picks { return this.picks.get(prompt) ?? noPicks(); }
  /** Only a player's first answer to a prompt counts, so replays can't skew the numbers. */
  async pick(player: string, prompt: string, answer: number) {
    const key = `${player}:${prompt}`;
    if (this.firsts.has(key)) return;
    this.firsts.add(key);
    if (this.c) {
      try { await this.c.firsts.insertOne({ _id: key }); } catch (e: any) { if (e.code !== 11000) console.error('save first failed:', e.message); return; }
    }
    const p = this.picks.get(prompt) ?? noPicks();
    p.plays++; p.by.set(answer, (p.by.get(answer) ?? 0) + 1);
    this.picks.set(prompt, p);
    this.save('pick', this.c?.picks.updateOne({ _id: prompt }, { $inc: { plays: 1, [`by.${answerKey(prompts.get(prompt)!, answer)}`]: 1 } }, { upsert: true }));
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
