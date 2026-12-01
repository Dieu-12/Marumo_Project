import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Archive, ArrowLeft, Edit2, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCurrency, formatDate, formatDateTime, formatDuration, formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { vietnamDateTime } from '../Showtimes/ShowtimeFormModal.jsx';
import { MovieArchiveModal } from './MovieArchiveModal.jsx';
import { MovieFormModal } from './MovieFormModal.jsx';
import { MovieVersionsPanel } from './MovieVersionsPanel.jsx';
import './MovieDetailPage.css';

function startRequest(requests, key) {
  requests.current[key]?.abort();
  const controller = new AbortController();
  requests.current[key] = controller;
  return controller;
}

function MovieDetailContent({ movieId }) {
  const { hasPermission, canReadCinemas, canCreateShowtimes, expireSession } = useAdminStore();
  const { locale, t } = useLocale();
  const canUpdate = hasPermission('movie.update');

  const [movie, setMovie] = useState(null);
  const [movieStatus, setMovieStatus] = useState('loading');
  const [movieError, setMovieError] = useState(null);

  const [versions, setVersions] = useState([]);
  const [versionsStatus, setVersionsStatus] = useState('loading');
  const [versionsError, setVersionsError] = useState('');

  const [showtimes, setShowtimes] = useState([]);
  const [showtimesStatus, setShowtimesStatus] = useState(canCreateShowtimes ? 'loading' : 'idle');
  const [showtimesError, setShowtimesError] = useState('');

  const [showtimeSearch, setShowtimeSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const lifecycle = useRef(0);
  const requests = useRef({});

  const loadMovie = useCallback(async () => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'movie');
    setMovieStatus('loading');
    setMovieError(null);
    try {
      const data = await adminApi.movies.get(movieId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setMovie(data.movie);
      setMovieStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setMovieError(error);
      setMovieStatus('error');
      expireSession(error);
    }
  }, [movieId, expireSession]);

  const loadVersions = useCallback(async () => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'versions');
    setVersionsStatus('loading');
    setVersionsError('');
    try {
      const data = await adminApi.movies.versions(movieId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setVersions(data.versions);
      setVersionsStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setVersionsError(apiErrorMessage(error, locale));
      setVersionsStatus('error');
      expireSession(error);
    }
  }, [movieId, expireSession, locale]);

  const loadShowtimes = useCallback(async () => {
    if (!canCreateShowtimes) return;
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'showtimes');
    setShowtimesStatus('loading');
    setShowtimesError('');
    try {
      const rows = await adminApi.showtimes.listByMovie(movieId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setShowtimes(rows);
      setShowtimesStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setShowtimesError(apiErrorMessage(error, locale));
      setShowtimesStatus('error');
      expireSession(error);
    }
  }, [movieId, canCreateShowtimes, expireSession, locale]);

  const refreshAll = useCallback(() => {
    loadMovie();
    loadVersions();
    if (canCreateShowtimes) loadShowtimes();
  }, [loadMovie, loadVersions, loadShowtimes, canCreateShowtimes]);

  const bindMovieDetail = useCallback((node) => {
    if (!node) return undefined;
    lifecycle.current += 1;
    refreshAll();
    return () => {
      lifecycle.current += 1;
      Object.values(requests.current).forEach((controller) => controller.abort());
      requests.current = {};
    };
  }, [refreshAll]);

  const orderedShowtimes = useMemo(
    () => [...showtimes].sort((left, right) => right.startAt.localeCompare(left.startAt) || Number(right.id) - Number(left.id)),
    [showtimes]
  );

  const filteredShowtimes = useMemo(() => {
    const query = showtimeSearch.trim().toLowerCase();
    if (!query) return orderedShowtimes;
    return orderedShowtimes.filter((showtime) =>
      [showtime.branchName, showtime.auditoriumName, showtime.versionName, showtime.formatName, showtime.showtimeCode]
        .some((value) => (value || '').toLowerCase().includes(query))
    );
  }, [orderedShowtimes, showtimeSearch]);

  const showtimeColumns = [
    {
      key: 'branchName',
      label: t('showtimes.colCinemaRoom'),
      sortable: true,
      sortKey: 'branchName',
      render: (showtime) => (
        <div>
          {canReadCinemas ? (
            <Link to={`/cinemas/${showtime.branchId}`} className="movie-branch-link">
              {showtime.branchName}
            </Link>
          ) : (
            <div>{showtime.branchName}</div>
          )}
          <div className="meta-row">{showtime.auditoriumName}</div>
        </div>
      ),
    },
    {
      key: 'versionName',
      label: t('movies.colVersionName'),
      sortable: true,
      sortKey: 'versionName',
      render: (showtime) => (
        <div>
          <div>{showtime.versionName}</div>
          <div className="meta-row">{showtime.formatName}</div>
        </div>
      ),
    },
    {
      key: 'startAt',
      label: t('showtimes.colSchedule'),
      sortable: true,
      sortKey: 'startAt',
      render: (showtime) => (
        <div className="tabular-nums">
          {vietnamDateTime(showtime.startAt).replace('T', ' ')}
          <div className="meta-row">{t('showtimes.toTime', { time: vietnamDateTime(showtime.endAt).replace('T', ' ') })}</div>
        </div>
      ),
    },
    {
      key: 'seatCount',
      label: t('showtimes.colInventorySeats'),
      align: 'right',
      sortable: true,
      sortKey: 'seatCount',
    },
    {
      key: 'baseTicketPrice',
      label: t('showtimes.colBasePrice'),
      align: 'right',
      sortable: true,
      sortKey: 'baseTicketPrice',
      render: (showtime) => formatCurrency(showtime.baseTicketPrice, 'VND'),
    },
    {
      key: 'statusCode',
      label: t('common.status'),
      render: (showtime) => <StatusBadge status={showtime.statusCode || showtime.status} />,
    },
    {
      key: 'showtimeCode',
      label: t('showtimes.colCode'),
      render: (showtime) => (
        <Link to={`/showtimes/${showtime.id}`} className="mono-code movie-branch-link">
          {showtime.showtimeCode}
        </Link>
      ),
    },
  ];

  const productionText = movie
    ? [movie.productionCompany, movie.productionYear].filter(Boolean).join(' · ') || '—'
    : '—';

  return (
    <div ref={bindMovieDetail}>
      <div className="movie-detail-breadcrumb">
        <Link to="/movies" className="movie-back-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{t('movies.backToList')}</span>
        </Link>
      </div>

      <PageHeader
        title={movie?.title || t('movies.detailsTitle')}
        subtitle={movie ? `${movie.movieCode} · ${movie.slug}` : t('movies.loadingDetails')}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refreshAll} disabled={movieStatus === 'loading'}>
              <RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}
            </Button>
            {movie && canUpdate ? (
              <Button variant="secondary" onClick={() => setFormOpen(true)}>
                <Edit2 size={15} aria-hidden="true" /> {t('movies.editMovie')}
              </Button>
            ) : null}
            {movie && canUpdate && movie.status !== 'ARCHIVED' ? (
              <Button variant="danger" onClick={() => setArchiveOpen(true)}>
                <Archive size={15} aria-hidden="true" /> {t('movies.archiveMovie')}
              </Button>
            ) : null}
          </>
        }
      />

      {movieStatus === 'error' ? (
        <div className="movie-inline-error" role="alert">
          <span>{apiErrorMessage(movieError, locale)}</span>
          <Button variant="secondary" size="sm" onClick={refreshAll}>{t('common.retry')}</Button>
        </div>
      ) : null}

      {movieStatus === 'loading' && !movie ? (
        <div className="surface-card movie-detail-loading">
          <p role="status">{t('movies.loadingDetails')}</p>
        </div>
      ) : null}

      {movie ? (
        <>
          <div className="movie-detail-summary-strip">
            <div className="movie-summary-tile">
              <span className="movie-summary-tile-label">{t('common.status')}</span>
              <span className="movie-summary-tile-value">
                <StatusBadge status={movie.status} />
              </span>
            </div>
            <div className="movie-summary-tile">
              <span className="movie-summary-tile-label">{t('movies.detailDuration')}</span>
              <span className="movie-summary-tile-value tabular-nums">
                {formatDuration(movie.durationMinutes, locale)}
              </span>
            </div>
            <div className="movie-summary-tile">
              <span className="movie-summary-tile-label">{t('movies.versionsCountTile')}</span>
              <span className="movie-summary-tile-value tabular-nums">
                {formatNumber(versions.length, locale)}
              </span>
            </div>
            <div className="movie-summary-tile">
              <span className="movie-summary-tile-label">{t('movies.detailReleaseDate')}</span>
              <span className="movie-summary-tile-value tabular-nums">
                {formatDate(movie.releaseDate, locale)}
              </span>
            </div>
          </div>

          <section className="surface-card movie-info-card">
            <div className="movie-detail-kv-grid">
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.detailMovieCode')}</span>
                <span className="movie-detail-kv-value mono-code">{movie.movieCode}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.colSlug')}</span>
                <span className="movie-detail-kv-value mono-code">{movie.slug}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.originalTitle')}</span>
                <span className="movie-detail-kv-value">{movie.originalTitle || '—'}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.director')}</span>
                <span className="movie-detail-kv-value">{movie.directorDisplay || '—'}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.originalLanguage')}</span>
                <span className="movie-detail-kv-value">{movie.originalLanguageCode || '—'}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.production')}</span>
                <span className="movie-detail-kv-value">{productionText}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.releaseDate')}</span>
                <span className="movie-detail-kv-value tabular-nums">{formatDate(movie.releaseDate, locale)}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.endDate')}</span>
                <span className="movie-detail-kv-value tabular-nums">{formatDate(movie.endDate, locale)}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.featuredLabel')}</span>
                <span className="movie-detail-kv-value">{movie.isFeatured ? t('common.yes') : t('common.no')}</span>
              </div>
              <div className="movie-detail-kv">
                <span className="movie-detail-kv-label">{t('movies.updatedAt')}</span>
                <span className="movie-detail-kv-value tabular-nums">{formatDateTime(movie.updatedAt, locale)}</span>
              </div>
              <div className="movie-detail-kv movie-detail-description">
                <span className="movie-detail-kv-label">{t('movies.synopsis')}</span>
                <p className="movie-detail-synopsis">{movie.synopsis || t('movies.noSynopsis')}</p>
              </div>
            </div>
          </section>

          <section className="movie-detail-section">
            <div className="movie-detail-section-header">
              <div>
                <h2>{t('movies.versionsSectionTitle')}</h2>
                <p>{t('movies.versionsSectionSubtitle')}</p>
              </div>
            </div>
            <div className="surface-card movie-detail-panel">
              <MovieVersionsPanel
                movieId={movie.id}
                versions={versions}
                loadingVersions={versionsStatus === 'loading'}
                listError={versionsError}
                onRetry={loadVersions}
                onVersionsChange={setVersions}
              />
            </div>
          </section>

          {canCreateShowtimes ? (
            <section className="movie-detail-section">
              <div className="movie-detail-section-header">
                <div>
                  <h2>{t('movies.showtimesSectionTitle')}</h2>
                  <p>{t('movies.showtimesSectionSubtitle')}</p>
                </div>
                <Button variant="secondary" size="sm" onClick={loadShowtimes} disabled={showtimesStatus === 'loading'}>
                  <RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}
                </Button>
              </div>
              <DataTable
                columns={showtimeColumns}
                data={filteredShowtimes}
                searchQuery={showtimeSearch}
                onSearchChange={setShowtimeSearch}
                searchPlaceholder={t('showtimes.searchPlaceholder')}
                isLoading={showtimesStatus === 'loading'}
                errorMessage={showtimesError}
                onRetry={loadShowtimes}
                emptyTitle={t('movies.emptyShowtimesTitle')}
                emptyDescription={t('movies.emptyShowtimesDesc')}
              />
            </section>
          ) : null}
        </>
      ) : null}

      {formOpen && movie ? (
        <MovieFormModal
          key={movie.id}
          isOpen
          editingMovie={movie}
          onClose={() => setFormOpen(false)}
          onSaved={(saved) => setMovie(saved)}
        />
      ) : null}

      {archiveOpen && movie ? (
        <MovieArchiveModal
          key={movie.id}
          movie={movie}
          onClose={() => setArchiveOpen(false)}
          onArchived={(updated) => setMovie(updated)}
        />
      ) : null}
    </div>
  );
}

export function MovieDetailPage() {
  const { movieId } = useParams();
  return <MovieDetailContent key={movieId} movieId={movieId} />;
}
