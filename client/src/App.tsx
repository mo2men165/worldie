import { AnimatePresence, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Deck, Profile, RoomView, SoloMode } from '../../shared/types.ts';
import { call, hello, insist, here, socket } from './net.ts';
import { Pitch } from './pitch/engine.ts';
import { isMuted, setMuted, unlock } from './pitch/sound.ts';
import { Toast } from './ui/bits.tsx';
import { Board, Help, Home, KitRoom } from './ui/Pages.tsx';
import { Room } from './ui/Room.tsx';
import { Solo } from './ui/Solo.tsx';

type Screen = { at: 'home' } | { at: 'kit' } | { at: 'board'; deck: Deck } | { at: 'help' } | { at: 'solo'; mode: SoloMode; deck: Deck; run: number } | { at: 'room'; room: RoomView };

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pitch, setPitch] = useState<Pitch | null>(null);
  const [me, setMe] = useState<Profile | null>(null);
  const [day, setDay] = useState(1);
  const [screen, setScreen] = useState<Screen>({ at: 'home' });
  const [online, setOnline] = useState(true);
  const [toast, setToast] = useState('');
  const [mute, setMute] = useState(isMuted());
  const code = useRef(new URLSearchParams(location.search).get('room')?.toUpperCase() ?? '');
  const timer = useRef(0);
  const say = useCallback((t: string) => { setToast(t); clearTimeout(timer.current); timer.current = window.setTimeout(() => setToast(''), 2600); }, []);

  useEffect(() => {
    const p = new Pitch(canvas.current!);
    setPitch(p);
    if (import.meta.env.DEV) (window as any).pitch = p;
    const wake = () => unlock();
    addEventListener('pointerdown', wake); addEventListener('keydown', wake);
    // Phone keyboards cover the page instead of resizing it, and Safari also slides the page up behind them. Follow the part you can see.
    const vv = window.visualViewport, root = document.documentElement, tallest = new Map<number, number>();
    const fit = () => {
      if (vv && vv.scale > 1.01) return; // pinch-zoomed, not a keyboard
      const h = vv?.height ?? innerHeight, full = Math.max(h, tallest.get(innerWidth) ?? 0);
      tallest.set(innerWidth, full);
      const typing = document.activeElement?.tagName === 'INPUT' && matchMedia('(pointer: coarse)').matches && h < full * 0.8;
      root.classList.toggle('typing', typing);
      root.style.setProperty('--vh', `${h}px`);
      root.style.setProperty('--vt', `${typing ? Math.max(0, vv!.offsetTop) : 0}px`);
    };
    // Safari can leave the page shifted after the keyboard goes.
    const settle = () => window.setTimeout(() => { if (document.activeElement?.tagName !== 'INPUT') scrollTo(0, 0); fit(); }, 120);
    fit(); vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit); addEventListener('focusin', fit); addEventListener('focusout', settle);
    return () => { p.destroy(); removeEventListener('pointerdown', wake); removeEventListener('keydown', wake); vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); removeEventListener('focusin', fit); removeEventListener('focusout', settle); };
  }, []);

  const goHome = useCallback(() => {
    code.current = here.room = ''; history.replaceState(null, '', '/');
    setScreen({ at: 'home' });
    void call<{ profile: Profile }>('me').then((r) => r.profile && setMe(r.profile));
  }, []);
  const enter = useCallback(async (c?: string) => {
    const r = c ? await insist<{ room: RoomView }>('room:join', { code: c }, () => code.current === c || !code.current) : await call<{ room: RoomView }>('room:create');
    if (r.lost && c) return;
    if (r.error) { say(r.error); code.current = here.room = ''; history.replaceState(null, '', '/'); setScreen((s) => (s.at === 'room' ? { at: 'home' } : s)); return; }
    code.current = here.room = r.room.code; history.replaceState(null, '', `/?room=${r.room.code}`);
    setScreen({ at: 'room', room: r.room });
  }, [say]);

  useEffect(() => {
    let lost = 0;
    const up = async () => {
      clearTimeout(lost);
      setOnline(true);
      const r = await hello();
      if (r.error) return say(r.error);
      setMe(r.profile); setDay(r.day);
      // Also covers coming back after a dropped connection mid-game.
      if (code.current) void enter(code.current);
    };
    // Routine reconnects take a moment, so only speak up when it's a real problem.
    const down = () => { clearTimeout(lost); lost = window.setTimeout(() => setOnline(false), 1500); };
    socket.on('connect', up); socket.on('disconnect', down);
    if (socket.connected) void up();
    return () => { socket.off('connect', up); socket.off('disconnect', down); };
  }, [enter, say]);
  useEffect(() => { if (me) pitch?.setKit(me.kit); }, [me, pitch]);
  useEffect(() => { pitch?.setMode(screen.at === 'solo' || screen.at === 'room' ? 'play' : 'home'); }, [screen.at, pitch]);

  return (
    <MotionConfig reducedMotion="user">
      <canvas ref={canvas} className="pitch" aria-hidden />
      <main className={`at-${screen.at}`}>
        {me && <AnimatePresence mode="wait">
          {screen.at === 'home' && <Home key="home" me={me} day={day} pitch={pitch} room={(c) => void enter(c)} go={(p, deck) => setScreen(p === 'kit' || p === 'help' ? { at: p } : p === 'board' ? { at: p, deck } : { at: 'solo', mode: p, deck, run: Date.now() })} />}
          {screen.at === 'kit' && <KitRoom key="kit" me={me} pitch={pitch} onDone={async (nick, kit) => { const r = await call<{ profile: Profile }>('profile:save', { nick, kit }); if (r.error) return say(r.error); setMe(r.profile); goHome(); }} />}
          {screen.at === 'board' && <Board key="board" me={me.id} first={screen.deck} pitch={pitch} onBack={goHome} />}
          {screen.at === 'help' && <Help key="help" pitch={pitch} onBack={goHome} />}
          {screen.at === 'solo' && <Solo key={`solo${screen.run}`} mode={screen.mode} deck={screen.deck} day={day} pitch={pitch} say={say} onExit={goHome} onBoard={() => setScreen({ at: 'board', deck: screen.deck })} />}
          {screen.at === 'room' && <Room key={`room${screen.room.code}`} first={screen.room} me={me.id} pitch={pitch} say={say} onExit={goHome} />}
        </AnimatePresence>}
        {!me && <p className="loading">Warming up…</p>}
      </main>
      <button className="round mute" aria-pressed={mute} aria-label={mute ? 'Turn sound on' : 'Turn sound off'} onClick={() => { setMuted(!mute); setMute(!mute); }}><svg viewBox="0 0 12 12" width="20" height="20" shapeRendering="crispEdges"><path fill="currentColor" d="M1 4h2v4H1zM3 3h1v6H3zM4 2h1v8H4zM5 1h1v10H5z" />{mute ? <path fill="currentColor" d="M8 4h1v1H8zM11 4h-1v1h1zM9 5h1v2H9zM8 7h1v1H8zM10 7h1v1h-1z" /> : <path fill="currentColor" d="M7 4h1v4H7zM9 2h1v8H9z" />}</svg></button>
      <Toast text={online ? toast : 'Connection lost. Getting you back on…'} />
    </MotionConfig>
  );
}
