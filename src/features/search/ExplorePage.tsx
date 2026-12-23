import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { History, Search, SearchX, Sparkles, X } from 'lucide-react';
import { kvGet, kvSet } from '../../database/db';
import { useLibrary } from '../../stores/library';
import { EmptyState, IconButton, PageHeader, Section, Skeleton } from '../../components/ui';
import { TrackList } from '../../components/TrackList';
import { ImportButton } from '../import/ImportUI';
import { AlbumCard, ArtistCard, PlaylistCard } from '../library/cards';
import { SMART_LISTS } from '../library/smart';
import { searchLibrary } from './search';

const HISTORY = 'searchHistory';

export function ExplorePage() {
  const lib = useLibrary();
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('q') ?? '');
  const [query, setQuery] = useState(input);
  const [history, setHistory] = useState<string[]>([]);

  useEffect(() => { void kvGet<string[]>(HISTORY).then((h) => setHistory(Array.isArray(h) ? h : [])); }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(input);
      setParams(input ? { q: input } : {}, { replace: true });
    }, 150);
    return () => clearTimeout(timer);
  }, [input, setParams]);

  const saveHistory = (next: string[]) => { setHistory(next); void kvSet(HISTORY, next); };
  const remember = () => {
    const q = input.trim();
    if (q) saveHistory([q, ...history.filter((h) => h.toLowerCase() !== q.toLowerCase())].slice(0, 8));
  };

  const results = useMemo(() => searchLibrary(query, lib), [query, lib]);
  const total = results.songs.length + results.albums.length + results.artists.length + results.playlists.length;
  const suggestions = useMemo(
    () => [...lib.artists].sort((a, b) => b.trackIds.length - a.trackIds.length).slice(0, 6).map((a) => a.name)
      .concat(lib.genres.slice(0, 4).map((g) => g.name)),
    [lib.artists, lib.genres],
  );

  return (
    <>
      <PageHeader title="Explore">
        <form role="search" className="search-box" onSubmit={(e) => { e.preventDefault(); remember(); (document.activeElement as HTMLElement)?.blur(); }}>
          <Search className="h-5 w-5 text-muted" aria-hidden="true" />
          <input type="search" enterKeyHint="search" value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="Songs, artists, albums, genres" aria-label="Search your library" />
          {input && <IconButton label="Clear search" onClick={() => setInput('')}><X className="h-4 w-4" /></IconButton>}
        </form>
      </PageHeader>

      {!lib.ready ? <Skeleton /> : query.trim() ? (
        <div onClickCapture={remember} aria-live="polite">
          {!total && <EmptyState icon={<SearchX className="h-10 w-10" />} title="Nothing found" text={`No matches for “${query}” in your library.`} />}
          {results.artists.length > 0 && <Section title="Artists"><div className="grid-cards">{results.artists.slice(0, 8).map((a) => <ArtistCard key={a.id} artist={a} />)}</div></Section>}
          {results.albums.length > 0 && <Section title="Albums"><div className="grid-cards">{results.albums.slice(0, 8).map((a) => <AlbumCard key={a.id} album={a} />)}</div></Section>}
          {results.playlists.length > 0 && <Section title="Playlists"><div className="grid-cards">{results.playlists.map((p) => <PlaylistCard key={p.id} playlist={p} />)}</div></Section>}
          {results.songs.length > 0 && <Section title={`Songs (${results.songs.length})`}><TrackList tracks={results.songs} /></Section>}
        </div>
      ) : !lib.tracks.length ? (
        <EmptyState title="Nothing to explore yet" text="Import some music and search it instantly, even offline."><ImportButton /></EmptyState>
      ) : (
        <>
          {history.length > 0 && (
            <Section title="Recent searches">
              <ul>
                {history.map((h) => (
                  <li key={h} className="flex items-center">
                    <button type="button" className="menu-item flex-1" onClick={() => setInput(h)}><History />{h}</button>
                    <IconButton label={`Remove ${h} from history`} onClick={() => saveHistory(history.filter((x) => x !== h))}><X className="h-4 w-4" /></IconButton>
                  </li>
                ))}
              </ul>
              <button type="button" className="min-h-11 text-sm text-accent" onClick={() => saveHistory([])}>Clear history</button>
            </Section>
          )}
          <Section title="Suggestions">
            <div className="flex flex-wrap gap-2">
              {suggestions.map((s) => <button key={s} type="button" className="chip" onClick={() => setInput(s)}>{s}</button>)}
            </div>
          </Section>
          <Section title="Smart playlists">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {SMART_LISTS.map((l) => (
                <Link key={l.id} to={`/smart/${l.id}`} className="tile">
                  <Sparkles className="h-5 w-5 text-accent" />
                  <span className="mt-3 font-semibold">{l.name}</span>
                  <span className="text-xs text-muted">{l.description}</span>
                </Link>
              ))}
            </div>
          </Section>
          {lib.genres.length > 0 && (
            <Section title="Genres">
              <div className="flex flex-wrap gap-2">
                {lib.genres.map((g) => <Link key={g.name} className="chip" to={`/genre/${encodeURIComponent(g.name)}`}>{g.name}</Link>)}
              </div>
            </Section>
          )}
        </>
      )}
    </>
  );
}
