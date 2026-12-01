import { useCallback, useRef, useState } from 'react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { EMPTY_VERSION } from './movieHelpers.js';

export function MovieVersionsPanel({
  movieId,
  versions,
  loadingVersions,
  listError,
  onRetry,
  onVersionsChange,
}) {
  const { catalogOptions, loading, loadErrors, refreshOptions, hasPermission, pushToast, expireSession } = useAdminStore();
  const { t } = useLocale();
  const [values, setValues] = useState(EMPTY_VERSION);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingVersion, setPendingVersion] = useState(null);
  const [retryVersionCode, setRetryVersionCode] = useState('');

  async function checkVersion() {
    if (saving || !pendingVersion) return;
    setSaving(true);
    try {
      const data = await adminApi.movies.versions(movieId);
      onVersionsChange(data.versions);
      const found = data.versions.some(
        (version) => version.versionCode === pendingVersion.versionCode.trim().toUpperCase()
      );
      setPendingVersion(null);
      if (found) {
        setValues(EMPTY_VERSION);
        setRetryVersionCode('');
      } else {
        setRetryVersionCode(pendingVersion.versionCode);
      }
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
      const result = await adminApi.movies.createVersion(movieId, {
        ...values,
        versionCode: values.versionCode.trim(),
        versionName: values.versionName.trim(),
        audioLanguageId: Number(values.audioLanguageId),
        subtitleLanguageId: values.subtitleLanguageId ? Number(values.subtitleLanguageId) : null,
        formatId: Number(values.formatId),
      });
      onVersionsChange((previous) => [...previous, result.version]);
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
    { key: 'isActive', label: t('common.status'), render: (version) => <StatusBadge status={version.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
  ];

  return (
    <div>
      <DataTable
        columns={columns}
        data={versions}
        isLoading={loadingVersions}
        errorMessage={listError}
        onRetry={onRetry}
        emptyTitle={t('movies.emptyVersionsTitle')}
        emptyDescription={t('movies.emptyVersionsDesc')}
      />
      {hasPermission('movie.create') ? (
        <form id={`version-form-${movieId}`} onSubmit={submit} className="form-section" style={{ marginTop: 20 }}>
          <h3 className="form-section-title">{t('movies.addVersionTitle')}</h3>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          {pendingVersion ? (
            <Button type="button" variant="secondary" onClick={checkVersion} disabled={saving}>
              {t('common.checkResult')}
            </Button>
          ) : null}
          {loadErrors.options ? (
            <p className="form-error" role="alert">
              {loadErrors.options}{' '}
              <Button type="button" variant="ghost" onClick={refreshOptions}>
                {t('movies.retryOptions')}
              </Button>
            </p>
          ) : null}
          <fieldset
            className="form-grid"
            disabled={saving || Boolean(pendingVersion)}
            style={{ border: 0, padding: 0, margin: 0 }}
          >
            <div className="form-field">
              <label className="form-label" htmlFor={`version-code-${movieId}`}>{t('movies.versionCode')}</label>
              <input
                id={`version-code-${movieId}`}
                className="form-input"
                disabled={Boolean(retryVersionCode)}
                value={values.versionCode}
                maxLength={50}
                pattern="[A-Za-z0-9][A-Za-z0-9_-]*"
                onChange={(event) => setValues({ ...values, versionCode: event.target.value })}
                required
              />
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor={`version-name-${movieId}`}>{t('movies.versionName')}</label>
              <input
                id={`version-name-${movieId}`}
                className="form-input"
                value={values.versionName}
                maxLength={150}
                onChange={(event) => setValues({ ...values, versionName: event.target.value })}
                required
              />
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor={`version-audio-${movieId}`}>{t('movies.audioLanguage')}</label>
              <select
                id={`version-audio-${movieId}`}
                className="form-select"
                value={values.audioLanguageId}
                onChange={(event) => setValues({ ...values, audioLanguageId: event.target.value })}
                required
              >
                <option value="">{t('movies.selectLanguage')}</option>
                {catalogOptions.languages.map((language) => (
                  <option key={language.id} value={language.id}>{language.name}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor={`version-subtitle-${movieId}`}>{t('movies.subtitleLanguage')}</label>
              <select
                id={`version-subtitle-${movieId}`}
                className="form-select"
                value={values.subtitleLanguageId}
                onChange={(event) => setValues({ ...values, subtitleLanguageId: event.target.value })}
              >
                <option value="">{t('common.none')}</option>
                {catalogOptions.languages.map((language) => (
                  <option key={language.id} value={language.id}>{language.name}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor={`version-format-${movieId}`}>{t('movies.screeningFormat')}</label>
              <select
                id={`version-format-${movieId}`}
                className="form-select"
                value={values.formatId}
                onChange={(event) => setValues({ ...values, formatId: event.target.value })}
                required
              >
                <option value="">{t('movies.selectFormat')}</option>
                {catalogOptions.formats.map((format) => (
                  <option key={format.id} value={format.id}>{format.name}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label className="form-label">
                <input
                  type="checkbox"
                  checked={values.isOriginalAudio}
                  onChange={(event) => setValues({ ...values, isOriginalAudio: event.target.checked })}
                />
                <span>{t('movies.originalAudio')}</span>
              </label>
              <label className="form-label">
                <input
                  type="checkbox"
                  checked={values.isActive}
                  onChange={(event) => setValues({ ...values, isActive: event.target.checked })}
                />
                <span>{t('movies.activeVersion')}</span>
              </label>
            </div>
          </fieldset>
          <Button
            type="submit"
            variant="primary"
            disabled={saving || Boolean(pendingVersion) || loadingVersions || loading.options || Boolean(loadErrors.options)}
          >
            {saving ? t('common.saving') : t('movies.addVersionBtn')}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

export function MovieVersionsModal({ movie, onClose }) {
  const { expireSession } = useAdminStore();
  const { t } = useLocale();
  const [versions, setVersions] = useState([]);
  const [listError, setListError] = useState('');
  const [loadingVersions, setLoadingVersions] = useState(true);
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
      if (versionRequest.current === controller && !controller.signal.aborted) {
        setLoadingVersions(false);
      }
    }
  }, [movie.id, expireSession]);

  const bindVersions = useCallback((node) => {
    if (!node) return undefined;
    loadVersions();
    return () => versionRequest.current?.abort();
  }, [loadVersions]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('movies.versionsModalTitle', { title: movie.title })}
      size="lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div ref={bindVersions}>
        <MovieVersionsPanel
          movieId={movie.id}
          versions={versions}
          loadingVersions={loadingVersions}
          listError={listError}
          onRetry={loadVersions}
          onVersionsChange={setVersions}
        />
      </div>
    </Modal>
  );
}
