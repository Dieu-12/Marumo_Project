import { useState } from 'react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { EMPTY_TRAILER, MOVIE_STATUSES, buildMoviePayload, toMovieFormValues } from './movieHelpers.js';

export function MovieFormModal({ isOpen, editingMovie, onClose, onSaved }) {
  const { saveMovie, refreshMovies, expireSession, pushToast } = useAdminStore();
  const { t, tStatus } = useLocale();
  const [values, setValues] = useState(() => toMovieFormValues(editingMovie));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingPoster, setUploadingPoster] = useState(false);
  const [pendingMovie, setPendingMovie] = useState(null);
  const [retryMovieCode, setRetryMovieCode] = useState('');

  const updateTrailer = (index, patch) => {
    setValues((previous) => ({
      ...previous,
      trailers: previous.trailers.map((trailer, position) => position === index ? { ...trailer, ...patch } : trailer),
    }));
  };

  const addTrailer = () => {
    setValues((previous) => ({ ...previous, trailers: [...previous.trailers, { ...EMPTY_TRAILER }] }));
  };

  const removeTrailer = (index) => {
    setValues((previous) => ({
      ...previous,
      trailers: previous.trailers.filter((_, position) => position !== index),
    }));
  };

  async function handlePosterUpload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploadingPoster) return;
    setUploadingPoster(true);
    setError('');
    try {
      const url = await adminApi.movies.uploadPoster(file);
      setValues((previous) => ({ ...previous, posterUrl: url }));
    } catch (failure) {
      setError(apiErrorMessage(failure));
      expireSession(failure);
    } finally {
      setUploadingPoster(false);
    }
  }

  async function checkMovie() {
    if (saving || !pendingMovie) return;
    setSaving(true);
    try {
      const record = pendingMovie.id
        ? (await adminApi.movies.get(pendingMovie.id)).movie
        : (await adminApi.movies.listAll()).find(
            (movie) => movie.movieCode === pendingMovie.values.movieCode.trim().toUpperCase()
          );
      if (record && !pendingMovie.id) {
        onSaved?.(record);
        onClose();
        pushToast(t('movies.toastFound'));
      } else if (!record) {
        setRetryMovieCode(pendingMovie.values.movieCode);
      } else if (record && pendingMovie.id) {
        onSaved?.(record);
      }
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
      const saved = await saveMovie(buildMoviePayload(values), editingMovie?.id);
      onSaved?.(saved);
      onClose();
    } catch (failure) {
      setError(apiErrorMessage(failure));
      if (failure.outcomeUnknown) setPendingMovie({ id: editingMovie?.id, values });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={editingMovie ? t('movies.editModalTitle', { title: editingMovie.title }) : t('movies.addModalTitle')}
      subtitle={t('movies.formSubtitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="movie-form" variant="primary" disabled={saving || Boolean(pendingMovie)}>
            {saving ? t('common.saving') : editingMovie ? t('common.saveChanges') : t('movies.addMovie')}
          </Button>
        </>
      }
    >
      <form id="movie-form" onSubmit={submit}>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {pendingMovie ? (
          <Button type="button" variant="secondary" onClick={checkMovie} disabled={saving}>
            {t('common.checkResult')}
          </Button>
        ) : null}
        <fieldset className="form-grid" disabled={saving || Boolean(pendingMovie)} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-code">{t('movies.movieCode')}</label>
            <input
              id="mov-code"
              className="form-input"
              disabled={Boolean(retryMovieCode)}
              value={values.movieCode}
              maxLength={30}
              pattern="[A-Za-z0-9][A-Za-z0-9_-]*"
              onChange={(event) => setValues({ ...values, movieCode: event.target.value })}
              required
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-slug">{t('movies.slug')}</label>
            <input
              id="mov-slug"
              className="form-input"
              value={values.slug}
              maxLength={280}
              pattern="[A-Za-z0-9]+(-[A-Za-z0-9]+)*"
              placeholder="movie-title"
              onChange={(event) => setValues({ ...values, slug: event.target.value })}
              required
            />
          </div>
          <div className="form-field form-field--full">
            <label className="form-label" htmlFor="mov-title">{t('movies.movieTitle')}</label>
            <input
              id="mov-title"
              className="form-input"
              value={values.title}
              maxLength={250}
              onChange={(event) => setValues({ ...values, title: event.target.value })}
              required
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-duration">{t('movies.durationMinutes')}</label>
            <input
              id="mov-duration"
              type="number"
              className="form-input"
              min="1"
              max="600"
              step="1"
              value={values.durationMinutes}
              onChange={(event) => setValues({ ...values, durationMinutes: event.target.value })}
              required
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-director">{t('movies.director')}</label>
            <input
              id="mov-director"
              className="form-input"
              value={values.directorDisplay}
              maxLength={250}
              onChange={(event) => setValues({ ...values, directorDisplay: event.target.value })}
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-language">{t('movies.originalLanguage')}</label>
            <input
              id="mov-language"
              className="form-input"
              value={values.originalLanguageCode}
              maxLength={10}
              pattern="[A-Za-z0-9-]+"
              placeholder="vi"
              onChange={(event) => setValues({ ...values, originalLanguageCode: event.target.value })}
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-status">{t('movies.screeningStatus')}</label>
            <select
              id="mov-status"
              className="form-select"
              value={values.status}
              onChange={(event) => setValues({ ...values, status: event.target.value })}
            >
              {MOVIE_STATUSES.map((status) => (
                <option key={status} value={status}>{tStatus(status)}</option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-release">{t('movies.releaseDate')}</label>
            <input
              id="mov-release"
              type="date"
              className="form-input"
              value={values.releaseDate}
              onChange={(event) => setValues({ ...values, releaseDate: event.target.value })}
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="mov-end">{t('movies.endDate')}</label>
            <input
              id="mov-end"
              type="date"
              className="form-input"
              min={values.releaseDate || undefined}
              value={values.endDate}
              onChange={(event) => setValues({ ...values, endDate: event.target.value })}
            />
          </div>
          <div className="form-field form-field--full">
            <label className="form-label" htmlFor="mov-synopsis">{t('movies.synopsis')}</label>
            <textarea
              id="mov-synopsis"
              className="form-textarea"
              value={values.synopsis}
              maxLength={8000}
              onChange={(event) => setValues({ ...values, synopsis: event.target.value })}
            />
          </div>
          <div className="form-field form-field--full">
            <label className="form-label" htmlFor="mov-poster">{t('movies.posterUrl')}</label>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                id="mov-poster"
                className="form-input"
                value={values.posterUrl}
                maxLength={1000}
                placeholder="https://..."
                style={{ flex: 1 }}
                onChange={(event) => setValues({ ...values, posterUrl: event.target.value })}
              />
              <label className="btn btn-secondary" style={{ cursor: uploadingPoster ? 'wait' : 'pointer', whiteSpace: 'nowrap' }}>
                <span>{uploadingPoster ? t('movies.uploadingPoster') : t('movies.uploadPoster')}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: 'none' }}
                  disabled={uploadingPoster}
                  onChange={handlePosterUpload}
                />
              </label>
            </div>
          </div>
          <div className="form-field form-field--full">
            <span className="form-label">{t('movies.trailers')}</span>
            {values.trailers.map((trailer, index) => (
              <div key={index} style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                <input
                  className="form-input"
                  placeholder={t('movies.trailerTitle')}
                  maxLength={200}
                  value={trailer.title}
                  style={{ flex: '0 0 32%' }}
                  onChange={(event) => updateTrailer(index, { title: event.target.value })}
                />
                <input
                  className="form-input"
                  placeholder="https://youtu.be/..."
                  maxLength={1000}
                  value={trailer.url}
                  style={{ flex: 1 }}
                  onChange={(event) => updateTrailer(index, { url: event.target.value })}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => removeTrailer(index)}
                  disabled={values.trailers.length === 1}
                >
                  {t('movies.removeTrailer')}
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={addTrailer}
              disabled={values.trailers.length >= 10}
            >
              {t('movies.addTrailer')}
            </Button>
          </div>
          <div className="form-field">
            <label className="form-label">
              <input
                type="checkbox"
                checked={values.isFeatured}
                onChange={(event) => setValues({ ...values, isFeatured: event.target.checked })}
              />
              <span>{t('movies.featuredMovie')}</span>
            </label>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
