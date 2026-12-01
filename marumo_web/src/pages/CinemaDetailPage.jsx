import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, MapPin, Phone } from 'lucide-react';
import { formatLabels, getCinemaPresentation } from '../data/cinemaData.js';
import { useApp } from '../context/AppContext.jsx';
import { catalogStore } from '../utils/catalogStore.js';
import { buildVietnamDateStrip, formatLabelForCode } from '../utils/catalogModel.js';
import { cinemaStore } from '../utils/cinemaStore.js';
import './CinemaDetailPage.css';

const scrollBehavior = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

const DATES = buildVietnamDateStrip();

function groupBranchShowtimes(showtimes) {
  const movies = new Map();
  showtimes.forEach((showtime) => {
    let movie = movies.get(showtime.movieId);
    if (!movie) {
      movie = { id: showtime.movieId, title: showtime.movieTitle, slug: showtime.movieSlug, formats: new Map() };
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

export default function CinemaDetailPage() {
  const { cinemaId: branchCode } = useParams();
  const navigate = useNavigate();
  const { preferredCinemaId, setPreferredCinemaId } = useApp();
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [selectedDateId, setSelectedDateId] = useState(DATES[0]?.id ?? '');
  const [moviesScroll, setMoviesScroll] = useState({ canPrev: false, canNext: false });
  const moviesTrackRef = useRef(null);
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
  const detail = cinemaState.details[branchCode] ?? { status: 'idle', branch: null, error: null, notFound: false };
  const branch = detail.branch;
  const activeDate = DATES.find((date) => date.id === selectedDateId) ?? DATES[0] ?? null;
  const schedule = branch && activeDate
    ? cinemaState.schedules[`${branch.code}\u0000${activeDate.id}`]
    : null;
  const branchShowtimes = schedule?.showtimes ?? [];
  const groupedShowtimes = useMemo(() => groupBranchShowtimes(branchShowtimes), [branchShowtimes]);
  const moviesById = useMemo(
    () => new Map(catalog.movies.map((movie) => [movie.id, movie])),
    [catalog.movies]
  );
  const bookableMovieIds = new Set(branchShowtimes.filter((showtime) => showtime.isBookable).map((showtime) => showtime.movieId));
  const featuredMovies = groupedShowtimes
    .filter((row) => bookableMovieIds.has(row.id))
    .map((row) => moviesById.get(row.id))
    .filter(Boolean)
    .slice(0, 8);
  const presentation = getCinemaPresentation(branchCode);
  const gallery = presentation.gallery;
  const galleryIndex = gallery.length ? activeImageIndex % gallery.length : 0;

  const updateMoviesScroll = useCallback(() => {
    const track = moviesTrackRef.current;
    if (!track) {
      setMoviesScroll({ canPrev: false, canNext: false });
      return;
    }
    const maxScrollLeft = track.scrollWidth - track.clientWidth - 1;
    setMoviesScroll({ canPrev: track.scrollLeft > 1, canNext: track.scrollLeft < maxScrollLeft });
  }, []);

  const bindTrack = useCallback((node) => {
    if (!node) return undefined;
    moviesTrackRef.current = node;
    updateMoviesScroll();
    window.addEventListener('resize', updateMoviesScroll);
    return () => window.removeEventListener('resize', updateMoviesScroll);
  }, [updateMoviesScroll, branchCode, featuredMovies.length]);

  const bindDetail = useCallback((node) => {
    if (!node) return undefined;
    cinemaStore.ensureBranch(branchCode);
    cinemaStore.ensureBranches();
    catalogStore.ensureMovies();
    return undefined;
  }, [branchCode]);

  const bindSchedule = useCallback((node) => {
    if (node && branch && activeDate) cinemaStore.ensureShowtimes(branch.code, activeDate.id);
    return undefined;
  }, [branch?.code, activeDate?.id]);

  const scrollMovies = (direction) => {
    const track = moviesTrackRef.current;
    if (!track) return;
    const card = track.querySelector('.movie-card');
    const step = card ? card.getBoundingClientRect().width + 24 : track.clientWidth;
    track.scrollBy({ left: step * direction, behavior: scrollBehavior() });
  };

  const isPreferred = preferredCinemaId === branch?.id;
  const address = [branch?.address, branch?.addressDetail, branch?.city].filter(Boolean).join(', ');
  const scheduleLoading = !schedule || schedule.status === 'idle' || schedule.status === 'loading';

  if (detail.status === 'idle' || detail.status === 'loading') {
    return (
      <main className="cinema-detail-page" ref={bindDetail}>
        <section className="section section-light">
          <div className="container cinema-movies-empty" role="status">Đang tải thông tin rạp...</div>
        </section>
      </main>
    );
  }

  if (detail.notFound) {
    return (
      <main className="cinema-detail-page" ref={bindDetail}>
        <section className="section section-light">
          <div className="container cinema-movies-empty" role="alert">
            <h1>Không tìm thấy rạp</h1>
            <p>Rạp này không tồn tại hoặc hiện không mở cửa.</p>
            <Link to="/cinemas" className="btn btn-primary">Xem tất cả rạp</Link>
          </div>
        </section>
      </main>
    );
  }

  if (detail.status === 'error' || !branch) {
    return (
      <main className="cinema-detail-page" ref={bindDetail}>
        <section className="section section-light">
          <div className="container cinema-movies-empty" role="alert">
            <h1>Không thể tải thông tin rạp</h1>
            <p>{detail.error || 'Đã xảy ra lỗi khi tải thông tin rạp.'}</p>
            <button type="button" className="btn btn-primary" onClick={() => cinemaStore.reloadBranch(branchCode)}>Thử lại</button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="cinema-detail-page" ref={bindDetail}>
      <section className="cinema-detail-hero">
        <div className="container cinema-detail-hero-grid">
          <div className="cinema-detail-copy">
            <Link to="/cinemas" className="cinema-back-link">
              <ArrowLeft size={16} aria-hidden="true" />
              Tất cả rạp
            </Link>

            <p className="cinema-detail-eyebrow">MARUMO · {branch.city || 'Hệ thống rạp'}</p>
            <h1 className="cinema-detail-title">{branch.name}</h1>
            <p className="cinema-detail-lead">{branch.description || address || 'Thông tin rạp đang được cập nhật.'}</p>

            <div className="cinema-detail-actions">
              {isPreferred ? (
                <span className="cinema-detail-preferred">
                  <Check size={16} aria-hidden="true" />
                  Rạp yêu thích của bạn
                </span>
              ) : (
                <button type="button" className="btn btn-outline-light btn-lg" onClick={() => setPreferredCinemaId(branch.id)}>
                  Chọn làm rạp yêu thích
                </button>
              )}
            </div>
          </div>

          <div className="cinema-banner-slider" role="group" aria-label={`Hình ảnh ${branch.name}`}>
            <div className="cinema-banner-track" style={{ transform: `translateX(-${galleryIndex * 100}%)` }}>
              {gallery.map((image, index) => (
                <figure key={image.src} className="cinema-banner-slide" aria-hidden={index !== galleryIndex}>
                  <img src={image.src} alt={`${image.alt} — ${branch.name}`} referrerPolicy="no-referrer" />
                  <figcaption>{image.label}</figcaption>
                </figure>
              ))}
            </div>

            {gallery.length > 1 ? (
              <>
                <button type="button" className="cinema-banner-arrow cinema-banner-arrow--prev" aria-label="Ảnh rạp trước" onClick={() => setActiveImageIndex((galleryIndex - 1 + gallery.length) % gallery.length)}>
                  <ChevronLeft size={20} aria-hidden="true" />
                </button>
                <button type="button" className="cinema-banner-arrow cinema-banner-arrow--next" aria-label="Ảnh rạp tiếp theo" onClick={() => setActiveImageIndex((galleryIndex + 1) % gallery.length)}>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
                <div className="cinema-banner-dots" role="group" aria-label="Chọn ảnh rạp">
                  {gallery.map((image, index) => (
                    <button key={image.src} type="button" className={`cinema-banner-dot ${index === galleryIndex ? 'is-active' : ''}`} aria-pressed={index === galleryIndex} aria-label={`Xem ảnh ${image.label}`} onClick={() => setActiveImageIndex(index)} />
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </section>

      <section className="section section-light">
        <div className="container cinema-detail-body">
          <div className="cinema-detail-info-card">
            <h2 className="cinema-detail-section-title">Thông tin rạp</h2>
            <dl className="cinema-detail-info-grid">
              <div>
                <dt><MapPin size={15} aria-hidden="true" />Địa chỉ</dt>
                <dd>{address || 'Địa chỉ đang cập nhật'}</dd>
              </div>
              {branch.phone ? <div><dt><Phone size={15} aria-hidden="true" />Hotline</dt><dd className="tabular-nums">{branch.phone}</dd></div> : null}
              {branch.email ? <div><dt>Email</dt><dd>{branch.email}</dd></div> : null}
            </dl>
          </div>

          <aside className="cinema-detail-aside">
            <div>
              <h2 className="cinema-detail-section-title">Lịch chiếu tại rạp</h2>
              <p className="cinema-detail-aside-sub">Chọn ngày để xem các suất được cập nhật từ hệ thống.</p>
            </div>
            <Link to={`/cinemas?branch=${branch.id}`} className="btn btn-outline btn-sm">Mở trang lịch chiếu</Link>
          </aside>
        </div>
      </section>

      <section ref={bindSchedule} className="section cinema-detail-movies" aria-labelledby="cinema-movies-heading">
        <div className="container">
          <div className="section-header">
            <div>
              <div className="section-heading-group">
                <span className="section-accent-bar" aria-hidden="true" />
                <h2 id="cinema-movies-heading" className="section-title">Phim và suất chiếu</h2>
              </div>
              <p className="section-subtitle">{activeDate?.fullLabel} · {branch.name}</p>
            </div>
          </div>

          <div className="date-strip" role="tablist" aria-label="Chọn ngày xem phim">
            {DATES.map((date) => (
              <button key={date.id} type="button" role="tab" aria-selected={activeDate?.id === date.id} className={`date-btn ${activeDate?.id === date.id ? 'is-active' : ''}`} onClick={() => setSelectedDateId(date.id)}>
                <span className="date-btn-day">{date.dayName}</span>
                <span className="date-btn-date">{date.dateLabel}</span>
              </button>
            ))}
          </div>

          {scheduleLoading ? <p className="cinema-movies-empty" role="status">Đang tải lịch chiếu...</p> : null}
          {schedule?.status === 'error' ? (
            <div className="cinema-movies-empty" role="alert">
              <p>{schedule.error || 'Không thể tải lịch chiếu.'}</p>
              <button type="button" className="btn btn-primary" onClick={() => cinemaStore.reloadShowtimes(branch.code, activeDate.id)}>Thử lại</button>
            </div>
          ) : null}
          {schedule?.status === 'ready' && groupedShowtimes.length === 0 ? (
            <p className="cinema-movies-empty" role="status">Ngày này chưa có suất chiếu tại rạp.</p>
          ) : null}

          {groupedShowtimes.length > 0 ? (
            <div className="cinema-schedule-list">
              {groupedShowtimes.map((movieRow) => {
                const movie = moviesById.get(movieRow.id);
                return (
                  <article key={movieRow.id} className="cinema-movie-row">
                    {movie?.posterImage ? <img src={movie.posterImage} alt={`Áp phích phim ${movieRow.title}`} className="cinema-movie-poster" referrerPolicy="no-referrer" /> : null}
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                        {movie?.ageRating ? <span className={`age-mark age-mark--${movie.ageRating}`}>{movie.ageRating}</span> : null}
                        <h3 style={{ fontSize: '1.125rem' }}>
                          {movieRow.slug ? <Link to={`/movies/${movieRow.slug}`}>{movieRow.title}</Link> : movieRow.title}
                        </h3>
                      </div>
                      {movie ? <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)', marginBottom: '12px' }}>{movie.genre || 'Đang cập nhật'} · {movie.duration ? `${movie.duration} phút` : 'Thời lượng đang cập nhật'}</div> : null}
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
                                aria-label={slot.isBookable ? `Đặt vé suất ${slot.time} tại ${branch.name}, còn ${slot.availableSeats} ghế trống` : `${slot.time} tại ${branch.name}, ${slot.status === 'SOLD_OUT' ? 'đã hết vé' : 'chưa mở bán'}`}
                                onClick={() => {
                                  if (!slot.isBookable || !movieRow.slug) return;
                                  navigate(`/booking/${movieRow.id}?cinema=${branch.id}&date=${activeDate.id}&showtime=${slot.id}`);
                                }}
                              >
                                <span className="time-slot-time">{slot.time}</span>
                                {slot.isBookable ? (
                                  <span className="time-slot-seats">{slot.availableSeats} ghế trống</span>
                                ) : (
                                  <span className="time-slot-seats">{slot.status === 'SOLD_OUT' ? 'Hết vé' : 'Chưa mở bán'}</span>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : null}
        </div>
      </section>

      {featuredMovies.length > 0 ? (
        <section className="section section-light" aria-labelledby="cinema-bookable-movies-heading">
          <div className="container">
            <div className="section-header">
              <div>
                <div className="section-heading-group">
                  <span className="section-accent-bar" aria-hidden="true" />
                  <h2 id="cinema-bookable-movies-heading" className="section-title">Phim đang mở bán</h2>
                </div>
                <p className="section-subtitle">Các lựa chọn có suất còn chỗ tại {branch.name}.</p>
              </div>
            </div>
            <div className="cinema-movies-slider">
              <button type="button" className="cinema-movies-arrow cinema-movies-arrow--prev" aria-label="Trượt danh sách phim sang trái" disabled={!moviesScroll.canPrev} onClick={() => scrollMovies(-1)}><ChevronLeft size={20} aria-hidden="true" /></button>
              <div className="cinema-movies-track" ref={bindTrack} onScroll={updateMoviesScroll}>
                {featuredMovies.map((movie) => (
                  <article key={movie.id} className="cinema-featured-movie-card">
                    {movie.posterImage ? <img src={movie.posterImage} alt={`Áp phích phim ${movie.title}`} referrerPolicy="no-referrer" /> : null}
                    <div>
                      <h3><Link to={`/movies/${movie.slug}`}>{movie.title}</Link></h3>
                      <Link className="btn btn-primary btn-sm" to={`/cinemas?branch=${branch.id}`}>Chọn suất chiếu</Link>
                    </div>
                  </article>
                ))}
              </div>
              <button type="button" className="cinema-movies-arrow cinema-movies-arrow--next" aria-label="Trượt danh sách phim sang phải" disabled={!moviesScroll.canNext} onClick={() => scrollMovies(1)}><ChevronRight size={20} aria-hidden="true" /></button>
            </div>
          </div>
        </section>
      ) : null}
    </main>
  );
}
