export type Deck = 'classic' | 'deep';
export type SoloMode = 'daily' | 'endless' | 'blitz';
export type RoomMode = 'shootout' | 'hotball';
/** 0 = no goal. 1..5 = the finish, from tap-in to worldie. */
export type Tier = 0 | 1 | 2 | 3 | 4 | 5;
export const TIER_NAMES = ['No goal', 'Tap-in', 'Tidy finish', 'Volley', 'Rocket', 'Worldie'] as const;

export interface Kit { shirt: string; trim: string; shorts: string; skin: string; hair: string; number: number; style: 'plain' | 'stripes' | 'hoops' | 'sash' }
export const DEFAULT_KIT: Kit = { shirt: '#e4572e', trim: '#fff3d6', shorts: '#1d2b4f', skin: '#c68a5c', hair: '#2a1a14', number: 9, style: 'plain' };

export interface Goal { ok: true; answer: string; tier: Tier; points: number; pct: number }
export interface Miss { ok: false; reason: 'spelling' | 'wrong' | 'unknown' | 'used' | 'timeout' | 'skip'; /** Who we think they meant. For 'spelling' it is a right answer, waiting for a yes. */ heard?: string; /** The prompt is over, not just this attempt. */ final: boolean }
export type Verdict = Goal | Miss;

export interface Prompt { id: string; q: string; left?: number }
export interface Reveal { common: { name: string; pct: number }[]; worldies: { name: string; pct: number }[]; total: number }

export interface SoloView {
  mode: SoloMode; deck: Deck; index: number; total: number | null; score: number; lives: number | null; combo: number;
  prompt: Prompt | null; msLeft: number; history: HistoryItem[]; over: boolean; practice: boolean; day?: number;
}
export interface HistoryItem { q: string; answer: string | null; tier: Tier; points: number }
export interface SoloReply { verdict: Verdict; view: SoloView; reveal?: Reveal; best?: boolean }

export interface LeaderRow { id: string; nick: string; kit: Kit; score: number; tiers: Tier[] }
export interface Stats { games: number; goals: number; worldies: number; bestDaily: number; bestEndless: number; bestBlitz: number; /** Blitz since every answer has had one fixed value. `bestBlitz` holds older scores, which streaks could triple. */ bestRush: number; roomWins: number; streak: number; lastDay: number }
export const EMPTY_STATS: Stats = { games: 0, goals: 0, worldies: 0, bestDaily: 0, bestEndless: 0, bestBlitz: 0, bestRush: 0, roomWins: 0, streak: 0, lastDay: 0 };
export interface Profile { id: string; nick: string; kit: Kit; stats: Stats }

export interface RoomSettings { mode: RoomMode; deck: Deck; rounds: number; seconds: number; lives: number }
export interface RoomPlayer {
  id: string; nick: string; kit: Kit; online: boolean; score: number; lives: number; locked: boolean;
  result?: Verdict; tiers: Tier[];
}
export interface RoomView {
  code: string; host: string; phase: 'lobby' | 'answer' | 'reveal' | 'passing' | 'blast' | 'over'; settings: RoomSettings;
  players: RoomPlayer[]; round: number; prompt: Prompt | null; msLeft: number; reveal?: Reveal;
  holder?: string; heat?: 0 | 1 | 2; used?: string[]; blasted?: string; winner?: string;
  /** The two players who gave the same answer most often. */
  twins?: { ids: string[]; n: number };
}
export type RoomEvent =
  | { type: 'verdict'; id: string; verdict: Verdict }
  | { type: 'typing'; id: string; text: string }
  | { type: 'emote'; id: string; emote: string };
export const EMOTES = ['👏', '😂', '😱', '🔥', '🐐', '💀', '🤌', '🥶'];
