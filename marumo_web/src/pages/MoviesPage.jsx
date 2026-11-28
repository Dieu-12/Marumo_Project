import { useCallback, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatLabels } from '../data/cinemaData.js';
import { useApp } from '../context/AppContext.jsx';
import { filterMovies } from '../utils/bookingLogic.js';
import { catalogStore } from '../utils/catalogStore.js';
import { cinemaStore } from '../utils/cinemaStore.js';
import { buildVietnamDateStrip } from '../utils/catalogModel.js';
import MovieCard from '../components/MovieCard.jsx';
import './MoviesPage.css';

const CINEMA_SCHEDULE_DAYS = 3;
const CINEMA_SCHEDULE_START = buildVietnamDateStrip(CINEMA_SCHEDULE_DAYS)[0];

const STATUS_TABS = [
  { id: 'all', label: 'Tất cả phim' },
  { id: 'now-showing', label: 'Đang chiếu' },
  { id: 'coming-soon', label: 'Sắp chiếu' },
];

const FORMATS = ['All', 'IMAX Laser', 'Dolby Atmos', '4DX', '2D Sub', '2D Dub'];

export default function MoviesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { setPreferredCinemaId } = useApp();
  const catalog = useSyncExternalStore(
    catalogStore.subscribe,
    catalogStore.getSnapshot,
    catalogStore.getSnapshot
  );
  const cinemaState = useSyncExternalStore(
    cinemaStore.subscribe,
    cinemaStore.getSnapshot,
    cinemaStore.getSnapshot
  );
  const initialTab = searchParams.get('tab') || 'all';
  const selectedCinemaId = searchParams.get('cinema') || '';
  const branchOptions = cinemaState.branches.branches;
  const activeBranch = branchOptions.find((branch) => branch.id === selectedCinemaId) ?? null;
  const branchSchedule = activeBranch && CINEMA_SCHEDULE_START
    ? cinemaState.schedules[`${activeBranch.code}\u0000${CINEMA_SCHEDULE_START.id}\u0000${CINEMA_SCHEDULE_DAYS}`]
    : null;

  const bindPage = useCallback((node) => {
    if (!node) return undefined;
    catalogStore.ensureMovies();
    cinemaStore.ensureBranches();
    if (activeBranch && CINEMA_SCHEDULE_START) {
      setPreferredCinemaId(activeBranch.id);
      cinemaStore.ensureShowtimes(activeBranch.code, CINEMA_SCHEDULE_START.id, CINEMA_SCHEDULE_DAYS);
    }
    return undefined;
  }, [activeBranch, setPreferredCinemaId]);

  const [status, setStatus] = useState(
    STATUS_TABS.some((t) => t.id === initialTab) ? initialTab : 'all'
  );
  const [format, setFormat] = useState('All');
  const [query, setQuery] = useState('');

  const movieResults = filterMovies(catalog.movies, { status, format, query });
  const availableMovieIds = new Set((branchSchedule?.showtimes ?? []).map((showtime) => showtime.movieId));
  const results = activeBranch && branchSchedule?.status === 'ready'
    ? movieResults.filter((movie) => availableMovieIds.has(movie.id))
    : activeBranch ? [] : movieResults;
  const isLoading = catalog.moviesStatus === 'idle' || catalog.moviesStatus === 'loading';
  const isError = catalog.moviesStatus === 'error';

  return (
    <main ref={bindPage}>
      <section className="page-banner">
        <div className="container">
          <h1 className="page-banner-title">Phim và lịch chiếu</h1>
          <p className="page-banner-sub">
            Khám phá phim đang chiếu và sắp ra mắt tại hệ thống rạp MARUMO.
          </p>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="movies-toolbar">
            <div className="movies-status-tabs" role="tablist" aria-label="Trạng thái phát hành phim">
              {STATUS_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={status === tab.id}
                  className={`movies-status-tab ${status === tab.id ? 'is-active' : ''}`}
                  onClick={() => setStatus(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="movies-controls">
              <label htmlFor="movies-search" className="sr-only">
                Tìm phim
              </label>
              <input
                id="movies-search"
                type="search"
                className="movies-search-input"
                placeholder="Tìm tên phim, diễn viên, đạo diễn..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />

              <label htmlFor="movies-format" className="sr-only">
                Lọc theo định dạng
              </label>
              <select
                id="movies-format"
                className="movies-filter-select"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                {FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f === 'All' ? 'Tất cả định dạng' : formatLabels[f] || f}
                  </option>
                ))}
              </select>

              <label htmlFor="movies-cinema" className="sr-only">
                Lọc theo rạp
              </label>
              <select
                id="movies-cinema"
                className="movies-filter-select"
                value={branchOptions.some((branch) => branch.id === selectedCinemaId) ? selectedCinemaId : ''}
                onChange={(event) => {
                  const value = event.target.value;
                  setSearchParams(value ? { ...Object.fromEntries(searchParams), cinema: value } : Object.fromEntries([...searchParams].filter(([key]) => key !== 'cinema')));
                  if (value) setPreferredCinemaId(value);
                }}
              >
                  <option value="">Tất cả phim</option>
                {branchOptions.map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.name}{branch.city ? ` · ${branch.city}` : ''}</option>
                ))}
              </select>
              {cinemaState.branches.status === 'error' ? (
                <span className="movies-empty-state" role="alert">
                  {cinemaState.branches.error || 'Không thể tải danh sách rạp.'}
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => cinemaStore.reloadBranches()}>Thử lại</button>
                </span>
              ) : null}
            </div>
          </div>

          {isLoading && (
            <div className="movies-empty-state" role="status">
              Đang tải danh sách phim...
            </div>
          )}

          {isError && (
            <div className="movies-empty-state" role="alert">
              <p>{catalog.moviesError || 'Không thể tải danh sách phim.'}</p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ marginTop: '14px' }}
                onClick={() => catalogStore.reloadMovies()}
              >
                Thử lại
              </button>
            </div>
          )}

          {activeBranch && (branchSchedule?.status === 'idle' || branchSchedule?.status === 'loading') ? (
            <div className="movies-empty-state" role="status">
              Đang tải lịch chiếu tại {activeBranch.name}...
            </div>
          ) : null}

          {activeBranch && branchSchedule?.status === 'error' ? (
            <div className="movies-empty-state" role="alert">
              <p>{branchSchedule.error || 'Không thể tải lịch chiếu của rạp.'}</p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ marginTop: '14px' }}
                onClick={() => cinemaStore.reloadShowtimes(activeBranch.code, CINEMA_SCHEDULE_START.id, CINEMA_SCHEDULE_DAYS)}
              >
                Thử lại
              </button>
            </div>
          ) : null}

          {!isLoading && !isError && !activeBranch && results.length === 0 ? (
            <div className="movies-empty-state">
              <p>Không tìm thấy phim phù hợp với bộ lọc.</p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ marginTop: '14px' }}
                onClick={() => {
                  setStatus('all');
                  setFormat('All');
                  setQuery('');
                }}
              >
                Đặt lại bộ lọc
              </button>
            </div>
          ) : null}

          {!isLoading && !isError && activeBranch && branchSchedule?.status === 'ready' && results.length === 0 ? (
            <div className="movies-empty-state">
              <p>Chưa có phim phù hợp đang chiếu tại {activeBranch.name} trong ba ngày tới.</p>
            </div>
          ) : null}

          {!isLoading && !isError && (!activeBranch || branchSchedule?.status === 'ready') && results.length > 0 ? (
            <div className="movies-grid">
              {results.map((movie) => (
                <MovieCard key={movie.id} movie={movie} cinemaId={selectedCinemaId} />
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
