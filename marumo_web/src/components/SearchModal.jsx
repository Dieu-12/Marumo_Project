import { useCallback, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { Film, MapPin, Search, X } from 'lucide-react';
import { filterMovies } from '../utils/bookingLogic.js';
import { catalogStore } from '../utils/catalogStore.js';
import { cinemaStore } from '../utils/cinemaStore.js';
import { useApp } from '../context/AppContext.jsx';
import './Modals.css';

export default function SearchModal() {
  const { searchModalOpen, setSearchModalOpen, setPreferredCinemaId } = useApp();
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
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
  const branchState = cinemaState.branches;

  const bindSearch = useCallback((node) => {
    if (!node) return undefined;
    catalogStore.ensureMovies();
    cinemaStore.ensureBranches();
    if (!searchModalOpen) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') setSearchModalOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [searchModalOpen, setSearchModalOpen]);

  if (!searchModalOpen) return null;

  const matchedMovies = filterMovies(catalog.movies, { query }).slice(0, 5);
  const qLower = query.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  const matchedCinemas = branchState.branches.filter((branch) => {
    if (!qLower) return true;
    return `${branch.name} ${branch.city ?? ''} ${branch.address ?? ''} ${branch.addressDetail ?? ''}`
      .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').includes(qLower);
  }).slice(0, 3);
  const moviesFeedMessage = catalog.moviesStatus === 'error'
    ? (catalog.moviesError || 'Không thể tải danh sách phim.')
    : catalog.moviesStatus === 'idle' || catalog.moviesStatus === 'loading'
      ? 'Đang tải danh sách phim...'
      : '';
  const showMoviesGroup = matchedMovies.length > 0 || Boolean(moviesFeedMessage);
  const cinemasFeedMessage = branchState.status === 'error'
    ? (branchState.error || 'Không thể tải danh sách rạp.')
    : branchState.status === 'idle' || branchState.status === 'loading'
      ? 'Đang tải danh sách rạp...'
      : branchState.branches.length === 0
        ? 'Hiện chưa có rạp đang hoạt động.'
        : '';
  const showCinemasGroup = matchedCinemas.length > 0 || Boolean(cinemasFeedMessage);

  const goMovie = (slug) => {
    setSearchModalOpen(false);
    setQuery('');
    navigate(`/movies/${slug}`);
  };

  const goCinema = (cinemaId) => {
    setPreferredCinemaId(cinemaId);
    setSearchModalOpen(false);
    setQuery('');
    navigate(`/cinemas?branch=${cinemaId}`);
  };

  return (
    <div
      ref={bindSearch}
      className="modal-backdrop"
      data-testid="search-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="search-modal-title"
      onClick={() => setSearchModalOpen(false)}
    >
      <div className="modal-panel modal-panel--wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="search-modal-title" className="modal-title">
            Tìm phim và rạp chiếu
          </h2>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Đóng cửa sổ tìm kiếm"
            onClick={() => setSearchModalOpen(false)}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body">
          <div className="search-input-wrap">
            <Search size={18} className="search-input-icon" aria-hidden="true" />
            <label htmlFor="global-search-input" className="sr-only">
              Tìm theo tên phim, thể loại, đạo diễn hoặc rạp chiếu
            </label>
            <input
              id="global-search-input"
              data-testid="global-search-input"
              type="search"
              autoFocus
              className="search-modal-input"
              placeholder="Tên phim, thể loại hoặc thành phố..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {!showMoviesGroup && !showCinemasGroup ? (
            <div className="search-empty">
              Không tìm thấy phim hoặc rạp phù hợp với “{query}”.
            </div>
          ) : (
            <>
              {showMoviesGroup && (
                <div className="search-results-group">
                  <div className="search-group-label">Phim</div>
                  <div className="search-result-list">
                    {matchedMovies.map((movie) => (
                      <button
                        key={movie.id}
                        type="button"
                        className="search-result-item"
                        onClick={() => goMovie(movie.slug)}
                      >
                        <span className="search-result-left">
                          {movie.posterImage ? (
                            <img
                              src={movie.posterImage}
                              alt=""
                              className="search-thumb"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="search-thumb search-thumb--fallback" aria-hidden="true">
                              <Film size={18} />
                            </span>
                          )}
                          <span>
                            <div className="search-result-title">{movie.title}</div>
                            <div className="search-result-sub">
                              {movie.genre || 'Đang cập nhật'} ·{' '}
                              {movie.duration ? `${movie.duration} phút` : 'Thời lượng đang cập nhật'} ·{' '}
                              {movie.status === 'now-showing' ? 'Đang chiếu' : `Khởi chiếu ${movie.releaseLabel || 'đang cập nhật'}`}
                            </div>
                          </span>
                        </span>
                        {movie.ageRating && (
                          <span className={`age-mark age-mark--${movie.ageRating}`}>
                            {movie.ageRating}
                          </span>
                        )}
                      </button>
                    ))}
                    {matchedMovies.length === 0 && (
                      <div className="search-result-sub">{moviesFeedMessage}</div>
                    )}
                  </div>
                </div>
              )}

              {showCinemasGroup && (
                <div className="search-results-group">
                  <div className="search-group-label">Rạp chiếu</div>
                  <div className="search-result-list">
                    {matchedCinemas.map((cinema) => (
                      <button
                        key={cinema.id}
                        type="button"
                        className="search-result-item"
                        onClick={() => goCinema(cinema.id)}
                      >
                        <span className="search-result-left">
                          <MapPin size={18} color="var(--color-primary)" aria-hidden="true" />
                          <span>
                            <div className="search-result-title">{cinema.name}</div>
                            <div className="search-result-sub">
                              {[cinema.address, cinema.city].filter(Boolean).join(' · ') || 'Thông tin địa chỉ đang cập nhật'}
                            </div>
                          </span>
                        </span>
                      </button>
                    ))}
                    {matchedCinemas.length === 0 ? (
                      <div className="search-result-sub" role={branchState.status === 'error' ? 'alert' : 'status'}>
                        {cinemasFeedMessage}
                        {branchState.status === 'error' ? (
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => cinemaStore.reloadBranches()}>
                            Thử lại
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
