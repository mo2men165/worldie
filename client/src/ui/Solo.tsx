import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TIER_NAMES, type Deck, type Miss, type SoloMode, type SoloReply, type SoloView, type Verdict } from '../../../shared/types.ts';
import { call, insist } from '../net.ts';
import type { Pitch } from '../pitch/engine.ts';
import { sfx } from '../pitch/sound.ts';
import { AnswerBox, Button, Clock, Count, Meter, pctText, RevealList, Slam, TIER_COLOR } from './bits.tsx';

export const missText = (m: Miss) => m.reason === 'spelling' ? `Did you mean ${m.heard}?` : m.reason === 'wrong' ? `Wrong answer: ${m.heard} doesn’t fit` : m.reason === 'used' ? `You already had ${m.heard}` : m.reason === 'unknown' ? 'Wrong answer: we don’t know that name' : m.reason === 'timeout' ? 'Out of time' : 'Skipped';
const MODE = { daily: 'Daily', endless: 'Endless', blitz: 'Blitz' };
const SQUARE = ['❌', '⬜', '🟩', '🟦', '🟧', '🌟'];

export function Solo({ mode, deck, day, pitch, onExit, onBoard, say }: { mode: SoloMode; deck: Deck; day: number; pitch: Pitch | null; onExit: () => void; onBoard: () => void; say: (t: string) => void }) {
  const [view, setView] = useState<SoloView | null>(null);
  const [stage, setStage] = useState<'intro' | 'ask' | 'shot' | 'result' | 'done'>('intro');
  const [reply, setReply] = useState<SoloReply | null>(null);
  const [slam, setSlam] = useState<Verdict | null>(null);
  const [note, setNote] = useState('');
  const [shake, setShake] = useState(0);
  const [bad, setBad] = useState('');
  const [suggest, setSuggest] = useState('');
  const [feed, setFeed] = useState<{ id: number; text: string; tier: number }[]>([]);
  const busy = useRef(false), alive = useRef(true), at = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const next = useCallback(async () => {
    const r = await insist<{ view: SoloView }>('solo:next', {}, () => alive.current);
    if (!alive.current) return;
    if (r.error) { say(r.error); return onExit(); }
    setView(r.view); setReply(null); setSlam(null); setNote(''); setBad(''); setSuggest(''); setStage('ask'); sfx.whistle();
  }, [onExit, say]);
  const begin = useCallback(async () => {
    setStage('intro'); setReply(null); setFeed([]); setSlam(null);
    const r = await insist<{ view: SoloView }>('solo:start', { mode, deck }, () => alive.current);
    if (!alive.current) return;
    if (r.error) { say(r.error); return onExit(); }
    setView(r.view);
    setTimeout(() => alive.current && (r.view.msLeft > 0 ? setStage('ask') : void next()), 1500);
  }, [mode, deck, next, onExit, say]);
  useEffect(() => { void begin(); }, [begin]);

  const send = useCallback(async (text: string | null) => {
    if (busy.current) return;
    busy.current = true;
    const r = await insist<SoloReply>('solo:answer', { text, index: at.current }, () => alive.current);
    busy.current = false;
    if (!alive.current) return;
    if (r.error) return say(r.error);
    if (!r.verdict) return;
    const v = r.verdict;
    setView(r.view);
    setSuggest(!v.ok && v.reason === 'spelling' ? v.heard! : '');
    if (!v.ok && v.reason === 'spelling') { sfx.pop(); setNote(''); setShake((s) => s + 1); return; }

    if (mode === 'blitz') {
      if (v.ok) {
        void pitch?.shoot(v.tier, { quick: true }); sfx.score(r.view.combo);
        setFeed((f) => [{ id: Date.now(), text: `${v.answer}  +${v.points}`, tier: v.tier }, ...f].slice(0, 5)); setNote(''); setShake((s) => s + 1);
      } else if (!v.final) { sfx.save(); setNote(missText(v)); setShake((s) => s + 1); }
      else { sfx.whistle(3); setReply(r); setStage('done'); if (r.view.score) pitch?.confetti(); }
      return;
    }
    if (!v.ok && !v.final) {
      sfx.save(); setNote(`${missText(v)}. Keep trying!`); setBad(text ?? ''); setShake((s) => s + 1);
      return;
    }
    setReply(r); setStage('shot');
    if (v.ok) await pitch?.shoot(v.tier, {}, () => alive.current && setSlam(v));
    else { sfx.whistle(2); pitch?.slump(); setSlam(v); await new Promise((d) => setTimeout(d, 1100)); }
    if (alive.current) setStage('result');
  }, [mode, pitch, say]);

  useEffect(() => {
    if (stage !== 'result') return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); advance(); } };
    const t = setTimeout(() => addEventListener('keydown', key), 250);
    return () => { clearTimeout(t); removeEventListener('keydown', key); };
  });
  const advance = () => {
    if (reply?.view.over) { setStage('done'); if (reply.best) { sfx.fanfare(); pitch?.confetti(); } } else void next();
  };

  at.current = view?.index ?? 0;
  const v = reply?.verdict;
  return (
    <>
      <header className="hud">
        <button className="round" onClick={onExit} aria-label="Leave match">✕</button>
        <div className="hud-mid">{view && (view.total ? <Dots view={view} /> : view.lives !== null ? <span className="lives" aria-label={`${view.lives} lives`}>{[0, 1, 2].map((i) => <motion.i key={i} animate={i < view.lives! ? { scale: 1, opacity: 1 } : { scale: [1.7, 0.7], opacity: 0.3 }}>♥</motion.i>)}</span> : <span className="combo">{view.combo > 1 ? `×${(1 + Math.min(view.combo - 1, 8) * 0.25).toFixed(2).replace(/0$/, '')}` : 'Blitz'}</span>)}</div>
        <div className="score"><small>Score</small><b><Count to={view?.score ?? 0} /></b></div>
      </header>

      <AnimatePresence>{slam && stage !== 'done' && (
        <motion.div className="slam-wrap" key="slam" exit={{ opacity: 0, scale: 0.9 }}>
          {slam.ok ? <><Slam text={TIER_NAMES[slam.tier].toUpperCase() + (slam.tier === 5 ? '!' : '')} tier={slam.tier} />{slam.tier >= 4 && view && view.combo > 1 && <motion.p className="chain" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.5, type: 'spring' }}>{view.combo} screamers in a row</motion.p>}</> : <Slam text={slam.reason === 'timeout' ? 'TOO SLOW' : 'SKIPPED'} tier={0} size="mid" />}
        </motion.div>)}
      </AnimatePresence>

      {mode === 'blitz' && stage === 'ask' && <ul className="feed" aria-live="polite"><AnimatePresence initial={false}>{feed.map((f) => <motion.li key={f.id} layout initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ opacity: 0 }} style={{ background: TIER_COLOR[f.tier] }}>{f.text}</motion.li>)}</AnimatePresence></ul>}

      <AnimatePresence mode="wait">
        {stage === 'intro' && (
          <motion.div key="intro" className="intro" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 1.1 }}>
            <Slam text={mode === 'daily' ? `DAILY ${day}` : MODE[mode].toUpperCase()} tier={4} />
            <motion.p initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.35 }}>{view?.practice ? 'Practice run. Your first score today still stands.' : mode === 'daily' ? '7 prompts. Same for everyone.' : mode === 'endless' ? 'Run out of time three times and it’s over.' : 'One prompt, 60 seconds, as many as you can.'}</motion.p>
          </motion.div>
        )}
        {stage === 'ask' && view?.prompt && (
          <Sheet key={`ask${view.index}`} pitch={pitch}>
            <Clock ms={view.msLeft} total={mode === 'blitz' ? 60 : 25} id={`${view.index}`} onZero={() => void send(null)} />
            <AnswerBox q={view.prompt.q} shakeKey={shake} suggest={suggest} wrong={!!note} note={note || (mode === 'blitz' ? `${view.prompt.left} answers left` : 'The rarer the answer, the better the goal')} onShoot={(t) => void send(t)} onSkip={mode === 'blitz' ? undefined : () => void send(null)} />
          </Sheet>
        )}
        {stage === 'result' && v && reply && (
          <Sheet key="result" pitch={pitch}>
            <div className="verdict">
              {v.ok ? <><Meter tier={v.tier} /><div><h3>{v.answer}</h3><p>{pctText(v.pct)} of fans would say that</p></div><motion.b className="plus" style={{ color: TIER_COLOR[v.tier] }} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 14, delay: 0.15 }}>+{v.points}</motion.b></>
                : <div><h3>{missText(v)}</h3><Claim prompt={view!.prompt?.id} text={bad} say={say} /></div>}
            </div>
            {reply.reveal && <RevealList reveal={reply.reveal} />}
            <Button onClick={advance}>{reply.view.over ? 'Full time' : 'Next'}</Button>
          </Sheet>
        )}
        {stage === 'done' && view && reply && (
          <Sheet key="done" pitch={pitch} tall>
            <div className="final">
              <small>{MODE[mode]}{mode === 'daily' ? ` ${day}` : ''} · {deck === 'deep' ? 'Deep Cuts' : 'Classic'}</small>
              <strong><Count to={view.score} ms={1200} /></strong>
              <p>{view.practice ? 'Practice, so it won’t go on the table' : reply.best ? 'New personal best!' : verdictLine(view)}</p>
            </div>
            <ol className="history">{view.history.slice(-30).map((h, i) => <motion.li key={i} initial={{ x: -20, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: Math.min(i, 12) * 0.06 }}><i style={{ background: TIER_COLOR[h.tier] }} /><span>{mode !== 'blitz' && <em>{h.q}</em>}{h.answer ?? 'No goal'}</span><b>{h.points}</b></motion.li>)}</ol>
            {mode === 'blitz' && reply.reveal && <RevealList reveal={reply.reveal} />}
            <div className="row wrap">
              <Button onClick={() => void begin()}>Play again</Button>
              <Button kind="soft" onClick={() => void share(mode, deck, day, view, say)}>Share</Button>
              {mode === 'daily' && <Button kind="soft" onClick={onBoard}>Table</Button>}
              <Button kind="ghost" onClick={onExit}>Home</Button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </>
  );
}

const verdictLine = (v: SoloView) => { const best = [...v.history].sort((a, b) => b.points - a.points)[0]; return best?.answer ? `Pick of the bunch: ${best.answer}` : 'Not your day. Go again.'; };

async function share(mode: SoloMode, deck: Deck, day: number, v: SoloView, say: (t: string) => void) {
  const text = `Worldie ${MODE[mode]}${mode === 'daily' ? ` #${day}` : ''}${deck === 'deep' ? ' (Deep Cuts)' : ''}\n${v.score} pts  ${v.history.slice(-14).map((h) => SQUARE[h.tier]).join('')}\n${location.origin}`;
  try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); say('Copied, paste it in the group chat'); } } catch (e) { if ((e as Error).name !== 'AbortError') say('Couldn’t copy from this browser'); }
}

export function Claim({ prompt, text, say }: { prompt?: string; text: string; say: (t: string) => void }) {
  const [sent, set] = useState(false);
  if (!prompt || !text) return null;
  return <button className="link" disabled={sent} onClick={() => { set(true); void call('report', { prompt, text }); say('Noted, we’ll check it'); }}>{sent ? 'Sent for review' : `“${text}” should count`}</button>;
}

function Dots({ view }: { view: SoloView }) {
  return <span className="dots" aria-label={`Prompt ${view.index + 1} of 7`}>{Array.from({ length: 7 }, (_, i) => { const h = view.history[i]; return <motion.i key={i} className={i === view.index && !h ? 'now' : ''} animate={h ? { scale: [1, 1.8, 1], backgroundColor: TIER_COLOR[h.tier] } : {}} />; })}</span>;
}

/** The bottom panel. It tells the camera how much of the pitch it covers. */
export function Sheet({ children, pitch, tall }: { children: React.ReactNode; pitch: Pitch | null; tall?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const o = new ResizeObserver(() => pitch?.setPanel(ref.current ? ref.current.offsetHeight + 16 : 0));
    o.observe(ref.current!);
    return () => { o.disconnect(); pitch?.setPanel(0); };
  }, [pitch]);
  return <motion.section ref={ref} className={`sheet ${tall ? 'tall' : ''}`} initial={{ y: '110%' }} animate={{ y: 0 }} exit={{ y: '110%', transition: { duration: 0.16, ease: 'easeIn' } }} transition={{ type: 'spring', stiffness: 380, damping: 32 }}>{children}</motion.section>;
}
