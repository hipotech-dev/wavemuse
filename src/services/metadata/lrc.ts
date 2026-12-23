export interface LyricLine { time: number; text: string }

/** Timestamped (LRC) lines in time order, or null when the text has no timestamps. */
export function parseLrc(source: string): LyricLine[] | null {
  const offset = Number(/\[offset:\s*([+-]?\d+)\]/i.exec(source)?.[1] ?? 0) / 1000;
  const lines: LyricLine[] = [];
  for (const raw of source.split(/\r?\n/)) {
    const head = /^\s*((?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*)+)(.*)$/.exec(raw);
    if (!head) continue;
    for (const [, m, s, f] of head[1]!.matchAll(/\[(\d+):(\d{2})(?:[.:](\d+))?\]/g)) {
      const time = Number(m) * 60 + Number(s) + (f ? Number(`0.${f}`) : 0) - offset;
      lines.push({ time: Math.max(time, 0), text: head[2]!.trim() });
    }
  }
  return lines.length ? lines.sort((a, b) => a.time - b.time) : null;
}
