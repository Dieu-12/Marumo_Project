import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, Ticket } from 'lucide-react';
import { buildDateStrip, toVietnamDateId } from '../utils/catalogModel.js';
import { useApp } from '../context/AppContext.jsx';
import { catalogStore } from '../utils/catalogStore.js';
import { cinemaStore } from '../utils/cinemaStore.js';
import './QuickTicketBar.css';

const SCHEDULE_DAYS = 12;

export default function QuickTicketBar() {
  const navigate = useNavigate();
  const { preferredCinemaId } = useApp();
  const [bookingOpen, setBookingOpen] = useState(false);
  const [movieChoice, setMovieChoice] = useState('');
  const [cinemaChoice, setCinemaChoice] = useState('');
  const [dateChoice, setDateChoice] = useState('');
  const [showtimeChoice, setShowtimeChoice] = useState('');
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
  const movies = useMemo(
    () => catalog.movies.filter((movie) => movie.bookingEnabled),
    [catalog.movies]
  );
  const branches = cinemaState.branches.branches;
  const movie = movies.find((item) => item.id === movieChoice) ?? movies[0] ?? null;
  const branch = branches.find((item) => item.id === cinemaChoice) ??
    branches.find((item) => item.id === preferredCinemaId) ??
    branches[0] ?? null;
  const todayId = toVietnamDateId(new Date());
  const schedule = branch
    ? cinemaState.schedules[`${branch.code}\u0000${todayId}\u0000${SCHEDULE_DAYS}`]
    : null;
  const bookableMovieShowtimes = useMemo(
    () => (schedule?.showtimes ?? []).filter((showtime) => showtime.movieId === movie?.id && showtime.isBookable),
    [schedule, movie?.id]
  );
  const dateOptions = useMemo(() => buildDateStrip(bookableMovieShowtimes), [bookableMovieShowtimes]);
  const date = dateOptions.find((item) => item.id === dateChoice) ?? dateOptions[0] ?? null;
  const showtimes = useMemo(
    () => (date ? bookableMovieShowtimes.filter((showtime) => showtime.dateId === date.id) : []),
    [bookableMovieShowtimes, date?.id]
  );
  const activeShowtime = showtimes.find((showtime) => showtime.id === showtimeChoice) ?? showtimes[0] ?? null;

  const bindQuickTicket = useCallback((node) => {
    if (!node) return undefined;
    catalogStore.ensureMovies();
    cinemaStore.ensureBranches();
    return undefined;
  }, []);

  const bindSchedule = useCallback((node) => {
    if (node && branch) cinemaStore.ensureShowtimes(branch.code, todayId, SCHEDULE_DAYS);
    return undefined;
  }, [branch?.code, todayId]);

  const handleMovieChange = (value) => {
    setMovieChoice(value);
    setShowtimeChoice('');
  };

  const handleCinemaChange = (value) => {
    setCinemaChoice(value);
    setShowtimeChoice('');
  };

  const handleDateChange = (value) => {
    setDateChoice(value);
    setShowtimeChoice('');
  };

  const handleQuickBuy = (event) => {
    event.preventDefault();
    if (!movie || !branch || !date || !activeShowtime?.isBookable) return;
    const params = new URLSearchParams({
      cinema: branch.id,
      date: date.id,
      showtime: activeShowtime.id,
    });
    navigate(`/booking/${movie.id}?${params.toString()}`);
  };

  const branchError = cinemaState.branches.status === 'error';
  const scheduleError = schedule?.status === 'error';
  const scheduleLoading = !schedule || schedule.status === 'idle' || schedule.status === 'loading';

  return (
    <section
      ref={bindQuickTicket}
      className={`container quick-ticket-wrap ${bookingOpen ? 'is-open' : 'is-collapsed'}`}
      aria-label="Đặt vé nhanh"
    >
      <form className="quick-ticket-bar" data-testid="quick-ticket-form" onSubmit={handleQuickBuy} aria-label="Đặt vé nhanh">
        <button
          type="button"
          className="quick-ticket-toggle"
          aria-expanded={bookingOpen}
          aria-controls="quick-ticket-fields"
          onClick={() => setBookingOpen((open) => !open)}
        >
          <span className="quick-ticket-toggle-copy">
            <strong>Đặt vé nhanh</strong>
            <span>Chọn phim, rạp, ngày và suất chiếu</span>
          </span>
          <ChevronDown size={20} aria-hidden="true" />
        </button>

        <div id="quick-ticket-fields" className="quick-ticket-fields">
          <div className="quick-ticket-field">
            <label htmlFor="quick-movie" className="quick-ticket-label">
              <span className="quick-ticket-step">1</span>
              <span>Chọn phim</span>
            </label>
            <select
              id="quick-movie"
              data-testid="quick-ticket-movie"
              className="quick-ticket-select"
              value={movie?.id ?? ''}
              onChange={(event) => handleMovieChange(event.target.value)}
              disabled={catalog.moviesStatus !== 'ready' || movies.length === 0}
            >
              {movies.length === 0 ? (
                <option value="">{catalog.moviesStatus === 'error' ? 'Không tải được phim' : 'Đang tải phim…'}</option>
              ) : (
                movies.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="quick-ticket-field">
            <label htmlFor="quick-cinema" className="quick-ticket-label">
              <span className="quick-ticket-step">2</span>
              <span>Chọn rạp</span>
            </label>
            <select
              id="quick-cinema"
              data-testid="quick-ticket-cinema"
              className="quick-ticket-select"
              value={branch?.id ?? ''}
              onChange={(event) => handleCinemaChange(event.target.value)}
              disabled={cinemaState.branches.status !== 'ready' || branches.length === 0}
            >
              {branches.length === 0 ? (
                <option value="">{branchError ? 'Không tải được rạp' : 'Đang tải rạp…'}</option>
              ) : (
                branches.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}{item.city ? ` · ${item.city}` : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="quick-ticket-field">
            <label htmlFor="quick-date" className="quick-ticket-label">
              <span className="quick-ticket-step">3</span>
              <span>Chọn ngày</span>
            </label>
            <select
              id="quick-date"
              data-testid="quick-ticket-date"
              className="quick-ticket-select"
              value={date?.id ?? ''}
              onChange={(event) => handleDateChange(event.target.value)}
              disabled={scheduleLoading || dateOptions.length === 0}
            >
              {dateOptions.length === 0 ? (
                <option value="">{scheduleLoading ? 'Đang tải lịch chiếu…' : 'Chưa có ngày mở bán'}</option>
              ) : (
                dateOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.fullLabel}
                  </option>
                ))
              )}
            </select>
          </div>

          <div ref={bindSchedule} className="quick-ticket-field">
            <label htmlFor="quick-showtime" className="quick-ticket-label">
              <span className="quick-ticket-step">4</span>
              <span>Chọn suất chiếu</span>
            </label>
            <select
              id="quick-showtime"
              data-testid="quick-ticket-showtime"
              className="quick-ticket-select tabular-nums"
              value={activeShowtime?.id ?? ''}
              onChange={(event) => setShowtimeChoice(event.target.value)}
              disabled={scheduleLoading || showtimes.length === 0}
            >
              {showtimes.length === 0 ? (
                <option value="">
                  {scheduleLoading
                    ? 'Đang tải suất chiếu…'
                    : dateOptions.length === 0
                      ? 'Phim chưa có suất tại rạp này'
                      : 'Ngày này không còn suất'}
                </option>
              ) : (
                showtimes.map((showtime) => (
                  <option key={showtime.id} value={showtime.id}>
                    {showtime.time} — {showtime.formatLabel || showtime.format} · còn {showtime.availableSeats} ghế
                  </option>
                ))
              )}
            </select>
          </div>

          {branchError ? (
            <div className="quick-ticket-field" role="alert">
              <span>{cinemaState.branches.error || 'Không thể tải danh sách rạp.'}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => cinemaStore.reloadBranches()}>Thử lại</button>
            </div>
          ) : null}
          {scheduleError ? (
            <div className="quick-ticket-field" role="alert">
              <span>{schedule.error || 'Không thể tải lịch chiếu.'}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => cinemaStore.reloadShowtimes(branch.code, todayId, SCHEDULE_DAYS)}>Thử lại</button>
            </div>
          ) : null}

          <button
            type="submit"
            className="btn btn-primary quick-ticket-btn"
            data-testid="quick-ticket-submit"
            disabled={!activeShowtime?.isBookable}
          >
            <Ticket size={17} aria-hidden="true" />
            <span>Xem chỗ ngồi</span>
          </button>
        </div>
      </form>
    </section>
  );
}
