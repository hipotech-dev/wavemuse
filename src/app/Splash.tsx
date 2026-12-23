import { useEffect, useState } from 'react';
import { Logo } from '../components/Logo';

const SHOW_MS = 2300;
const FADE_MS = 350;

const css = `
.splash{position:fixed;inset:0;z-index:100;display:grid;place-content:center;justify-items:center;gap:18px;color:#fff;
padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
background:radial-gradient(circle at 50% 42%,rgba(155,124,255,.28),transparent 55%),#08090D;transition:opacity ${FADE_MS}ms ease}
.splash-logo{animation:splash-in .6s .4s both cubic-bezier(.2,.8,.2,1)}
.splash-bars{display:flex;gap:5px;height:28px;align-items:center}
.splash-bars i{width:4px;height:100%;border-radius:4px;background:#9B7CFF;animation:splash-wave .9s ease-in-out both infinite}
.splash-name{font-size:2rem;font-weight:700;animation:splash-in .6s 1.3s both}
.splash-by{font-size:.85rem;opacity:.7;animation:splash-in .5s 1.6s both}
@keyframes splash-in{from{opacity:0;transform:scale(.92)}}
@keyframes splash-wave{0%,100%{transform:scaleY(.25)}50%{transform:scaleY(1)}}
@media (prefers-reduced-motion:reduce){.splash *{animation:none!important}}
`;

/** Shown once per page load, over the app, so start-up work carries on underneath. */
export function Splash() {
  const [phase, setPhase] = useState<'show' | 'fade' | 'done'>('show');
  useEffect(() => {
    const fade = setTimeout(() => setPhase('fade'), SHOW_MS);
    const done = setTimeout(() => setPhase('done'), SHOW_MS + FADE_MS);
    return () => { clearTimeout(fade); clearTimeout(done); };
  }, []);
  if (phase === 'done') return null;
  return (
    <div className="splash" style={{ opacity: phase === 'fade' ? 0 : 1 }} aria-hidden="true">
      <style>{css}</style>
      <div className="splash-logo"><Logo className="h-24 w-24" /></div>
      <div className="splash-bars">{[0, 1, 2, 3, 4, 5, 6].map((i) => <i key={i} style={{ animationDelay: `${1 + i * 0.08}s` }} />)}</div>
      <div className="splash-name">WaveMuse</div>
      <div className="splash-by">Developed by Hipo</div>
    </div>
  );
}
