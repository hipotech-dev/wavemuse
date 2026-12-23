import { describe, expect, it } from 'vitest';
import { parseLrc } from '../services/metadata/lrc';

describe('parseLrc', () => {
  it('reads repeated timestamps in time order', () => {
    expect(parseLrc('[00:10.50][00:01]la')).toEqual([{ time: 1, text: 'la' }, { time: 10.5, text: 'la' }]);
  });
  it('leaves plain lyrics alone', () => expect(parseLrc('just words')).toBeNull());
});
