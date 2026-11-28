import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, MapPin, Phone } from 'lucide-react';
import { formatLabels } from '../data/cinemaData.js';
import { useApp } from '../context/AppContext.jsx';
import { catalogStore } from '../utils/catalogStore.js';
import { buildVietnamDateStrip, formatLabelForCode } from '../utils/catalogModel.js';
import { cinemaStore } from '../utils/cinemaStore.js';
import { getCinemaPresentation } from '../data/cinemaData.js';
import './CinemasPage.css';

function normalizeSearch(value) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

const DATES = buildVietnamDateStrip();

function groupBranchShowtimes(showtimes) {
  const movies = new Map();
  showtimes.forEach((showtime) => {
    let movie = movies.get(showtime.movieId);
    if (!movie) {
      movie = {
        id: showtime.movieId,
        title: showtime.movieTitle,
        slug: showtime.movieSlug,
        formats: new Map(),
      };
      movies.set(showtime.movieId, movie);
    }
    const key = showtime.formatCode || showtime.formatName;
    let format = movie.formats.get(key);
    if (!format) {
      format = { key, label: formatLabels[key] || formatLabelForCode(key, showtime.formatName), slots: [] };
      movie.formats.set(key, format);
    }
    format.slots.push(showtime);
  });
  return [...movies.values()]
    .map((movie) => ({
      ...movie,
      formats: [...movie.formats.values()].map((format) => ({
        ...format,
        slots: format.slots.slice().sort((left, right) => left.startAt.localeCompare(right.startAt)),
      })),
    }))
    .sort((left, right) => left.title.localeCompare(right.title, 'vi'));
}

export default function CinemasPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { preferredCinemaId, setPreferredCinemaId } = useApp();
  const [selectedDateId, setSelectedDateId] = useState(DATES[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const cinemaState = useSyncExternalStore(
    cinemaStore.subscribe,
    cinemaStore.getSnapshot,
    cinemaStore.getSnapshot
  );
  const catalog = useSyncExternalStore(
    catalogStore.subscribe,
    catalogStore.getSnapshot,
    catalogStore.getSnapshot
  );
  const branchState = cinemaState.branches;
  const branches = branchState.branches;
  const cities = useMemo(
    () => [...new Set(branches.map((branch) => branch.city).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, 'vi')),
    [branches]
  );
  const normalizedQuery = normalizeSearch(query);
  const filteredCinemas = useMemo(() => branches.filter((branch) => {
    if (city && branch.city !== city) return false;
    return normalizeSearch(`${branch.name} ${branch.code} ${branch.city ?? ''} ${branch.address ?? ''} ${branch.addressDetail ?? ''}`)
      .includes(normalizedQuery);
  }), [branches, city, normalizedQuery]);
  const requestedBranchId = searchParams.get('branch');
  const activeCinema = filteredCinemas.find((branch) => branch.id === requestedBranchId) ??
    filteredCinemas.find((branch) => branch.id === preferredCinemaId) ??
    filteredCinemas[0] ?? null;
  const activeDate = DATES.find((date) => date.id === selectedDateId) ?? DATES[0] ?? null;
  const schedule = activeCinema && activeDate
    ? cinemaState.schedules[`${activeCinema.code}\u0000${activeDate.id}`]
    : null;
  const moviesById = useMemo(
    () => new Map(catalog.movies.map((movie) => [movie.id, movie])),
    [catalog.movies]
  );
  const groupedShowtimes = useMemo(
    () => groupBranchShowtimes(schedule?.showtimes ?? []),
    [schedule]
  );
  const scheduleRef = useCallback((node) => {
    if (node && activeCinema && activeDate) cinemaStore.ensureShowtimes(activeCinema.code, activeDate.id);
    return undefined;
  }, [activeCinema?.code, activeDate?.id]);
  const bindPage = useCallback((node) => {
    if (!node) return undefined;
    cinemaStore.ensureBranches();
    catalogStore.ensureMovies();
    if (branches.some((branch) => branch.id === requestedBranchId)) setPreferredCinemaId(requestedBranchId);
    return undefined;
  }, [branches, requestedBranchId, setPreferredCinemaId]);

  const handleBranchChange = (event) => {
    const branchId = event.target.value;
    setSearchParams(branchId ? { branch: branchId } : {}, { replace: true });
    const selected = branches.find((branch) => branch.id === branchId);
    if (selected) setPreferredCinemaId(selected.id);
  };

  const resetFilters = () => {
    setQuery('');
    setCity('');
  };

  const branchError = branchState.status === 'error';
  const scheduleLoading = !schedule || schedule.status === 'idle' || schedule.status === 'loading';

  return (
    <main ref={bindPage} data-testid="cinemas-page">
      <section className="page-banner">
        <div className="container">
          <h1 className="page-banner-title">Hệ thống rạp MARUMO</h1>
          <p className="page-banner-sub">
            Chọn rạp để xem thông tin chi nhánh và lịch chiếu hằng ngày.
          </p>
        </div>
      </section>

      <section className="section section-light">
        <div className="container">
          {branchState.status === 'idle' || branchState.status === 'loading' ? (
            <div className="cinemas-empty-state" role="status">Đang tải danh sách rạp...</div>
          ) : null}

          {branchError ? (
            <div className="cinemas-empty-state" role="alert">
              <p>{branchState.error || 'Không thể tải danh sách rạp.'}</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => cinemaStore.reloadBranches()}>
                Thử lại
              </button>
            </div>
          ) : null}

          {branchState.status === 'ready' && branches.length === 0 ? (
            <div className="cinemas-empty-state" role="status">
              <p>Hiện chưa có rạp đang hoạt động.</p>
            </div>
          ) : null}

          {branchState.status === 'ready' && branches.length > 0 ? (
            <>
              <form
                className="cinemas-filters"
                role="search"
                aria-label="Tìm kiếm rạp chiếu phim"
                onSubmit={(event) => event.preventDefault()}
              >
                <div className="form-field">
                  <label htmlFor="cinemas-search" className="form-label">Tìm rạp</label>
                  <input
                    id="cinemas-search"
                    data-testid="cinemas-search"
                    type="search"
                    className="form-input"
                    placeholder="Tên rạp, tỉnh/thành hoặc địa chỉ..."
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="cinemas-city" className="form-label">Tỉnh / Thành phố</label>
                  <select
                    id="cinemas-city"
                    className="form-select"
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                  >
                    <option value="">Tất cả tỉnh / thành phố</option>
                    {cities.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </div>
                <p className="cinemas-results-count" role="status" data-testid="cinemas-results-count">
                  Tìm thấy {filteredCinemas.length} rạp
                </p>
              </form>

              {filteredCinemas.length === 0 ? (
                <div className="cinemas-empty-state">
                  <p>Không tìm thấy rạp phù hợp.</p>
                  <p>Thử từ khóa khác hoặc chọn tỉnh/thành phố khác.</p>
                  <button type="button" className="btn btn-outline btn-sm" onClick={resetFilters}>Đặt lại bộ lọc</button>
                </div>
              ) : (
                <div className="cinema-detail-panel">
                  <div className="cinema-branch-toolbar">
                    <label htmlFor="cinema-branch-select" className="cinema-branch-toolbar-label">Chọn rạp</label>
                    <select
                      id="cinema-branch-select"
                      className="form-select cinema-branch-select"
                      value={activeCinema.id}
                      onChange={handleBranchChange}
                    >
                      {filteredCinemas.map((branch) => (
                        <option key={branch.id} value={branch.id}>{branch.name}{branch.city ? ` · ${branch.city}` : ''}</option>
                      ))}
                    </select>
                  </div>

                  <div className="cinema-info-card" data-testid="cinema-info-card">
                    <Link
                      to={`/cinemas/${activeCinema.code}`}
                      className="cinema-info-media-link"
                      aria-label={`Xem chi tiết ${activeCinema.name}`}
                    >
                      <img
                        src={getCinemaPresentation(activeCinema.code).image}
                        srcSet="/src/assets/images/cinema-auditorium-720.webp 720w, /src/assets/images/cinema-auditorium-1376.webp 1376w"
                        sizes="(max-width: 767px) calc(100vw - 32px), 360px"
                        alt={`Không gian phòng chiếu ${activeCinema.name}`}
                        className="cinema-info-img"
                        referrerPolicy="no-referrer"
                      />
                    </Link>

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
                        <h2 style={{ fontSize: '1.5rem' }}>
                          <Link to={`/cinemas/${activeCinema.code}`} className="cinema-info-title-link">{activeCinema.name}</Link>
                        </h2>
                        {preferredCinemaId === activeCinema.id ? (
                          <span className="cinema-selected-label">
                            <Check size={15} aria-hidden="true" />
                            <span>Rạp yêu thích</span>
                          </span>
                        ) : (
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => setPreferredCinemaId(activeCinema.id)}>
                            Đặt làm rạp yêu thích
                          </button>
                        )}
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.9375rem', color: 'var(--color-text-secondary)', marginBottom: '14px' }}>
                        <span>
                          <MapPin size={15} style={{ display: 'inline', verticalAlign: '-2px', marginRight: '6px' }} aria-hidden="true" />
                          {[activeCinema.address, activeCinema.addressDetail, activeCinema.city].filter(Boolean).join(', ') || 'Địa chỉ đang cập nhật'}
                        </span>
                        {activeCinema.phone ? (
                          <span className="tabular-nums">
                            <Phone size={15} style={{ display: 'inline', verticalAlign: '-2px', marginRight: '6px' }} aria-hidden="true" />
                            {activeCinema.phone}
                          </span>
                        ) : null}
                        {activeCinema.description ? <span>{activeCinema.description}</span> : null}
                      </div>

                      <Link to={`/cinemas/${activeCinema.code}`} className="cinema-detail-inline-link">
                        Xem chi tiết rạp
                        <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    </div>
                  </div>

                  <div className="date-strip" role="tablist" aria-label="Chọn ngày xem phim">
                    {DATES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={selectedDateId === item.id}
                        className={`date-btn ${selectedDateId === item.id ? 'is-active' : ''}`}
                        onClick={() => setSelectedDateId(item.id)}
                      >
                        <span className="date-btn-day">{item.dayName}</span>
                        <span className="date-btn-date">{item.dateLabel}</span>
                      </button>
                    ))}
                  </div>

                  <div ref={scheduleRef} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {scheduleLoading ? (
                      <div className="cinemas-empty-state" role="status">Đang tải lịch chiếu...</div>
                    ) : null}
                    {schedule?.status === 'error' ? (
                      <div className="cinemas-empty-state" role="alert">
                        <p>{schedule.error || 'Không thể tải lịch chiếu.'}</p>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => cinemaStore.reloadShowtimes(activeCinema.code, activeDate.id)}>
                          Thử lại
                        </button>
                      </div>
                    ) : null}
                    {schedule?.status === 'ready' && groupedShowtimes.length === 0 ? (
                      <div className="cinemas-empty-state" role="status">
                        <p>Ngày này chưa có suất chiếu tại {activeCinema.name}.</p>
                      </div>
                    ) : null}

                    {groupedShowtimes.map((movieRow) => {
                      const movie = moviesById.get(movieRow.id);
                      return (
                        <div key={movieRow.id} className="cinema-movie-row">
                          {movie?.posterImage ? (
                            <img src={movie.posterImage} alt={`Áp phích phim ${movieRow.title}`} className="cinema-movie-poster" referrerPolicy="no-referrer" />
                          ) : null}
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                              {movie?.ageRating ? <span className={`age-mark age-mark--${movie.ageRating}`}>{movie.ageRating}</span> : null}
                              <h3 style={{ fontSize: '1.125rem' }}>
                                {movieRow.slug ? <Link to={`/movies/${movieRow.slug}`}>{movieRow.title}</Link> : movieRow.title}
                              </h3>
                            </div>
                            {movie ? (
                              <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)', marginBottom: '12px' }}>
                                {movie.genre || 'Đang cập nhật'} · {movie.duration ? `${movie.duration} phút` : 'Thời lượng đang cập nhật'}
                              </div>
                            ) : null}

                            {movieRow.formats.map((format) => (
                              <div key={format.key} className="format-group">
                                <div className="format-group-label">{format.label}</div>
                                <div className="time-slots-row">
                                  {format.slots.map((slot) => (
                                    <button
                                      key={slot.id}
                                      type="button"
                                      className="time-slot-btn tabular-nums"
                                      disabled={!slot.isBookable}
                                      aria-label={slot.isBookable ? `Đặt vé suất ${slot.time} tại ${activeCinema.name}` : `${slot.time} tại ${activeCinema.name}, ${slot.status === 'SOLD_OUT' ? 'đã hết vé' : 'chưa mở bán'}`}
                                      onClick={() => {
                                        if (!slot.isBookable || !movieRow.slug) return;
                                        navigate(`/booking/${movieRow.id}?cinema=${activeCinema.id}&date=${activeDate.id}&showtime=${slot.id}`);
                                      }}
                                    >
                                      {slot.time}{slot.isBookable ? '' : ` · ${slot.status === 'SOLD_OUT' ? 'Hết vé' : 'Chưa mở bán'}`}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}
