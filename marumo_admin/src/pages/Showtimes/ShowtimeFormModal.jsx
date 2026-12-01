import { useCallback, useRef, useState } from 'react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import './ShowtimesPage.css';

const EDITABLE_STATUSES = ['DRAFT', 'SCHEDULED', 'OPEN_FOR_BOOKING', 'DELAYED', 'CANCELLED', 'COMPLETED'];
const CREATE_STATUSES = ['DRAFT', 'SCHEDULED', 'OPEN_FOR_BOOKING', 'DELAYED'];

export function vietnamDateTime(value) {
  if (!value) return '';
  const stamp = /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`;
  const date = new Date(stamp);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function durationFromShowtime(showtime, movie) {
  if (movie?.durationMinutes) return movie.durationMinutes;
  if (!showtime) return 0;
  const startMs = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(showtime.startAt) ? showtime.startAt : `${showtime.startAt}Z`);
  const endMs = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(showtime.endAt) ? showtime.endAt : `${showtime.endAt}Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
  return Math.round((endMs - startMs) / 60000);
}

function ShowtimeFormBody({
  initialShowtime,
  fixedBranch,
  branchAuditoriums,
  onSaved,
  onClose,
}) {
  const {
    movies,
    catalogOptions,
    loading,
    loadErrors,
    refreshOptions,
    saveShowtime,
    refreshShowtimes,
    pushToast,
    expireSession,
  } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const isEdit = Boolean(initialShowtime);
  const initialStartLocal = initialShowtime
    ? vietnamDateTime(initialShowtime.startAt)
    : `${vietnamDateTime(new Date().toISOString()).slice(0, 10)}T18:00`;

  const [values, setValues] = useState({
    showtimeCode: initialShowtime?.showtimeCode || '',
    movieId: initialShowtime?.movieId || '',
    movieVersionId: initialShowtime?.movieVersionId || '',
    branchId: initialShowtime?.branchId || fixedBranch?.id || '',
    auditoriumId: initialShowtime?.auditoriumId || '',
    startLocal: initialStartLocal,
    baseTicketPrice: initialShowtime ? String(initialShowtime.baseTicketPrice) : '100000',
    preparationMinutes: initialShowtime ? String(initialShowtime.preparationMinutes) : '15',
    cleanupMinutes: initialShowtime ? String(initialShowtime.cleanupMinutes) : '15',
    status: initialShowtime ? (initialShowtime.statusCode || initialShowtime.status) : 'SCHEDULED',
  });
  const [versions, setVersions] = useState([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [versionError, setVersionError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingCode, setPendingCode] = useState(null);
  const [retryCode, setRetryCode] = useState('');

  const versionRequest = useRef(0);
  const versionController = useRef(null);
  const bindShowtime = useCallback((node) => {
    if (!node) return undefined;
    return () => {
      versionRequest.current += 1;
      versionController.current?.abort();
    };
  }, []);

  const movie = movies.find((item) => item.id === values.movieId);
  const version = versions.find((item) => item.id === values.movieVersionId);
  const effectiveDuration = durationFromShowtime(initialShowtime, movie);

  const sourceAuditoriums = fixedBranch && Array.isArray(branchAuditoriums) && values.branchId === fixedBranch.id
    ? branchAuditoriums.filter((room) => room.isActive)
    : catalogOptions.auditoriums.filter((item) => item.branchId === values.branchId);
  const auditoriums = isEdit
    ? []
    : sourceAuditoriums.filter((item) => !version || item.formatIds.includes(version.formatId));
  const auditorium = auditoriums.find((item) => item.id === values.auditoriumId);

  const startStamp = values.startLocal ? `${values.startLocal}:00+07:00` : '';
  const endDate = effectiveDuration > 0 && startStamp
    ? new Date(Date.parse(startStamp) + effectiveDuration * 60000)
    : null;
  const endLocal = endDate && Number.isFinite(endDate.getTime()) ? vietnamDateTime(endDate.toISOString()) : '';

  const chooseMovie = async (movieId) => {
    if (isEdit) return;
    setValues((previous) => ({ ...previous, movieId, movieVersionId: '', auditoriumId: '' }));
    setVersions([]);
    setVersionError('');
    const requestId = ++versionRequest.current;
    versionController.current?.abort();
    if (!movieId) {
      setLoadingVersions(false);
      return;
    }
    const controller = new AbortController();
    versionController.current = controller;
    setLoadingVersions(true);
    try {
      const data = await adminApi.movies.versions(movieId, { signal: controller.signal });
      if (versionRequest.current === requestId) {
        setVersions(data.versions.filter((item) => item.isActive));
      }
    } catch (failure) {
      if (versionRequest.current === requestId) {
        setVersionError(apiErrorMessage(failure, locale));
        expireSession(failure);
      }
    } finally {
      if (versionRequest.current === requestId) setLoadingVersions(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving || pendingCode || !endLocal) return;
    setSaving(true);
    setError('');
    try {
      if (isEdit) {
        const patch = {};
        if (values.startLocal !== initialStartLocal) {
          patch.startAt = startStamp;
          patch.endAt = `${endLocal}:00+07:00`;
        }
        if (Number(values.baseTicketPrice) !== Number(initialShowtime.baseTicketPrice)) {
          patch.baseTicketPrice = Number(values.baseTicketPrice);
        }
        if (Number(values.preparationMinutes) !== Number(initialShowtime.preparationMinutes)) {
          patch.preparationMinutes = Number(values.preparationMinutes);
        }
        if (Number(values.cleanupMinutes) !== Number(initialShowtime.cleanupMinutes)) {
          patch.cleanupMinutes = Number(values.cleanupMinutes);
        }
        const initialStatus = initialShowtime.statusCode || initialShowtime.status;
        if (values.status !== initialStatus) {
          patch.status = values.status;
        }
        if (!Object.keys(patch).length) {
          setError(t('showtimes.noChangesError'));
          setSaving(false);
          return;
        }
        const result = await adminApi.showtimes.update(initialShowtime.id, patch);
        await refreshShowtimes();
        pushToast(t('showtimes.toastUpdated', { code: result.showtime.showtimeCode }));
        await onSaved?.(result.showtime, 'edit');
        onClose();
        return;
      }

      const created = await saveShowtime({
        showtimeCode: values.showtimeCode.trim(),
        branchId: values.branchId,
        auditoriumId: values.auditoriumId,
        movieVersionId: values.movieVersionId,
        startAt: startStamp,
        endAt: `${endLocal}:00+07:00`,
        baseTicketPrice: Number(values.baseTicketPrice),
        preparationMinutes: Number(values.preparationMinutes),
        cleanupMinutes: Number(values.cleanupMinutes),
        status: values.status,
      });
      await onSaved?.(created, 'create');
      onClose();
    } catch (failure) {
      setError(apiErrorMessage(failure, locale));
      expireSession(failure);
      if (!isEdit && failure.outcomeUnknown) setPendingCode(values.showtimeCode.trim().toUpperCase());
    } finally {
      setSaving(false);
    }
  };

  const checkShowtime = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const rows = await adminApi.showtimes.listAll();
      const matched = rows.find((showtime) => showtime.showtimeCode === pendingCode);
      if (matched) {
        await refreshShowtimes();
        await onSaved?.(matched, 'create');
        pushToast(t('showtimes.toastFound'));
        onClose();
      } else {
        setRetryCode(pendingCode);
        setPendingCode(null);
        setError(t('showtimes.checkMissing'));
      }
    } catch (failure) {
      setError(apiErrorMessage(failure, locale));
      expireSession(failure);
    } finally {
      setSaving(false);
    }
  };

  const statusCodes = isEdit ? EDITABLE_STATUSES : CREATE_STATUSES;
  const availableStatuses = catalogOptions.showtimeStatuses.length
    ? catalogOptions.showtimeStatuses.filter((status) => statusCodes.includes(status.code))
    : statusCodes.map((code) => ({ id: code, code }));

  const optionsBlocked = !isEdit && (loading.options || Boolean(loadErrors.options) || Boolean(loadErrors.movies));

  return (
    <Modal
      isOpen
      onClose={() => { if (!saving) onClose(); }}
      title={isEdit ? t('showtimes.editModalTitle', { code: initialShowtime.showtimeCode }) : t('showtimes.modalTitle')}
      subtitle={isEdit ? t('showtimes.editModalSubtitle') : t('showtimes.modalSubtitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>{t('common.cancel')}</Button>
          <Button
            type="submit"
            form="showtime-form"
            variant="primary"
            disabled={saving || Boolean(pendingCode) || loadingVersions || optionsBlocked}
          >
            {saving ? t('common.saving') : isEdit ? t('common.saveChanges') : t('showtimes.saveBtn')}
          </Button>
        </>
      }
    >
      <form id="showtime-form" onSubmit={handleSubmit} ref={bindShowtime}>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {pendingCode ? (
          <Button type="button" variant="secondary" onClick={checkShowtime} disabled={saving}>
            {t('common.checkResult')}
          </Button>
        ) : null}
        {!isEdit && loadErrors.options ? (
          <p className="form-error" role="alert">
            {loadErrors.options}{' '}
            <Button type="button" variant="ghost" onClick={refreshOptions}>{t('movies.retryOptions')}</Button>
          </p>
        ) : null}
        {!isEdit && loadErrors.movies ? <p className="form-error" role="alert">{loadErrors.movies}</p> : null}

        <fieldset className="form-grid" disabled={saving || Boolean(pendingCode)} style={{ border: 0, padding: 0, margin: 0 }}>
          {isEdit ? (
            <>
              <div className="form-field form-field--full">
                <span className="form-label">{t('showtimes.codeLabel')}</span>
                <div className="showtime-end-preview">{initialShowtime.showtimeCode}</div>
              </div>
              <div className="form-field form-field--full">
                <span className="form-label">{t('showtimes.colMovieVersion')}</span>
                <div className="showtime-end-preview">
                  {initialShowtime.movieTitle} — {initialShowtime.versionName} · {initialShowtime.formatName}
                </div>
              </div>
              <div className="form-field">
                <span className="form-label">{t('showtimes.branchLabel')}</span>
                <div className="showtime-end-preview">{initialShowtime.branchName}</div>
              </div>
              <div className="form-field">
                <span className="form-label">{t('showtimes.roomLabel')}</span>
                <div className="showtime-end-preview">{initialShowtime.auditoriumName}</div>
              </div>
            </>
          ) : (
            <>
              <div className="form-field form-field--full">
                <label className="form-label" htmlFor="shw-code">{t('showtimes.codeLabel')}</label>
                <input
                  id="shw-code"
                  className="form-input"
                  disabled={Boolean(retryCode)}
                  value={values.showtimeCode}
                  maxLength={40}
                  pattern="[A-Za-z0-9][A-Za-z0-9_-]*"
                  onChange={(event) => setValues({ ...values, showtimeCode: event.target.value })}
                  required
                />
              </div>
              <div className="form-field form-field--full">
                <label className="form-label" htmlFor="shw-movie">{t('showtimes.movieLabel')}</label>
                <select
                  id="shw-movie"
                  className="form-select"
                  value={values.movieId}
                  onChange={(event) => chooseMovie(event.target.value)}
                  required
                >
                  <option value="">{t('showtimes.selectMovie')}</option>
                  {movies.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} ({item.durationMinutes} {t('showtimes.minutesShort')})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field form-field--full">
                <label className="form-label" htmlFor="shw-version">{t('showtimes.versionLabel')}</label>
                <select
                  id="shw-version"
                  className="form-select"
                  value={values.movieVersionId}
                  onChange={(event) => setValues({ ...values, movieVersionId: event.target.value, auditoriumId: '' })}
                  disabled={!values.movieId || loadingVersions}
                  required
                >
                  <option value="">{loadingVersions ? t('showtimes.loadingVersions') : t('showtimes.selectVersion')}</option>
                  {versions.map((item) => (
                    <option key={item.id} value={item.id}>{item.versionName} ({item.versionCode})</option>
                  ))}
                </select>
                {versionError ? (
                  <p className="form-error" role="alert">
                    {versionError}{' '}
                    <Button type="button" variant="ghost" onClick={() => chooseMovie(values.movieId)}>
                      {t('showtimes.retryVersions')}
                    </Button>
                  </p>
                ) : null}
                {values.movieId && !loadingVersions && !versionError && !versions.length ? (
                  <span className="form-error">{t('showtimes.noActiveVersion')}</span>
                ) : null}
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="shw-branch">{t('showtimes.branchLabel')}</label>
                {fixedBranch ? (
                  <>
                    <select id="shw-branch" className="form-select" value={fixedBranch.id} disabled required>
                      <option value={fixedBranch.id}>{fixedBranch.name}</option>
                    </select>
                    <span className="form-hint">{t('showtimes.fixedBranchNote')}</span>
                  </>
                ) : (
                  <select
                    id="shw-branch"
                    className="form-select"
                    value={values.branchId}
                    onChange={(event) => setValues({ ...values, branchId: event.target.value, auditoriumId: '' })}
                    required
                  >
                    <option value="">{t('showtimes.selectBranch')}</option>
                    {catalogOptions.branches.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                )}
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="shw-room">{t('showtimes.roomLabel')}</label>
                <select
                  id="shw-room"
                  className="form-select"
                  value={values.auditoriumId}
                  onChange={(event) => setValues({ ...values, auditoriumId: event.target.value })}
                  disabled={!values.branchId || !version}
                  required
                >
                  <option value="">{t('showtimes.selectCompatibleRoom')}</option>
                  {auditoriums.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t('showtimes.seatsOption', { name: item.name, capacity: item.capacity })}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="form-field">
            <label className="form-label" htmlFor="shw-start">{t('showtimes.startTimeLabel')}</label>
            <input
              id="shw-start"
              type="datetime-local"
              className="form-input"
              value={values.startLocal}
              onChange={(event) => setValues({ ...values, startLocal: event.target.value })}
              required
            />
          </div>
          <div className="form-field">
            <span className="form-label">{t('showtimes.endTimeLabel')}</span>
            <div className="showtime-end-preview">{endLocal.replace('T', ' ') || '—'}</div>
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="shw-price">{t('showtimes.basePriceLabel')}</label>
            <input
              id="shw-price"
              type="number"
              className="form-input"
              min="0"
              max="9999999999.99"
              step="0.01"
              value={values.baseTicketPrice}
              onChange={(event) => setValues({ ...values, baseTicketPrice: event.target.value })}
              required
            />
          </div>
          <div className="form-field">
            <span className="form-label">{t('showtimes.capacityLabel')}</span>
            <div className="showtime-end-preview">
              {isEdit ? initialShowtime.seatCount : auditorium ? auditorium.capacity : '—'}
            </div>
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="shw-preparation">{t('showtimes.preparationLabel')}</label>
            <input
              id="shw-preparation"
              type="number"
              className="form-input"
              min="0"
              max="180"
              step="1"
              value={values.preparationMinutes}
              onChange={(event) => setValues({ ...values, preparationMinutes: event.target.value })}
              required
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="shw-cleanup">{t('showtimes.cleanupLabel')}</label>
            <input
              id="shw-cleanup"
              type="number"
              className="form-input"
              min="0"
              max="180"
              step="1"
              value={values.cleanupMinutes}
              onChange={(event) => setValues({ ...values, cleanupMinutes: event.target.value })}
              required
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="shw-status">{t('showtimes.statusLabel')}</label>
            <select
              id="shw-status"
              className="form-select"
              value={values.status}
              onChange={(event) => setValues({ ...values, status: event.target.value })}
            >
              {availableStatuses.map((status) => (
                <option key={status.id} value={status.code}>{tStatus(status.code)}</option>
              ))}
            </select>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

export function ShowtimeFormModal({
  isOpen,
  onClose,
  initialShowtime = null,
  fixedBranch = null,
  branchAuditoriums = null,
  onSaved,
}) {
  if (!isOpen) return null;
  return (
    <ShowtimeFormBody
      key={initialShowtime ? `edit:${initialShowtime.id}` : `create:${fixedBranch?.id || 'global'}`}
      initialShowtime={initialShowtime}
      fixedBranch={fixedBranch}
      branchAuditoriums={branchAuditoriums}
      onSaved={onSaved}
      onClose={onClose}
    />
  );
}
