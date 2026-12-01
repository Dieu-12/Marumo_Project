import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Archive, Edit2, Eye, Layers, Plus, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { formatDate, formatDuration } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { MovieArchiveModal } from './MovieArchiveModal.jsx';
import { MovieFormModal } from './MovieFormModal.jsx';
import { MovieVersionsModal } from './MovieVersionsPanel.jsx';
import { MOVIE_STATUSES } from './movieHelpers.js';
import './MoviesPage.css';

export function MoviesPage() {
  const navigate = useNavigate();
  const { movies, loading, loadErrors, refreshMovies, hasPermission } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingMovie, setEditingMovie] = useState(null);
  const [versionMovie, setVersionMovie] = useState(null);
  const [archiveMovie, setArchiveMovie] = useState(null);

  const canCreate = hasPermission('movie.create');
  const canUpdate = hasPermission('movie.update');
  const canRead = canCreate || canUpdate || hasPermission('showtime.create');

  const filteredMovies = useMemo(
    () =>
      movies.filter(
        (movie) =>
          (!statusFilter || movie.status === statusFilter) &&
          [movie.title, movie.movieCode, movie.directorDisplay, movie.slug].some((value) =>
            (value || '').toLowerCase().includes(search.trim().toLowerCase())
          )
      ),
    [movies, statusFilter, search]
  );

  function openForm(movie = null) {
    setEditingMovie(movie);
    setFormOpen(true);
  }

  const columns = [
    {
      key: 'title',
      label: t('movies.colTitle'),
      sortable: true,
      sortKey: 'title',
      render: (movie) => (
        <div>
          <Link to={`/movies/${movie.id}`} className="movie-title-link">
            {movie.title}
          </Link>
          <div className="meta-row">
            {movie.movieCode} · {movie.directorDisplay || '—'}
          </div>
        </div>
      ),
    },
    { key: 'slug', label: t('movies.colSlug') },
    {
      key: 'durationMinutes',
      label: t('movies.colDuration'),
      sortable: true,
      sortKey: 'durationMinutes',
      render: (movie) => formatDuration(movie.durationMinutes, locale),
    },
    {
      key: 'releaseDate',
      label: t('movies.colReleaseDate'),
      sortable: true,
      sortKey: 'releaseDate',
      render: (movie) => formatDate(movie.releaseDate, locale),
    },
    {
      key: 'status',
      label: t('common.status'),
      sortable: true,
      sortKey: 'status',
      render: (movie) => <StatusBadge status={movie.status} />,
    },
  ];

  if (!canRead) return <p role="alert">{t('movies.noPermission')}</p>;

  return (
    <div>
      <PageHeader
        title={t('movies.title')}
        subtitle={t('movies.subtitle')}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refreshMovies} disabled={loading.movies}>
              <RefreshCw size={16} /> {t('common.refresh')}
            </Button>
            {canCreate ? (
              <Button variant="primary" onClick={() => openForm()}>
                <Plus size={16} /> {t('movies.addMovie')}
              </Button>
            ) : null}
          </>
        }
      />

      <DataTable
        columns={columns}
        data={filteredMovies}
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder={t('movies.searchPlaceholder')}
        isLoading={loading.movies}
        errorMessage={loadErrors.movies}
        onRetry={refreshMovies}
        filters={
          <select
            className="data-table-filter-select"
            aria-label={t('movies.filterStatusAria')}
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="">{t('common.allStatuses')}</option>
            {MOVIE_STATUSES.map((status) => (
              <option key={status} value={status}>{tStatus(status)}</option>
            ))}
          </select>
        }
        renderActions={(movie) => [
          { key: 'details', label: t('movies.viewDetails'), icon: Eye, onClick: () => navigate(`/movies/${movie.id}`) },
          { key: 'versions', label: t('movies.movieVersions'), icon: Layers, onClick: () => setVersionMovie(movie) },
          ...(canUpdate
            ? [
                { key: 'edit', label: t('movies.editMovie'), icon: Edit2, onClick: () => openForm(movie) },
                ...(movie.status === 'ARCHIVED'
                  ? []
                  : [{ key: 'archive', label: t('movies.archiveMovie'), icon: Archive, onClick: () => setArchiveMovie(movie) }]),
              ]
            : []),
        ]}
      />

      {formOpen ? (
        <MovieFormModal
          key={editingMovie?.id || 'new'}
          isOpen
          editingMovie={editingMovie}
          onClose={() => setFormOpen(false)}
        />
      ) : null}

      {archiveMovie ? (
        <MovieArchiveModal
          key={archiveMovie.id}
          movie={archiveMovie}
          onClose={() => setArchiveMovie(null)}
        />
      ) : null}

      {versionMovie ? (
        <MovieVersionsModal
          key={versionMovie.id}
          movie={versionMovie}
          onClose={() => setVersionMovie(null)}
        />
      ) : null}
    </div>
  );
}
