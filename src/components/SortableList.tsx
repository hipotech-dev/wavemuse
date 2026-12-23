import { useRef, useState, type ReactNode } from 'react';
import { GripVertical } from 'lucide-react';

interface Props<T> {
  items: T[];
  keyOf: (item: T) => string;
  labelOf: (item: T) => string;
  onMove: (from: number, to: number) => void;
  render: (item: T, index: number) => ReactNode;
}

/** Drag the handle (touch or mouse), or focus it and press the arrow keys. */
export function SortableList<T>({ items, keyOf, labelOf, onMove, render }: Props<T>) {
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);

  const indexAt = (y: number) => {
    const rows = [...list.current!.children] as HTMLElement[];
    const i = rows.findIndex((r) => y < r.getBoundingClientRect().bottom);
    return i < 0 ? rows.length - 1 : i;
  };

  return (
    <ul ref={list}>
      {items.map((item, i) => (
        <li
          key={keyOf(item)}
          className={`flex items-center rounded-xl ${drag?.from === i ? 'bg-elevated opacity-80' : ''} ${
            drag && drag.to === i && drag.from !== i ? 'ring-2 ring-[var(--accent)]' : ''
          }`}
        >
          <button
            type="button"
            className="icon-btn cursor-grab touch-none text-muted"
            aria-label={`Reorder ${labelOf(item)}. Use up and down arrow keys.`}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
              if (!step) return;
              e.preventDefault();
              if (i + step >= 0 && i + step < items.length) onMove(i, i + step);
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ from: i, to: i });
            }}
            onPointerMove={(e) => { if (drag) setDrag({ ...drag, to: indexAt(e.clientY) }); }}
            onPointerUp={() => { if (drag && drag.from !== drag.to) onMove(drag.from, drag.to); setDrag(null); }}
            onPointerCancel={() => setDrag(null)}
          >
            <GripVertical className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">{render(item, i)}</div>
        </li>
      ))}
    </ul>
  );
}
