import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EMOTES, TIER_NAMES, type RoomEvent, type RoomPlayer, type RoomView, type Verdict } from '../../../shared/types.ts';
import { call, insist, socket } from '../net.ts';
import type { Pitch } from '../pitch/engine.ts';
import { sfx } from '../pitch/sound.ts';
import { AnswerBox, Avatar, Button, Clock, Count, pctText, RevealList, Slam, TIER_COLOR } from './bits.tsx';
import { Claim, missText, Sheet } from './Solo.tsx';

export function Room({ first, me, pitch, onExit, say }: { first: RoomView; me: string; pitch: Pitch | null; onExit: () => void; say: (t: string) => void }) {
  const [room, setRoom] = useState(first);
  const [mine, setMine] = useState<Verdict | null>(null);
  const [shake, setShake] = useState(0);
  const [bad, setBad] = useState('');
  const [typing, setTyping] = useState('');
  const [pass, setPass] = useState<{ id: string; v: Verdict; n: number } | null>(null);
  const [emotes, setEmotes] = useState<{ n: number; id: string; e: string }[]>([]);
  const n = useRef(0), tried = useRef('');
  useEffect(() => { const t = setInterval(() => socket.volatile.emit('room:ping'), 15_000); return () => clearInterval(t); }, []);

  useEffect(() => {
    const state = (v: RoomView) => setRoom(v);
    const event = (e: RoomEvent) => {
      if (e.type === 'verdict') {
        if (e.id === me) setMine(e.verdict);
        if (!e.verdict.ok && e.verdict.reason === 'spelling') { sfx.pop(); setShake((s) => s + 1); return; }
        if (!e.verdict.ok && !e.verdict.final && e.id === me) { setShake((s) => s + 1); if (e.verdict.reason !== 'used') setBad(tried.current); }
        setPass({ id: e.id, v: e.verdict, n: ++n.current }); setTyping('');
      } else if (e.type === 'typing') setTyping(e.text);
      else { const k = ++n.current; sfx.pop(); setEmotes((l) => [...l.slice(-14), { n: k, id: e.id, e: e.emote }]); setTimeout(() => setEmotes((l) => l.filter((x) => x.n !== k)), 2400); }
    };
    socket.on('room:state', state); socket.on('room:event', event);
    return () => { socket.off('room:state', state); socket.off('room:event', event); };
  }, [me]);
  useEffect(() => { if (room.phase === 'answer') setBad(''); setMine(null); setTyping(''); setPass(null); if (room.phase === 'answer' || room.phase === 'passing') sfx.whistle(); if (room.phase === 'over') { sfx.whistle(3); pitch?.confetti(220); if (room.winner === me) sfx.fanfare(); } }, [room.round, room.phase]);

  const suggest = mine && !mine.ok && mine.reason === 'spelling' ? mine.heard : undefined;
  const answer = async (text: string | null) => { if (text) tried.current = text; const r = await call('room:answer', { text }); if (r.error) say(r.error); };
  const leave = () => { void call('room:leave'); onExit(); };
  const self = room.players.find((p) => p.id === me);
  const host = room.host === me;
  const shootout = room.settings.mode === 'shootout';

  return (
    <>
      <header className="hud">
        <button className="round" onClick={leave} aria-label="Leave room">✕</button>
        <div className="hud-mid"><span className="combo">{room.phase === 'lobby' ? 'Dressing room' : shootout ? `Round ${room.round} of ${room.settings.rounds}` : 'Hot Ball'}</span></div>
        <div className="score"><small>Room</small><b>{room.code}</b></div>
      </header>

      <AnimatePresence mode="wait">
        {room.phase === 'lobby' && <Lobby key="lobby" {...{ room, me, host, pitch, say, emotes }} />}
        {room.phase === 'answer' && room.prompt && self && (
          <Sheet key={`a${room.round}`} pitch={pitch}>
            <Clock ms={room.msLeft} total={room.settings.seconds} id={`r${room.round}`} />
            {self.locked
              ? <div className="answer"><h2>{room.prompt.q}</h2><p className="wait">{mine?.ok ? `Locked in: ${mine.answer}` : 'You’re in'}. Waiting for the others…</p></div>
              : <AnswerBox q={room.prompt.q} shakeKey={shake} note={mine && !mine.ok ? `${missText(mine)}. Keep trying!` : 'The rarer the answer, the better the goal'} suggest={suggest} onShoot={(t) => void answer(t)} onSkip={() => void answer(null)} />}
            <Locks players={room.players} />
          </Sheet>
        )}
        {room.phase === 'reveal' && <Reveals key={`v${room.round}`} {...{ room, me, pitch, say, bad }} />}
        {(room.phase === 'passing' || room.phase === 'blast') && <HotBall key="hot" {...{ room, me, pitch, typing, pass, shake, emotes, suggest, answer }} />}
        {room.phase === 'over' && <Over key="over" {...{ room, me, host, pitch, leave }} />}
      </AnimatePresence>
      {room.phase !== 'lobby' && room.phase !== 'passing' && room.phase !== 'blast' && <Floating emotes={emotes} players={room.players} />}
      {room.phase !== 'answer' && room.phase !== 'passing' && <div className="emotes">{EMOTES.map((e) => <button key={e} onClick={() => void call('room:emote', { emote: e })} aria-label={`Send ${e}`}>{e}</button>)}</div>}
    </>
  );
}

const Floating = ({ emotes, players }: { emotes: { n: number; id: string; e: string }[]; players: RoomPlayer[] }) => (
  <div className="floating" aria-hidden><AnimatePresence>{emotes.map((x) => <motion.span key={x.n} style={{ left: `${12 + ((x.n * 37) % 76)}%` }} initial={{ y: 40, opacity: 0, scale: 0.4 }} animate={{ y: -260, opacity: [0, 1, 1, 0], scale: 1.1 }} transition={{ duration: 2.3, ease: 'easeOut' }}>{x.e}<small>{players.find((p) => p.id === x.id)?.nick}</small></motion.span>)}</AnimatePresence></div>
);
const Locks = ({ players }: { players: RoomPlayer[] }) => <ul className="locks">{players.filter((p) => p.online).map((p) => <motion.li key={p.id} animate={p.locked ? { y: [0, -9, 0] } : {}} className={p.locked ? 'on' : ''}><Avatar kit={p.kit} size={34} /><span>{p.nick}</span></motion.li>)}</ul>;

function Lobby({ room, me, host, pitch, say, emotes }: { room: RoomView; me: string; host: boolean; pitch: Pitch | null; say: (t: string) => void; emotes: { n: number; id: string; e: string }[] }) {
  const s = room.settings;
  const set = (x: object) => { sfx.tap(); void call('room:settings', x); };
  const start = async () => { const r = await call('room:start'); if (r.error) say(r.error); };
  const invite = async () => {
    const url = `${location.origin}/?room=${room.code}`;
    try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Worldie', text: `Join my Worldie room: ${room.code}`, url }); else { await navigator.clipboard.writeText(url); say('Invite link copied'); } } catch (e) { if ((e as Error).name !== 'AbortError') say(`Tell them the code: ${room.code}`); }
  };
  const Pick = ({ name, options, value, k }: { name: string; options: [any, string][]; value: any; k: string }) => (
    <fieldset disabled={!host}><legend>{name}</legend><div className="seg">{options.map(([v, l]) => <button key={l} type="button" aria-pressed={v === value} onClick={() => set({ [k]: v })}>{l}</button>)}</div></fieldset>
  );
  return (
    <Sheet pitch={pitch} tall>
      <div className="code-row"><div className="code" aria-label={`Room code ${room.code}`}>{[...room.code].map((c, i) => <motion.span key={i} initial={{ rotateX: 90 }} animate={{ rotateX: 0 }} transition={{ delay: i * 0.08 }}>{c}</motion.span>)}</div><Button kind="soft" onClick={() => void invite()}>Invite</Button></div>
      <ul className="bench"><AnimatePresence>{room.players.map((p) => (
        <motion.li key={p.id} layout initial={{ scale: 0, y: 30 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 18 }}>
          <AnimatePresence>{emotes.filter((e) => e.id === p.id).slice(-1).map((e) => <motion.i key={e.n} className="bubble" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>{e.e}</motion.i>)}</AnimatePresence>
          <Avatar kit={p.kit} size={72} /><span>{p.nick}{p.id === me ? ' (you)' : ''}</span>{p.id === room.host && <em>Captain</em>}
        </motion.li>))}</AnimatePresence></ul>
      <Pick name="Game" k="mode" value={s.mode} options={[['shootout', 'Shootout'], ['hotball', 'Hot Ball']]} />
      <p className="hint">{s.mode === 'shootout' ? 'Everyone answers the same prompt in secret, then you watch each other’s goals.' : 'Name an answer to pass the ball. Don’t be holding it when it blows.'}</p>
      <div className="pair">
        <Pick name="Prompts" k="deck" value={s.deck} options={[['classic', 'Classic'], ['deep', 'Deep Cuts']]} />
        {s.mode === 'shootout' ? <Pick name="Rounds" k="rounds" value={s.rounds} options={[[5, '5'], [7, '7'], [10, '10'], [15, '15']]} /> : <Pick name="Lives" k="lives" value={s.lives} options={[[1, '1'], [2, '2'], [3, '3'], [5, '5']]} />}
        {s.mode === 'shootout' && <Pick name="Seconds" k="seconds" value={s.seconds} options={[[15, '15'], [25, '25'], [40, '40']]} />}
      </div>
      {host ? <Button onClick={() => void start()} disabled={s.mode === 'hotball' && room.players.length < 2}>{s.mode === 'hotball' && room.players.length < 2 ? 'Needs 2 players' : 'Kick off'}</Button> : <p className="wait">Waiting for {room.players.find((p) => p.id === room.host)?.nick ?? 'the captain'} to kick off…</p>}
    </Sheet>
  );
}

/** Long enough to read who said what before the next prompt. */
const READ_MS = 3800;

/** Everyone's shot, worst to best, in their own kit. Players who said the same thing score it together. */
function Reveals({ room, me, pitch, say, bad }: { room: RoomView; me: string; pitch: Pitch | null; say: (t: string) => void; bad: string }) {
  const [frozen] = useState(room);
  const order = useMemo(() => {
    const shots = new Map<string, RoomPlayer[]>();
    for (const p of frozen.players) if (p.result) { const k = p.result.ok ? p.result.answer : `-${p.id}`; shots.set(k, [...(shots.get(k) ?? []), p]); }
    return [...shots.values()].sort((a, b) => pts(a[0]) - pts(b[0]));
  }, [frozen]);
  const [i, setI] = useState(0);
  const [hit, setHit] = useState(false);
  const [snap, setSnap] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    // The room moves on once everybody has seen everything, however long their goals took to play.
    const seen = () => { if (live) { setReady(true); void insist('room:watched', { round: frozen.round }, () => live); } };
    // Nothing plays in a tab nobody is looking at, so don't keep the others waiting for it.
    const away = () => { if (document.hidden) seen(); };
    const run = async () => {
      for (let k = 0; k < order.length && live; k++) {
        const [p, ...mates] = order[k], v = p.result!;
        setI(k); setHit(false);
        if (mates.length) { setSnap(true); sfx.snap(); await wait(1900); if (!live) return; setSnap(false); }
        const t0 = performance.now();
        if (v.ok) await pitch?.shoot(v.tier, { kit: p.kit, mates: mates.map((x) => x.kit), quick: v.tier < 5 && order.length > 3 }, () => live && setHit(true));
        else { setHit(true); await wait(900); }
        if (live) { setHit(true); await wait(Math.max(350, 2300 - (performance.now() - t0))); }
      }
      if (!live) return;
      setI(order.length); await wait(READ_MS); seen();
    };
    void run(); away();
    document.addEventListener('visibilitychange', away);
    return () => { live = false; document.removeEventListener('visibilitychange', away); pitch?.stop(); };
  }, []);
  const group = order[i], v = group?.[0].result, done = i >= order.length;
  const table = [...frozen.players].map((x) => { const k = order.findIndex((g) => g.includes(x)), counted = k < i || (k === i && hit); return { ...x, shown: x.score - (counted ? 0 : pts(x)), counted }; }).sort((a, b) => b.shown - a.shown);
  const mine = frozen.players.find((x) => x.id === me)?.result;
  return (
    <>
      <AnimatePresence>
        {snap && group && <motion.div key={`snap${i}`} className="slam-wrap snap" exit={{ opacity: 0, scale: 1.2 }}>
          <Slam text="SNAP!" tier={4} />
          <div className="pals">{group.slice(0, 6).map((p, k) => { const dir = k % 2 ? 1 : -1; return <motion.div key={p.id} initial={{ x: dir * 260, rotate: dir * 20 }} animate={{ x: [dir * 260, dir * -10, 0], rotate: [dir * 20, dir * -12, 0] }} transition={{ duration: 0.55, times: [0, 0.7, 1], delay: 0.25 }}><Avatar kit={p.kit} size={92} pose="joyA" /></motion.div>; })}</div>
          <motion.p className="chain" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.75, type: 'spring', stiffness: 500, damping: 16 }}>{names(group)} said the same thing</motion.p>
        </motion.div>}
        {group && v && hit && <motion.div key={group[0].id} className="slam-wrap" exit={{ opacity: 0 }}><Slam text={v.ok ? TIER_NAMES[v.tier].toUpperCase() : 'NO GOAL'} tier={v.ok ? v.tier : 0} size={v.ok && v.tier === 5 ? 'big' : 'mid'} /></motion.div>}
      </AnimatePresence>
      <Sheet pitch={pitch}>
        <p className="quiet">{frozen.prompt?.q}</p>
        {group && v && <motion.div className="caption" key={group[0].id} initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }}><div className="faces">{group.slice(0, 3).map((p) => <Avatar key={p.id} kit={p.kit} size={46} />)}</div><div><small>{names(group)}</small><h3>{v.ok ? v.answer : missText(v)}</h3>{v.ok && <p>{pctText(v.pct)} say that</p>}</div>{v.ok && hit && <motion.b className="plus" style={{ color: TIER_COLOR[v.tier] }} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 14 }}>+{v.points}{group.length > 1 && <small>each</small>}</motion.b>}</motion.div>}
        <ol className="table">{table.map((x) => <motion.li layout key={x.id} transition={{ type: 'spring', stiffness: 420, damping: 34 }} className={x.id === me ? 'me' : ''}><i style={{ background: x.counted ? TIER_COLOR[x.result?.ok ? x.result.tier : 0] : 'transparent' }} /><span>{x.nick}{done && x.result?.ok && <em className="said">{x.result.answer}</em>}</span><b><Count to={x.shown} /></b></motion.li>)}</ol>
        {done && frozen.reveal && <RevealList reveal={frozen.reveal} />}
        {done && mine && !mine.ok && <Claim prompt={frozen.prompt?.id} text={bad} say={say} />}
        {ready && frozen.players.length > 1 && <p className="wait">Waiting for the others…</p>}
      </Sheet>
    </>
  );
}
const pts = (p: RoomPlayer) => (p.result?.ok ? p.result.points : 0);
const names = (g: RoomPlayer[]) => (g.length < 3 ? g.map((p) => p.nick).join(' and ') : `${g.slice(0, -1).map((p) => p.nick).join(', ')} and ${g.at(-1)!.nick}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function HotBall({ room, me, pitch, typing, pass, shake, emotes, suggest, answer }: { suggest?: string; answer: (t: string) => Promise<void>; room: RoomView; me: string; pitch: Pitch | null; typing: string; pass: { id: string; v: Verdict; n: number } | null; shake: number; emotes: { n: number; id: string; e: string }[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 320 });
  const [mineTyped, setMineTyped] = useState('');
  useEffect(() => { const o = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height })); o.observe(box.current!); return () => o.disconnect(); }, []);
  const mine = room.holder === me && room.phase === 'passing', blast = room.phase === 'blast';
  useEffect(() => { if (blast) { sfx.boom(); pitch?.boom(); } }, [blast, pitch]);
  useEffect(() => { setMineTyped(''); if (pass?.v.ok) { sfx.kick(0.8); sfx.score(pass.v.tier * 2); } else if (pass) sfx.save(); }, [pass?.n]);
  useEffect(() => { if (blast) return; const gap = [900, 480, 210][room.heat ?? 0]; const t = setInterval(() => sfx.tick((room.heat ?? 0) > 1), gap); return () => clearInterval(t); }, [room.heat, blast]);
  const n = room.players.length;
  const at = (id?: string) => { const i = Math.max(0, room.players.findIndex((p) => p.id === id)), a = (i / n) * Math.PI * 2 - Math.PI / 2; if (size.h < 170) return { x: (size.w * (i + 0.5)) / n, y: size.h / 2 }; return { x: size.w / 2 + Math.cos(a) * (size.w / 2 - 54), y: size.h / 2 + Math.sin(a) * (size.h / 2 - 54) }; };
  const ball = at(room.holder), speech = mine ? mineTyped : typing;
  return (
    <motion.div className="hotball" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className={`ring h${room.heat}`} ref={box} animate={blast ? { x: [0, -16, 14, -9, 6, 0] } : {}} transition={{ duration: 0.5 }}>
        {room.players.map((p) => { const { x, y } = at(p.id), out = p.lives <= 0; return (
          <div key={p.id} className={`seat ${out ? 'out' : ''} ${p.id === room.holder && !blast ? 'hold' : ''}`} style={{ left: x, top: y }}>
            <AnimatePresence>{emotes.filter((e) => e.id === p.id).slice(-1).map((e) => <motion.i key={e.n} className="bubble" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>{e.e}</motion.i>)}</AnimatePresence>
            {p.id === room.holder && speech && !blast && <span className="speech">{speech}</span>}
            <AnimatePresence>{pass?.id === p.id && !blast && <motion.span key={pass.n} className={`speech ${pass.v.ok ? 'good' : 'bad'}`} initial={{ scale: 0.4, y: 10 }} animate={{ scale: 1, y: 0 }} exit={{ opacity: 0 }}>{pass.v.ok ? pass.v.answer : missText(pass.v)}</motion.span>}</AnimatePresence>
            <motion.div animate={blast && room.blasted === p.id ? { y: [0, -70, 0], rotate: [0, 360, 720] } : {}} transition={{ duration: 0.9 }}><Avatar kit={blast && room.blasted === p.id ? { ...p.kit, shirt: '#3a3344', shorts: '#2b2440', skin: '#4a3f3a' } : p.kit} size={78} pose={blast && room.blasted === p.id ? 'slump' : p.id === room.holder ? 'ready' : 'stand'} /></motion.div>
            <b>{p.nick}</b><span className="hearts" aria-label={`${p.lives} lives`}>{'♥'.repeat(Math.max(0, p.lives))}{'♡'.repeat(Math.max(0, room.settings.lives - p.lives))}</span>
          </div>); })}
        {!blast && <motion.div className={`bomb h${room.heat}`} initial={false} animate={{ x: ball.x, y: ball.y, scale: [1, 1.5, 1], rotate: (room.used?.length ?? 0) * 360 }} transition={{ type: 'spring', stiffness: 210, damping: 20, scale: { duration: 0.35 } }}><Bomb /></motion.div>}
        <div className="middle">{blast ? <Slam text="BOOM!" tier={4} size="mid" /> : <p>{room.used?.length ? `${room.used.length >= 12 ? 'Loads' : room.used.length} said so far` : 'Pass it!'}</p>}</div>
      </motion.div>
      {room.prompt && <Sheet pitch={pitch}>
        {blast ? <div className="answer"><h2>{room.players.find((p) => p.id === room.blasted)?.nick} got caught</h2><p className="wait">New ball coming up…</p></div>
          : <AnswerBox q={room.prompt.q} tag={mine ? 'You’ve got it!' : `${room.players.find((p) => p.id === room.holder)?.nick}’s ball`} disabled={!mine} cta="Pass" shakeKey={shake} note={room.used?.length ? `Gone: ${room.used.slice(-5).join(', ')}` : 'Any answer works. Just be quick.'} onType={(t) => { setMineTyped(t); socket.volatile.emit('room:typing', { text: t }); }} suggest={suggest} onShoot={(t) => void answer(t)} />}
      </Sheet>}
    </motion.div>
  );
}
const Bomb = () => <svg viewBox="0 0 16 18" width="44" height="50" shapeRendering="crispEdges" aria-hidden><path fill="#1b1726" d="M5 5h6v1h2v1h1v2h1v5h-1v2h-2v1H4v-1H2v-2H1V9h1V7h1V6h2z" /><path fill="#fff" d="M5 6h6v1h2v2h1v5h-1v2h-2v1H5v-1H3v-2H2V9h1V7h2z" /><path fill="#2b2440" d="M6 9h4v1h1v2h-1v1H6v-1H5v-2h1zM2 9h1v3H2zM13 9h1v3h-1zM5 15h1v1H5zM10 15h1v1h-1zM7 6h2v1H7z" /><path fill="#8a5a3a" d="M8 3h1v3H8zM9 2h2v1H9z" /><path className="spark" fill="#f2b705" d="M11 0h2v1h1v2h-1v1h-2V3h-1V1h1z" /></svg>;

function Over({ room, me, host, pitch, leave }: { room: RoomView; me: string; host: boolean; pitch: Pitch | null; leave: () => void }) {
  const hot = room.settings.mode === 'hotball';
  const rank = [...room.players].sort((a, b) => (hot ? b.lives - a.lives : 0) || b.score - a.score);
  const twins = room.twins && room.twins.ids.map((id) => room.players.find((p) => p.id === id)).filter((p) => !!p);
  const podium = [rank[1], rank[0], rank[2]].filter(Boolean);
  return (
    <Sheet pitch={pitch} tall>
      <div className="final"><small>{hot ? 'Last one standing' : 'Full time'}</small><h2>{rank[0]?.id === me ? 'You win!' : `${rank[0]?.nick} wins`}</h2></div>
      <div className="podium">{podium.map((p) => { const place = rank.indexOf(p); return <motion.div key={p.id} className={`p${place}`} initial={{ y: 120, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 20, delay: 0.9 - place * 0.35 }}><Avatar kit={p.kit} size={place ? 66 : 86} pose="stand" bounce={!place} /><b>{p.nick}</b><span>{place + 1}</span></motion.div>; })}</div>
      <ol className="table">{rank.map((p) => <li key={p.id} className={p.id === me ? 'me' : ''}><span>{p.nick}</span><em>{p.tiers.slice(-10).map((t, i) => <i key={i} style={{ background: TIER_COLOR[t] }} />)}</em><b>{p.score}</b></li>)}</ol>
      {twins?.length === 2 && <p className="twins"><Avatar kit={twins[0].kit} size={40} /><Avatar kit={twins[1].kit} size={40} /><span><b>Great minds:</b> {names(twins)} gave the same answer {room.twins!.n === 1 ? 'once' : room.twins!.n === 2 ? 'twice' : `${room.twins!.n} times`}</span></p>}
      <div className="row wrap">{host ? <><Button onClick={() => void call('room:start')}>Rematch</Button><Button kind="soft" onClick={() => void call('room:lobby')}>Change game</Button></> : <p className="wait">The captain can start a rematch</p>}<Button kind="ghost" onClick={leave}>Leave</Button></div>
    </Sheet>
  );
}
