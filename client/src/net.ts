import { io } from 'socket.io-client';
import { DEFAULT_KIT, type Kit, type Profile } from '../../shared/types.ts';

const KEY = 'worldie:token';
function token() {
  let t = localStorage.getItem(KEY);
  if (!t) { t = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem(KEY, t); }
  return t;
}
const any = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
/** First-timers get a random kit so a new room isn't twelve identical strikers. The server ignores it for returning players. */
const starterKit = (): Kit => {
  const [shirt, trim, shorts] = any([['#e4572e', '#fff3d6', '#1d2b4f'], ['#c81d3a', '#ffffff', '#1b1726'], ['#2f7fd1', '#ffffff', '#1d2b6f'], ['#f2b705', '#1c6b3c', '#2f7fd1'], ['#7fc4e8', '#ffffff', '#1b1726'], ['#6b3fa0', '#f2b705', '#fff3d6'], ['#1c6b3c', '#ffffff', '#1c6b3c'], ['#7a1f3d', '#7fc4e8', '#fff3d6']]);
  return { ...DEFAULT_KIT, shirt, trim, shorts, skin: any(['#f6d5b5', '#e8b98c', '#c68a5c', '#a06a42', '#74482c', '#4d3020']), hair: any(['#2a1a14', '#1b1726', '#6b4226', '#b5793a']), number: any([7, 8, 9, 10, 11, 14, 17, 19]), style: any(['plain', 'stripes', 'hoops', 'sash']) };
};
/** The room we are in, sent with every connection so the server can seat us again straight away. */
export const here = { room: '' };
export const socket = io({ transports: ['websocket'], reconnectionDelay: 250, reconnectionDelayMax: 4000, auth: (cb) => cb({ token: token(), kit: starterKit(), room: here.room }) });

let busy = 0, touched = 0, since = 0, recycle = 0;
export async function call<T = any>(name: string, data: object = {}): Promise<T & { error?: string; lost?: boolean }> {
  busy++; touched = Date.now();
  try { return await socket.timeout(5000).emitWithAck(name, data); } catch {
    // No answer on a line that claims to be up means it's dead: the internet went away without saying so.
    if (socket.connected && Date.now() - since > 5000) redial();
    return { error: 'Lost the connection, trying again', lost: true } as any;
  } finally { busy--; }
}
/** For messages that are safe to repeat: keeps trying until the server answers or nobody is waiting any more. */
export async function insist<T = any>(name: string, data: object = {}, wanted: () => boolean = () => true) {
  let r = await call<T>(name, data);
  while (r.lost && wanted()) { await new Promise((d) => setTimeout(d, 400)); r = await call<T>(name, data); }
  return r;
}
const redial = () => { since = Date.now(); socket.disconnect().connect(); };
addEventListener('online', redial);
export const hello = async () => {
  since = Date.now();
  const r = await insist<{ profile: Profile; day: number; recycle: number }>('hello');
  recycle = r.recycle ?? 0;
  return r;
};
// The host may cut long connections. Swap ours for a new one while nothing is happening, before that can land mid-answer.
addEventListener('keydown', () => { touched = Date.now(); });
setInterval(() => { if (recycle && socket.connected && !busy && Date.now() - since > recycle && Date.now() - touched > 2500) redial(); }, 500);
