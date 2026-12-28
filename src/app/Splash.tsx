import { useEffect, useState } from 'react';
import { Logo } from '../components/Logo';

const SHOW_MS = 2300;
const FADE_MS = 350;
const LIMIT_MS = 8000;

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

/**
 * Shown once per page load, over the app, so start-up work carries on underneath.
 * It leaves after SHOW_MS once everything is ready. If start-up is slow it stays up (never a
 * blank screen) and, after LIMIT_MS, gives up waiting for everything except the settings.
 */
export function Splash({ ready, essential }: { ready: boolean; essential: boolean }) {
  const [shown, setShown] = useState(false);
  const [late, setLate] = useState(false);
  const [phase, setPhase] = useState<'show' | 'fade' | 'done'>('show');
  useEffect(() => {
    const min = setTimeout(() => setShown(true), SHOW_MS);
    const limit = setTimeout(() => setLate(true), LIMIT_MS);
    return () => { clearTimeout(min); clearTimeout(limit); };
  }, []);
  const leave = shown && (ready || (late && essential));
  useEffect(() => {
    if (!leave) return;
    setPhase('fade');
    const done = setTimeout(() => setPhase('done'), FADE_MS);
    return () => clearTimeout(done);
  }, [leave]);
  if (phase === 'done') return null;
  const stuck = late && !essential;
  return (
    <div className="splash" style={{ opacity: phase === 'fade' ? 0 : 1 }} aria-hidden={stuck ? undefined : true}>
      <style>{css}</style>
      <div className="splash-logo"><Logo className="h-24 w-24" /></div>
      <div className="splash-bars">{[0, 1, 2, 3, 4, 5, 6].map((i) => <i key={i} style={{ animationDelay: `${1 + i * 0.08}s` }} />)}</div>
      <div className="splash-name">WaveMuse</div>
      <div className="splash-by">Developed by Hipo</div>
      {stuck && (
        <div className="grid justify-items-center gap-3 px-6 text-center" role="alert">
          <p className="text-sm">Still opening your library…</p>
          <button type="button" className="btn btn-soft" onClick={() => location.reload()}>Reload</button>
        </div>
      )}
    </div>
  );
}
