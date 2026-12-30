import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { Deck, Kit, LeaderRow, Profile, SoloMode } from '../../../shared/types.ts';
import { call } from '../net.ts';
import type { Pitch } from '../pitch/engine.ts';
import { sfx } from '../pitch/sound.ts';
import { Avatar, Button, Slam, TIER_COLOR } from './bits.tsx';
import { Sheet } from './Solo.tsx';

export function Home({ me, day, pitch, go, room }: { me: Profile; day: number; pitch: Pitch | null; go: (p: 'kit' | 'board' | 'help' | SoloMode, deck: Deck) => void; room: (code?: string, mode?: string) => void }) {
  const [deck, setDeck] = useState<Deck>((localStorage.getItem('worldie:deck') as Deck) || 'classic');
  const [code, setCode] = useState('');
  const [played, setPlayed] = useState<Record<string, boolean>>({});
  useEffect(() => { void call('board', { deck }).then((r) => r.played && setPlayed(r.played)); }, [deck]);
  const swap = (d: Deck) => { sfx.tap(); setDeck(d); localStorage.setItem('worldie:deck', d); };
  return (
    <>
      <motion.div className="logo" exit={{ opacity: 0, y: -40 }}><Slam text="WORLDIE" tier={5} /><p>The rarer your answer, the better the goal.</p></motion.div>
      <Sheet pitch={pitch} tall>
        <div className="menu-top">
          <button className="me" onClick={() => { sfx.tap(); go('kit', deck); }}><Avatar kit={me.kit} size={48} /><span><b>{me.nick}</b><small>Change name and kit</small></span></button>
          <div className="seg" role="group" aria-label="Prompts"><button aria-pressed={deck === 'classic'} onClick={() => swap('classic')}>Classic</button><button aria-pressed={deck === 'deep'} onClick={() => swap('deep')}>Deep Cuts</button></div>
        </div>
        <div className="friends">
          <div><h2>Play with mates</h2><p>Up to 12 in a room. No sign-up.</p></div>
          <Button onClick={() => room()}>Open a room</Button>
          <form onSubmit={(e) => { e.preventDefault(); if (code.length === 4) room(code); }}><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))} placeholder="CODE" aria-label="Room code" autoComplete="off" /><Button kind="soft" type="submit" disabled={code.length !== 4}>Join</Button></form>
        </div>
        <div className="modes">
          <Mode name="Daily" n={`#${day}`} text={played[deck] ? 'Played. Go again for practice.' : '7 prompts, same for everyone'} color="#e4572e" onClick={() => go('daily', deck)} />
          <Mode name="Endless" n={me.stats.bestEndless ? `Best ${me.stats.bestEndless}` : '♥♥♥'} text="Run out of time 3× and it’s over" color="#1f9e89" onClick={() => go('endless', deck)} />
          <Mode name="Blitz" n={me.stats.bestRush ? `Best ${me.stats.bestRush}` : '60s'} text="One prompt, every answer you know" color="#2f7fd1" onClick={() => go('blitz', deck)} />
        </div>
        <div className="row wrap foot"><Button kind="ghost" onClick={() => go('board', deck)}>Today’s table</Button><Button kind="ghost" onClick={() => go('help', deck)}>How it works</Button></div>
      </Sheet>
    </>
  );
}
const Mode = ({ name, n, text, color, onClick }: { name: string; n: string; text: string; color: string; onClick: () => void }) => <motion.button className="mode" style={{ background: color }} whileHover={{ y: -3 }} whileTap={{ y: 3 }} onClick={() => { sfx.tap(); onClick(); }}><span><b>{name}</b><em>{n}</em></span><small>{text}</small></motion.button>;

const SWATCH = {
  shirt: ['#e4572e', '#c81d3a', '#7a1f3d', '#f2b705', '#1f9e89', '#1c6b3c', '#2f7fd1', '#1d2b6f', '#7fc4e8', '#6b3fa0', '#1b1726', '#fff3d6'],
  trim: ['#fff3d6', '#ffffff', '#1b1726', '#f2b705', '#c81d3a', '#2f7fd1', '#1d2b6f', '#1c6b3c'],
  shorts: ['#1d2b4f', '#1b1726', '#fff3d6', '#c81d3a', '#2f7fd1', '#1c6b3c', '#f2b705', '#e4572e'],
  skin: ['#f6d5b5', '#e8b98c', '#c68a5c', '#a06a42', '#74482c', '#4d3020'],
  hair: ['#2a1a14', '#1b1726', '#6b4226', '#b5793a', '#ecd06f', '#c8452a', '#9a94a6', '#2f7fd1'],
};
export function KitRoom({ me, pitch, onDone }: { me: Profile; pitch: Pitch | null; onDone: (nick: string, kit: Kit) => void }) {
  const [nick, setNick] = useState(me.nick), [kit, setKit] = useState(me.kit);
  const set = (k: Partial<Kit>) => { sfx.tap(); setKit((o) => ({ ...o, ...k })); };
  useEffect(() => { pitch?.setKit(kit); }, [kit, pitch]);
  const Row = ({ k, name }: { k: keyof typeof SWATCH; name: string }) => <fieldset><legend>{name}</legend><div className="swatches">{SWATCH[k].map((c) => <button key={c} type="button" style={{ background: c }} aria-label={`${name} ${c}`} aria-pressed={kit[k] === c} onClick={() => set({ [k]: c })} />)}</div></fieldset>;
  return (
    <Sheet pitch={pitch} tall>
      <div className="kit"><div className="mirror"><Avatar kit={kit} size={150} bounce /><Avatar kit={kit} size={120} front={false} /></div>
        <div className="pickers">
          <label className="field">Name<input value={nick} maxLength={16} onChange={(e) => setNick(e.target.value)} /></label>
          <fieldset><legend>Shirt style</legend><div className="seg">{(['plain', 'stripes', 'hoops', 'sash'] as const).map((s) => <button key={s} type="button" aria-pressed={kit.style === s} onClick={() => set({ style: s })}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div></fieldset>
          <Row k="shirt" name="Shirt" /><Row k="trim" name="Trim" /><Row k="shorts" name="Shorts" /><Row k="skin" name="Skin" /><Row k="hair" name="Hair" />
          <label className="field">Number<input type="number" min={1} max={99} value={kit.number || ''} onChange={(e) => setKit({ ...kit, number: Math.max(0, Math.min(99, Math.floor(+e.target.value))) })} /></label>
        </div></div>
      <Stats me={me} />
      <Button onClick={() => onDone(nick.trim() || me.nick, { ...kit, number: kit.number || 9 })}>Save</Button>
    </Sheet>
  );
}
const Stats = ({ me: { stats: s } }: { me: Profile }) => <dl className="stats">{([['Games', s.games], ['Goals', s.goals], ['Worldies', s.worldies], ['Room wins', s.roomWins], ['Daily streak', s.streak], ['Best daily', s.bestDaily]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

export function Board({ me, first, pitch, onBack }: { me: string; first: Deck; pitch: Pitch | null; onBack: () => void }) {
  const [deck, setDeck] = useState(first), [rows, setRows] = useState<LeaderRow[] | null>(null), [back, setBack] = useState(0), [today, setToday] = useState(0);
  useEffect(() => { let on = true; setRows(null); void call('board', { deck, ...(back ? { day: today - back } : {}) }).then((r) => { if (!on) return; setRows(r.rows ?? []); if (!back && r.day) setToday(r.day); }); return () => { on = false; }; }, [deck, back]);
  return (
    <Sheet pitch={pitch} tall>
      <div className="menu-top"><h2>{back ? (back === 1 ? 'Yesterday' : `${back} days ago`) : 'Today’s table'}</h2><div className="seg"><button aria-pressed={deck === 'classic'} onClick={() => setDeck('classic')}>Classic</button><button aria-pressed={deck === 'deep'} onClick={() => setDeck('deep')}>Deep Cuts</button></div></div>
      {rows?.length ? <ol className="table big">{rows.map((r, i) => <motion.li key={r.id} className={r.id === me ? 'me' : ''} initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i, 12) * 0.04 }}><u>{i + 1}</u><Avatar kit={r.kit} size={38} /><span>{r.nick}</span><em>{r.tiers.map((t, k) => <i key={k} style={{ background: TIER_COLOR[t] }} />)}</em><b>{r.score}</b></motion.li>)}</ol> : <p className="wait">{rows ? (back ? 'Nobody played that day.' : 'Nobody has played today. Set the pace.') : 'Loading…'}</p>}
      <div className="row wrap"><Button onClick={onBack}>Back</Button><Button kind="soft" onClick={() => setBack(back + 1)} disabled={back >= 30}>Day before</Button>{back > 0 && <Button kind="soft" onClick={() => setBack(back - 1)}>Day after</Button>}</div>
    </Sheet>
  );
}

export function Help({ pitch, onBack }: { pitch: Pitch | null; onBack: () => void }) {
  const show = (t: 1 | 2 | 3 | 4 | 5) => void pitch?.shoot(t);
  return (
    <Sheet pitch={pitch} tall>
      <h2>How it works</h2>
      <p>You get a prompt, like “Name a player who has played for Arsenal”. Any correct answer scores, and answers fewer fans would think of score more. Tap a finish to see it.</p>
      <div className="finishes">{(['Tap-in', 'Tidy finish', 'Volley', 'Rocket', 'Worldie'] as const).map((n, i) => <button key={n} style={{ background: TIER_COLOR[i + 1] }} onClick={() => show((i + 1) as 1)}><b>{n}</b><small>{['The answer everyone gives', 'Still pretty common', 'Good shout', 'Proper ball knowledge', 'Nobody else had that'][i]}</small></button>)}</div>
      <p><b>It’s about the prompt, not the player.</b> Ronaldo is a tap-in for Real Madrid. As a Serie A top scorer, he’s a very good goal.</p>
      <p><b>Keep trying.</b> A wrong answer costs you nothing but time. Surnames are fine, and accents don’t matter, and if you misspell a right answer we’ll ask if that’s who you meant.</p>
      <p><b>Values are fixed.</b> An answer is always worth the same for that prompt, whoever says it and however often.</p>
      <Button onClick={onBack}>Back</Button>
    </Sheet>
  );
}
