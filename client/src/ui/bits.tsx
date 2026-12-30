import { AnimatePresence, motion, useAnimationControls } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Kit, Reveal, Tier } from '../../../shared/types.ts';
import { drawFigure, mix, POSES, type PoseName } from '../pitch/figure.ts';
import { sfx } from '../pitch/sound.ts';

export const TIER_COLOR = ['#8b8399', '#7d8aa5', '#1f9e89', '#2f7fd1', '#e4572e', '#f2b705'];
export const pctText = (p: number) => (p >= 10 ? `${Math.round(p)}%` : p >= 1 ? `${p.toFixed(1)}%` : p >= 0.1 ? `${p.toFixed(1)}%` : 'under 0.1%');

export function Avatar({ kit, size = 56, pose = 'stand', front = true, bounce = false }: { kit: Kit; size?: number; pose?: PoseName; front?: boolean; bounce?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current!.getContext('2d')!;
    let raf = 0;
    const paint = (t: number) => {
      g.clearRect(0, 0, 40, 48);
      const p = bounce ? mix(POSES.joyA, POSES.joyB, 0.5 + 0.5 * Math.sin(t / 110)) : POSES[pose];
      drawFigure(g, 20, 45, p, { kit, front });
      if (bounce) raf = requestAnimationFrame(paint);
    };
    paint(0);
    return () => cancelAnimationFrame(raf);
  }, [kit, pose, front, bounce]);
  return <canvas ref={ref} width={40} height={48} className="avatar" style={{ width: size * (40 / 48), height: size }} aria-hidden />;
}

export function Button({ children, onClick, kind = 'main', disabled, type = 'button', label }: { children: ReactNode; onClick?: () => void; kind?: 'main' | 'soft' | 'ghost'; disabled?: boolean; type?: 'button' | 'submit'; label?: string }) {
  return <button type={type} className={`btn ${kind}`} disabled={disabled} aria-label={label} onClick={() => { sfx.tap(); onClick?.(); }}>{children}</button>;
}

/** Counts up to the value, so points feel earned. */
export function Count({ to, ms = 700 }: { to: number; ms?: number }) {
  const [n, set] = useState(to);
  const from = useRef(to);
  useEffect(() => {
    const a = from.current, t0 = performance.now();
    if (a === to) return;
    let raf = 0;
    const tick = (t: number) => { const k = Math.min(1, (t - t0) / ms), v = Math.round(a + (to - a) * (1 - (1 - k) ** 3)); from.current = v; set(v); if (k < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <>{n}</>;
}

export function Slam({ text, tier, size = 'big' }: { text: string; tier: Tier; size?: 'big' | 'mid' }) {
  return (
    <div className={`slam ${size} t${tier}`} role="status" aria-label={text}>
      {[...text].map((ch, i) => (
        <motion.span key={i} aria-hidden initial={{ y: -70, scale: 2.6, opacity: 0, rotate: i % 2 ? 14 : -14 }} animate={{ y: 0, scale: 1, opacity: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 620, damping: 19, delay: i * 0.035 }}>
          {ch === ' ' ? '\u00a0' : ch}
        </motion.span>
      ))}
    </div>
  );
}

export function Meter({ tier }: { tier: Tier }) {
  return <div className="meter" aria-hidden>{[1, 2, 3, 4, 5].map((i) => <motion.i key={i} initial={{ scaleY: 0.2 }} animate={{ scaleY: i <= tier ? 0.4 + i * 0.12 : 0.2, backgroundColor: i <= tier ? TIER_COLOR[tier] : 'rgba(27,23,38,.16)' }} transition={{ delay: 0.12 + i * 0.07, type: 'spring', stiffness: 500, damping: 16 }} />)}</div>;
}

export function RevealList({ reveal }: { reveal: Reveal }) {
  return (
    <div className="reveal">
      <div><h4>What most fans say</h4>{reveal.common.map((r) => <p key={r.name}><span>{r.name}</span><b>{pctText(r.pct)}</b></p>)}</div>
      {!!reveal.worldies.length && <div><h4>Would have been special</h4>{reveal.worldies.map((r) => <p key={r.name}><span>{r.name}</span><b>{pctText(r.pct)}</b></p>)}</div>}
      <small>{reveal.total} answers were possible</small>
    </div>
  );
}

export function Clock({ ms, total, id, onZero }: { ms: number; total: number; id: string; onZero?: () => void }) {
  const [left, set] = useState(ms);
  const zero = useRef(onZero); zero.current = onZero;
  useEffect(() => {
    const end = performance.now() + ms;
    let lastSecond = 99, told = -Infinity;
    const run = () => {
      const l = Math.max(0, end - performance.now());
      set(l);
      const s = Math.ceil(l / 1000);
      if (s !== lastSecond) { if (s <= 5 && s > 0 && ms > 0) sfx.tick(s <= 3); lastSecond = s; }
      // Zero from the start happens too: back online after time ran out. Keep saying so until the clock goes away: the first message can get lost with the connection.
      if (!l && performance.now() - told > 1500) { told = performance.now(); zero.current?.(); }
    };
    run();
    const t = setInterval(run, 100);
    return () => clearInterval(t);
  }, [ms, id]);
  const s = Math.ceil(left / 1000);
  return (
    <div className={`clock ${s <= 5 ? 'hot' : ''}`} role="timer" aria-label={`${s} seconds left`}>
      <div className="track"><i style={{ transform: `scaleX(${left / (total * 1000)})` }} /></div>
      <motion.b key={s <= 5 ? s : 'calm'} initial={s <= 5 ? { scale: 1.6 } : false} animate={{ scale: 1 }}>{s}</motion.b>
    </div>
  );
}

export function Toast({ text }: { text: string }) {
  return <AnimatePresence>{text && <motion.div className="toast" role="alert" initial={{ y: -60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -60, opacity: 0 }}>{text}</motion.div>}</AnimatePresence>;
}

export function AnswerBox({ q, tag, onShoot, onSkip, note, shakeKey, wrong = true, disabled, onType, suggest, cta = 'Shoot' }: { suggest?: string; q: string; tag?: ReactNode; onShoot: (t: string) => void; onSkip?: () => void; note?: ReactNode; shakeKey?: number; wrong?: boolean; disabled?: boolean; onType?: (t: string) => void; cta?: string }) {
  const [v, set] = useState('');
  const [asked, setAsked] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // Only offer the correction while the box still holds what it corrects.
  const fix = suggest && v && v === asked ? suggest : '';
  useEffect(() => { set(''); if (!disabled) input.current?.focus({ preventScroll: true }); }, [q, disabled]);
  const shake = useAnimationControls();
  useEffect(() => { if (!shakeKey) return;
    input.current?.focus({ preventScroll: true });
    if (suggest) return;
    if (!wrong) return set('');
    // Leave a wrong answer in place, selected: fix the spelling, or just type over it.
    input.current?.select();
    void shake.start({ x: [0, -10, 9, -6, 4, 0], transition: { duration: 0.35 } });
  }, [shakeKey]);
  return (
    <motion.form className="answer" key={q} onSubmit={(e) => { e.preventDefault(); if (v.trim() && !disabled) { setAsked(v); onShoot(fix || v); } }} animate={shake}
      // Tapping a button mustn't take focus from the box, or a phone's keyboard drops after every try.
      onMouseDown={(e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); }}>
      {tag && <div className="tag">{tag}</div>}
      <h2>{q}</h2>
      <div className="row">
        <input ref={input} value={v} disabled={disabled} onChange={(e) => { set(e.target.value); onType?.(e.target.value); }} placeholder="Type your answer" aria-label="Your answer" autoComplete="off" autoCorrect="off" autoCapitalize="words" spellCheck={false} enterKeyHint="go" maxLength={60} />
        <Button type="submit" disabled={disabled || !v.trim()}>{fix ? 'Yes' : cta}</Button>
      </div>
      <div className="under"><span aria-live="polite" className={!fix && shakeKey && wrong && note ? 'no' : ''}>{fix ? <>Did you mean <button type="submit" className="fix">{fix}</button>?</> : suggest ? null : note}</span>{onSkip && <button type="button" className="link" onClick={onSkip}>Skip</button>}</div>
    </motion.form>
  );
}
