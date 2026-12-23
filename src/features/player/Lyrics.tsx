import { useEffect, useMemo, useRef } from 'react';
import { engine, usePlayer } from '../../services/audio';
import { parseLrc } from '../../services/metadata/lrc';

export function Lyrics({ text }: { text: string }) {
  const lines = useMemo(() => parseLrc(text), [text]);
  const active = usePlayer((s) => (lines ? lines.findLastIndex((l) => l.time <= s.position + 0.2) : -1));
  const box = useRef<HTMLDivElement>(null);
  const touched = useRef(0);

  useEffect(() => {
    // Leave manual scrolling alone for a few seconds.
    if (Date.now() - touched.current < 4000) return;
    box.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
  }, [active]);

  const hold = () => { touched.current = Date.now(); };
  return (
    <div ref={box} onTouchMove={hold} onWheel={hold} className="min-h-0 flex-1 overflow-y-auto text-lg leading-8 whitespace-pre-wrap">
      {!lines ? text || 'No lyrics for this song.' : lines.map((l, i) => (
        <button key={i} type="button" aria-current={i === active ? 'true' : undefined} onClick={() => engine.seek(l.time)}
          className={`block w-full py-1 text-left ${i === active ? 'font-bold' : 'text-muted'}`}>{l.text || '♪'}</button>
      ))}
    </div>
  );
}
