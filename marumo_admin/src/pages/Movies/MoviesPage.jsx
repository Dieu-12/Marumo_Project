import { useCallback, useMemo, useRef, useState } from 'react';
import { Archive, Edit2, Eye, Layers, Plus, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatDate, formatDuration } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import './MoviesPage.css';

const STATUSES = ['DRAFT', 'PUBLISHED', 'COMING_SOON', 'NOW_SHOWING', 'ENDED', 'ARCHIVED'];
const EMPTY_MOVIE = { movieCode: '', title: '', slug: '', durationMinutes: '120', directorDisplay: '', originalLanguageCode: '', releaseDate: '', endDate: '', status: 'DRAFT', synopsis: '', isFeatured: false };
const EMPTY_VERSION = { versionCode: '', versionName: '', audioLanguageId: '', subtitleLanguageId: '', formatId: '', isOriginalAudio: false, isActive: true };

function MovieVersions({ movie, onClose }) {
  const { catalogOptions, loading, loadErrors, refreshOptions, hasPermission, pushToast, expireSession } = useAdminStore();
  const { t, tStatus } = useLocale();
  const [versions, setVersions] = useState([]);
  const [values, setValues] = useState(EMPTY_VERSION);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [loadingVersions, setLoadingVersions] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pendingVersion, setPendingVersion] = useState(null);
  const [retryVersionCode, setRetryVersionCode] = useState('');
  const versionRequest = useRef(null);

  const loadVersions = useCallback(async () => {
    versionRequest.current?.abort();
    const controller = new AbortController();
    versionRequest.current = controller;
    setLoadingVersions(true);
    setListError('');
    try {
      const data = await adminApi.movies.versions(movie.id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setVersions(data.versions);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setListError(apiErrorMessage(failure));
      expireSession(failure);
    } finally {
      if (versionRequest.current === controller && !controller.signal.aborted) setLoadingVersions(false);
    }
  }, [movie.id, expireSession]);

  const bindVersions = useCallback((node) => {
    if (!node) return undefined;
    loadVersions();
    return () => versionRequest.current?.abort();
  }, [loadVersions]);

  async function checkVersion() {
    if (saving) return;
    setSaving(true);
    try {
      const data = await adminApi.movies.versions(movie.id);
      setVersions(data.versions);
      const found = data.versions.some((version) => version.versionCode === pendingVersion.versionCode.trim().toUpperCase());
      setPendingVersion(null);
      if (found) {
        setValues(EMPTY_VERSION);
        setRetryVersionCode('');
      } else setRetryVersionCode(pendingVersion.versionCode);
      setError(t(found ? 'movies.versionFound' : 'movies.versionMissing'));
    } catch (failure) {
      setError(apiErrorMessage(failure));
      expireSession(failure);
    } finally {
      setSaving(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || pendingVersion) return;
    setError('');
    setSaving(true);
    try {
      const result = await adminApi.movies.createVersion(movie.id, {
        ...values,
        versionCode: values.versionCode.trim(),
        versionName: values.versionName.trim(),
        audioLanguageId: Number(values.audioLanguageId),
        subtitleLanguageId: values.subtitleLanguageId ? Number(values.subtitleLanguageId) : null,
        formatId: Number(values.formatId),
      });
      setVersions((previous) => [...previous, result.version]);
      setValues(EMPTY_VERSION);
      setRetryVersionCode('');
      pushToast(t('movies.toastVersionCreated'));
    } catch (failure) {
      setError(apiErrorMessage(failure));
      if (failure.outcomeUnknown) setPendingVersion(values);
      expireSession(failure);
    } finally {
      setSaving(false);
    }
  }

  const languageName = (id) => catalogOptions.languages.find((language) => language.id === id)?.name || id || '—';
  const columns = [
    { key: 'versionCode', label: t('movies.colVersionCode') },
    { key: 'versionName', label: t('movies.colVersionName') },
    { key: 'audioLanguageId', label: t('movies.colAudio'), render: (version) => languageName(version.audioLanguageId) },
    { key: 'subtitleLanguageId', label: t('movies.colSubtitles'), render: (version) => languageName(version.subtitleLanguageId) },
    { key: 'formatId', label: t('movies.colFormat'), render: (version) => catalogOptions.formats.find((format) => format.id === version.formatId)?.name || version.formatId },
    { key: 'isActive', label: t('common.status'), render: (version) => tStatus(version.isActive ? 'ACTIVE' : 'INACTIVE') },
  ];

  return <Modal isOpen onClose={() => { if (!saving) onClose(); }} title={t('movies.versionsModalTitle', { title: movie.title })} size="lg" footer={<Button variant="secondary" onClick={onClose} disabled={saving}>{t('common.close')}</Button>}>
    <div ref={bindVersions}>
    <DataTable columns={columns} data={versions} isLoading={loadingVersions} errorMessage={listError} onRetry={loadVersions} emptyTitle={t('movies.emptyVersionsTitle')} emptyDescription={t('movies.emptyVersionsDesc')} />
    {hasPermission('movie.create') ? <form id="version-form" onSubmit={submit} className="form-section" style={{ marginTop: 20 }}>
      <h3 className="form-section-title">{t('movies.addVersionTitle')}</h3>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {pendingVersion ? <Button type="button" variant="secondary" onClick={checkVersion} disabled={saving}>{t('common.checkResult')}</Button> : null}
      {loadErrors.options ? <p className="form-error" role="alert">{loadErrors.options} <Button type="button" variant="ghost" onClick={refreshOptions}>{t('movies.retryOptions')}</Button></p> : null}
      <fieldset className="form-grid" disabled={saving || Boolean(pendingVersion)} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="form-field"><label className="form-label" htmlFor="version-code">{t('movies.versionCode')}</label><input id="version-code" className="form-input" disabled={Boolean(retryVersionCode)} value={values.versionCode} maxLength={50} pattern="[A-Za-z0-9][A-Za-z0-9_-]*" onChange={(event) => setValues({ ...values, versionCode: event.target.value })} required /></div>
        <div className="form-field"><label className="form-label" htmlFor="version-name">{t('movies.versionName')}</label><input id="version-name" className="form-input" value={values.versionName} maxLength={150} onChange={(event) => setValues({ ...values, versionName: event.target.value })} required /></div>
        <div className="form-field"><label className="form-label" htmlFor="version-audio">{t('movies.audioLanguage')}</label><select id="version-audio" className="form-select" value={values.audioLanguageId} onChange={(event) => setValues({ ...values, audioLanguageId: event.target.value })} required><option value="">{t('movies.selectLanguage')}</option>{catalogOptions.languages.map((language) => <option key={language.id} value={language.id}>{language.name}</option>)}</select></div>
        <div className="form-field"><label className="form-label" htmlFor="version-subtitle">{t('movies.subtitleLanguage')}</label><select id="version-subtitle" className="form-select" value={values.subtitleLanguageId} onChange={(event) => setValues({ ...values, subtitleLanguageId: event.target.value })}><option value="">{t('common.none')}</option>{catalogOptions.languages.map((language) => <option key={language.id} value={language.id}>{language.name}</option>)}</select></div>
        <div className="form-field"><label className="form-label" htmlFor="version-format">{t('movies.screeningFormat')}</label><select id="version-format" className="form-select" value={values.formatId} onChange={(event) => setValues({ ...values, formatId: event.target.value })} required><option value="">{t('movies.selectFormat')}</option>{catalogOptions.formats.map((format) => <option key={format.id} value={format.id}>{format.name}</option>)}</select></div>
        <div className="form-field"><label className="form-label"><input type="checkbox" checked={values.isOriginalAudio} onChange={(event) => setValues({ ...values, isOriginalAudio: event.target.checked })} /> {t('movies.originalAudio')}</label><label className="form-label"><input type="checkbox" checked={values.isActive} onChange={(event) => setValues({ ...values, isActive: event.target.checked })} /> {t('movies.activeVersion')}</label></div>
      </fieldset>
      <Button type="submit" variant="primary" disabled={saving || Boolean(pendingVersion) || loadingVersions || loading.options || Boolean(loadErrors.options)}>{saving ? t('common.saving') : t('movies.addVersionBtn')}</Button>
    </form> : null}
    </div>
  </Modal>;
}

export function MoviesPage() {
  const { movies, saveMovie, loading, loadErrors, refreshMovies, hasPermission, expireSession, pushToast } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingMovie, setEditingMovie] = useState(null);
  const [values, setValues] = useState(EMPTY_MOVIE);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingMovie, setPendingMovie] = useState(null);
  const [retryMovieCode, setRetryMovieCode] = useState('');
  const [detailMovie, setDetailMovie] = useState(null);
  const [versionMovie, setVersionMovie] = useState(null);
  const [archiveMovie, setArchiveMovie] = useState(null);
  const [pendingArchive, setPendingArchive] = useState(false);
  const canCreate = hasPermission('movie.create');
  const canUpdate = hasPermission('movie.update');
  const canRead = canCreate || canUpdate || hasPermission('showtime.create');
  const filteredMovies = useMemo(() => movies.filter((movie) => (!statusFilter || movie.status === statusFilter) && [movie.title, movie.movieCode, movie.directorDisplay, movie.slug].some((value) => (value || '').toLowerCase().includes(search.trim().toLowerCase()))), [movies, statusFilter, search]);

  function openForm(movie = null) {
    setEditingMovie(movie);
    setValues(movie ? Object.fromEntries(Object.keys(EMPTY_MOVIE).map((key) => [key, movie[key] ?? EMPTY_MOVIE[key]])) : EMPTY_MOVIE);
    setError('');
    setPendingMovie(null);
    setRetryMovieCode('');
    setFormOpen(true);
  }

  async function checkMovie() {
    if (saving) return;
    setSaving(true);
    try {
      const record = pendingMovie.id
        ? (await adminApi.movies.get(pendingMovie.id)).movie
        : (await adminApi.movies.listAll()).find((movie) => movie.movieCode === pendingMovie.values.movieCode.trim().toUpperCase());
      if (record && !pendingMovie.id) {
        setFormOpen(false);
        pushToast(t('movies.toastFound'));
      } else if (!record) setRetryMovieCode(pendingMovie.values.movieCode);
      setPendingMovie(null);
      setError(t(record ? 'movies.checkFound' : 'movies.checkMissing'));
      await refreshMovies();
    } catch (failure) {
      setError(apiErrorMessage(failure));
      expireSession(failure);
    } finally {
      setSaving(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || pendingMovie) return;
    setError('');
    setSaving(true);
    try {
      await saveMovie({ ...values, movieCode: values.movieCode.trim(), title: values.title.trim(), slug: values.slug.trim(), durationMinutes: Number(values.durationMinutes), directorDisplay: values.directorDisplay.trim() || null, originalLanguageCode: values.originalLanguageCode.trim() || null, synopsis: values.synopsis.trim() || null, releaseDate: values.releaseDate || null, endDate: values.endDate || null }, editingMovie?.id);
      setFormOpen(false);
    } catch (failure) {
      setError(apiErrorMessage(failure));
      if (failure.outcomeUnknown) setPendingMovie({ id: editingMovie?.id, values });
    } finally {
      setSaving(false);
    }
  }

  async function archive() {
    if (saving || pendingArchive) return;
    setSaving(true);
    setError('');
    try {
      await saveMovie({ status: 'ARCHIVED' }, archiveMovie.id);
      setArchiveMovie(null);
    } catch (failure) {
      setError(apiErrorMessage(failure));
      if (failure.outcomeUnknown) setPendingArchive(true);
    } finally {
      setSaving(false);
    }
  }

  async function checkArchive() {
    if (saving) return;
    setSaving(true);
    try {
      const { movie } = await adminApi.movies.get(archiveMovie.id);
      setPendingArchive(false);
      if (movie.status === 'ARCHIVED') {
        setArchiveMovie(null);
        pushToast(t('movies.toastArchived'));
      } else {
        setArchiveMovie(movie);
        setError(t('movies.checkArchivePending'));
      }
      await refreshMovies();
    } catch (failure) {
      setError(apiErrorMessage(failure));
      expireSession(failure);
    } finally {
      setSaving(false);
    }
  }

  const columns = [
    { key: 'title', label: t('movies.colTitle'), sortable: true, sortKey: 'title', render: (movie) => <div><div className="movie-title">{movie.title}</div><div className="meta-row">{movie.movieCode} · {movie.directorDisplay || '—'}</div></div> },
    { key: 'slug', label: t('movies.colSlug') },
    { key: 'durationMinutes', label: t('movies.colDuration'), sortable: true, sortKey: 'durationMinutes', render: (movie) => formatDuration(movie.durationMinutes, locale) },
    { key: 'releaseDate', label: t('movies.colReleaseDate'), sortable: true, sortKey: 'releaseDate', render: (movie) => formatDate(movie.releaseDate, locale) },
    { key: 'status', label: t('common.status'), sortable: true, sortKey: 'status', render: (movie) => <StatusBadge status={movie.status} /> },
  ];

  if (!canRead) return <p role="alert">{t('movies.noPermission')}</p>;

  return <div>
    <PageHeader title={t('movies.title')} subtitle={t('movies.subtitle')} actions={<><Button variant="secondary" size="sm" onClick={refreshMovies} disabled={loading.movies}><RefreshCw size={16} /> {t('common.refresh')}</Button>{canCreate ? <Button variant="primary" onClick={() => openForm()}><Plus size={16} /> {t('movies.addMovie')}</Button> : null}</>} />
    <DataTable columns={columns} data={filteredMovies} searchQuery={search} onSearchChange={setSearch} searchPlaceholder={t('movies.searchPlaceholder')} isLoading={loading.movies} errorMessage={loadErrors.movies} onRetry={refreshMovies} filters={<select className="data-table-filter-select" aria-label={t('movies.filterStatusAria')} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">{t('common.allStatuses')}</option>{STATUSES.map((status) => <option key={status} value={status}>{tStatus(status)}</option>)}</select>} renderActions={(movie) => [
      { key: 'details', label: t('movies.viewDetails'), icon: Eye, onClick: () => setDetailMovie(movie) },
      { key: 'versions', label: t('movies.movieVersions'), icon: Layers, onClick: () => setVersionMovie(movie) },
      ...(canUpdate ? [{ key: 'edit', label: t('movies.editMovie'), icon: Edit2, onClick: () => openForm(movie) }, ...(movie.status === 'ARCHIVED' ? [] : [{ key: 'archive', label: t('movies.archiveMovie'), icon: Archive, onClick: () => { setArchiveMovie(movie); setPendingArchive(false); setError(''); } }])] : []),
    ]} />
    <Modal isOpen={formOpen} onClose={() => { if (!saving) setFormOpen(false); }} title={editingMovie ? t('movies.editModalTitle', { title: editingMovie.title }) : t('movies.addModalTitle')} subtitle={t('movies.formSubtitle')} footer={<><Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>{t('common.cancel')}</Button><Button type="submit" form="movie-form" variant="primary" disabled={saving || Boolean(pendingMovie)}>{saving ? t('common.saving') : editingMovie ? t('common.saveChanges') : t('movies.addMovie')}</Button></>}>
      <form id="movie-form" onSubmit={submit}>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {pendingMovie ? <Button type="button" variant="secondary" onClick={checkMovie} disabled={saving}>{t('common.checkResult')}</Button> : null}
        <fieldset className="form-grid" disabled={saving || Boolean(pendingMovie)} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="form-field"><label className="form-label" htmlFor="mov-code">{t('movies.movieCode')}</label><input id="mov-code" className="form-input" disabled={Boolean(retryMovieCode)} value={values.movieCode} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9_-]*" onChange={(event) => setValues({ ...values, movieCode: event.target.value })} required /></div>
          <div className="form-field"><label className="form-label" htmlFor="mov-slug">{t('movies.slug')}</label><input id="mov-slug" className="form-input" value={values.slug} maxLength={280} pattern="[A-Za-z0-9]+(-[A-Za-z0-9]+)*" placeholder="movie-title" onChange={(event) => setValues({ ...values, slug: event.target.value })} required /></div>
          <div className="form-field form-field--full"><label className="form-label" htmlFor="mov-title">{t('movies.movieTitle')}</label><input id="mov-title" className="form-input" value={values.title} maxLength={250} onChange={(event) => setValues({ ...values, title: event.target.value })} required /></div>
          <div className="form-field"><label className="form-label" htmlFor="mov-duration">{t('movies.durationMinutes')}</label><input id="mov-duration" type="number" className="form-input" min="1" max="600" step="1" value={values.durationMinutes} onChange={(event) => setValues({ ...values, durationMinutes: event.target.value })} required /></div>
          <div className="form-field"><label className="form-label" htmlFor="mov-director">{t('movies.director')}</label><input id="mov-director" className="form-input" value={values.directorDisplay} maxLength={250} onChange={(event) => setValues({ ...values, directorDisplay: event.target.value })} /></div>
          <div className="form-field"><label className="form-label" htmlFor="mov-language">{t('movies.originalLanguage')}</label><input id="mov-language" className="form-input" value={values.originalLanguageCode} maxLength={10} pattern="[A-Za-z0-9-]+" placeholder="vi" onChange={(event) => setValues({ ...values, originalLanguageCode: event.target.value })} /></div>
          <div className="form-field"><label className="form-label" htmlFor="mov-status">{t('movies.screeningStatus')}</label><select id="mov-status" className="form-select" value={values.status} onChange={(event) => setValues({ ...values, status: event.target.value })}>{STATUSES.map((status) => <option key={status} value={status}>{tStatus(status)}</option>)}</select></div>
          <div className="form-field"><label className="form-label" htmlFor="mov-release">{t('movies.releaseDate')}</label><input id="mov-release" type="date" className="form-input" value={values.releaseDate} onChange={(event) => setValues({ ...values, releaseDate: event.target.value })} /></div>
          <div className="form-field"><label className="form-label" htmlFor="mov-end">{t('movies.endDate')}</label><input id="mov-end" type="date" className="form-input" min={values.releaseDate || undefined} value={values.endDate} onChange={(event) => setValues({ ...values, endDate: event.target.value })} /></div>
          <div className="form-field form-field--full"><label className="form-label" htmlFor="mov-synopsis">{t('movies.synopsis')}</label><textarea id="mov-synopsis" className="form-textarea" value={values.synopsis} maxLength={8000} onChange={(event) => setValues({ ...values, synopsis: event.target.value })} /></div>
          <div className="form-field"><label className="form-label"><input type="checkbox" checked={values.isFeatured} onChange={(event) => setValues({ ...values, isFeatured: event.target.checked })} /> {t('movies.featuredMovie')}</label></div>
        </fieldset>
      </form>
    </Modal>
    <Modal isOpen={Boolean(detailMovie)} onClose={() => setDetailMovie(null)} title={detailMovie?.title || t('movies.detailsTitle')} footer={<Button onClick={() => setDetailMovie(null)}>{t('common.close')}</Button>}>
      {detailMovie ? <div className="form-section"><p className="movie-detail-synopsis">{detailMovie.synopsis || t('movies.noSynopsis')}</p><div className="detail-kv-grid" style={{ marginTop: 16 }}>{[
        ['code', t('movies.detailMovieCode'), detailMovie.movieCode],
        ['slug', t('movies.colSlug'), detailMovie.slug],
        ['director', t('movies.director'), detailMovie.directorDisplay || '—'],
        ['duration', t('movies.detailDuration'), formatDuration(detailMovie.durationMinutes, locale)],
        ['release', t('movies.detailReleaseDate'), formatDate(detailMovie.releaseDate, locale)],
        ['status', t('common.status'), tStatus(detailMovie.status)],
      ].map(([key, label, value]) => <div className="detail-kv" key={key}><span className="detail-kv-label">{label}</span><span className="detail-kv-value">{value}</span></div>)}</div></div> : null}
    </Modal>
    <Modal isOpen={Boolean(archiveMovie)} onClose={() => { if (!saving) setArchiveMovie(null); }} title={t('movies.archiveMovie')} size="sm" footer={<><Button variant="secondary" onClick={() => setArchiveMovie(null)} disabled={saving}>{t('common.cancel')}</Button>{pendingArchive ? <Button variant="secondary" onClick={checkArchive} disabled={saving}>{t('common.checkResult')}</Button> : <Button variant="danger" onClick={archive} disabled={saving}>{saving ? t('common.saving') : t('movies.archiveMovie')}</Button>}</>}><p>{t('movies.archiveConfirm', { title: archiveMovie?.title || '' })}</p>{error ? <p className="form-error" role="alert">{error}</p> : null}</Modal>
    {versionMovie ? <MovieVersions key={versionMovie.id} movie={versionMovie} onClose={() => setVersionMovie(null)} /> : null}
  </div>;
}
