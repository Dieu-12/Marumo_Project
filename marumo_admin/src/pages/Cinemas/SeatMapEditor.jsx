import { useMemo, useState } from 'react';
import { Grid3X3, Lock, Plus, Rows3, Trash2 } from 'lucide-react';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import './SeatMapEditor.css';

const SEAT_STATUS_OPTIONS = ['ACTIVE', 'DISABLED', 'REMOVED'];

function localizeSeatType(typeCode, fallbackName, t) {
  const key = `seats.type.${typeCode}`;
  const translated = t(key);
  return translated === key ? fallbackName : translated;
}

function nextRowLetter(seats) {
  const letters = seats
    .map((seat) => seat.rowLabel)
    .filter((label) => /^[A-Z]$/.test(label))
    .map((label) => label.charCodeAt(0));
  if (!letters.length) return 'A';
  const next = Math.min(Math.max(...letters) + 1, 90);
  return String.fromCharCode(next);
}

function seatUnitSpan(seatOrType) {
  const units = Number(seatOrType?.unitCount);
  if (Number.isInteger(units) && units > 0) return units;
  return (seatOrType?.seatTypeCode || seatOrType?.code) === 'COUPLE' ? 2 : 1;
}

function analyzeSeatGrid(seats) {
  if (!seats.length) {
    return {
      rows: [],
      baseCol: 0,
      gridCols: 0,
      syncedColumnUnits: null,
      rowStatsByLabel: new Map(),
    };
  }
  const rowMap = new Map();
  let baseCol = Number.MAX_SAFE_INTEGER;

  for (const seat of seats) {
    const colPos = seat.columnPosition ?? Math.max(0, seat.seatNumber - 1);
    baseCol = Math.min(baseCol, colPos);
    const key = `${seat.rowPosition ?? seat.rowLabel}:${seat.rowLabel}`;
    if (!rowMap.has(key)) {
      rowMap.set(key, {
        key,
        rowLabel: seat.rowLabel,
        rowPosition: seat.rowPosition ?? 2147483647,
        seats: [],
      });
    }
    rowMap.get(key).seats.push({ ...seat, resolvedColumn: colPos });
  }
  if (!Number.isFinite(baseCol)) baseCol = 0;

  let maxColEnd = baseCol;
  const widthCounts = new Map();
  const rowStatsByLabel = new Map();

  const rows = [...rowMap.values()]
    .sort((left, right) => left.rowPosition - right.rowPosition || left.rowLabel.localeCompare(right.rowLabel))
    .map((row) => {
      const sorted = [...row.seats].sort((left, right) => left.resolvedColumn - right.resolvedColumn || left.seatNumber - right.seatNumber || Number(left.id) - Number(right.id));
      const occupiedTracks = new Set();
      let rowMaxEnd = baseCol;
      let maxSeatNumber = 0;
      const placements = [];

      for (const seat of sorted) {
        const span = seatUnitSpan(seat);
        let startCol = Math.max(baseCol, seat.resolvedColumn);
        while (Array.from({ length: span }, (_, idx) => occupiedTracks.has(startCol + idx)).some(Boolean)) {
          startCol += 1;
        }
        for (let offset = 0; offset < span; offset += 1) {
          occupiedTracks.add(startCol + offset);
        }
        rowMaxEnd = Math.max(rowMaxEnd, startCol + span);
        maxSeatNumber = Math.max(maxSeatNumber, seat.seatNumber);
        placements.push({ seat, startCol, span });
      }

      maxColEnd = Math.max(maxColEnd, rowMaxEnd);
      if (sorted.length >= 2) {
        const width = rowMaxEnd - baseCol;
        widthCounts.set(width, (widthCounts.get(width) ?? 0) + 1);
      }

      const prevStat = rowStatsByLabel.get(row.rowLabel);
      rowStatsByLabel.set(row.rowLabel, {
        rowMaxEnd: prevStat ? Math.max(prevStat.rowMaxEnd, rowMaxEnd) : rowMaxEnd,
        maxSeatNumber: prevStat ? Math.max(prevStat.maxSeatNumber, maxSeatNumber) : maxSeatNumber,
      });

      return { ...row, seats: sorted, placements, rowMaxEnd };
    });

  let syncedColumnUnits = null;
  let bestFreq = 0;
  for (const [width, freq] of widthCounts.entries()) {
    if (freq > bestFreq || (freq === bestFreq && width > (syncedColumnUnits ?? 0))) {
      bestFreq = freq;
      syncedColumnUnits = width;
    }
  }

  return {
    rows,
    baseCol,
    gridCols: Math.max(1, maxColEnd - baseCol),
    syncedColumnUnits,
    rowStatsByLabel,
  };
}

function computeRowCapacity(layoutAnalysis, rowLabel, seatType, mode) {
  const unitSpan = seatUnitSpan(seatType);
  const normalizedRow = rowLabel.trim().toUpperCase();
  const rowStat = normalizedRow ? layoutAnalysis.rowStatsByLabel.get(normalizedRow) : null;
  const suggestedStart = rowStat ? rowStat.maxSeatNumber + 1 : 1;
  const baseLimit = mode === 'GRID' ? 40 : 50;
  const syncedCols = layoutAnalysis.syncedColumnUnits;
  if (syncedCols === null) {
    const maxSeats = Math.max(1, Math.floor(baseLimit / unitSpan));
    const defaultSeats = Math.max(1, Math.min(maxSeats, Math.floor(12 / unitSpan) || 1));
    return { syncedCols: null, unitSpan, maxSeats, defaultSeats, suggestedStart };
  }
  const usedUnits = mode === 'ROW' && rowStat ? Math.max(0, rowStat.rowMaxEnd - layoutAnalysis.baseCol) : 0;
  const availableUnits = Math.max(0, syncedCols - usedUnits);
  const maxSeats = Math.min(baseLimit, Math.floor(availableUnits / unitSpan));
  return { syncedCols, unitSpan, maxSeats, defaultSeats: maxSeats, suggestedStart };
}

function previewSelectedList(selectedSeats) {
  if (selectedSeats.length <= 8) return selectedSeats.map((seat) => seat.code).join(', ');
  const head = selectedSeats.slice(0, 7).map((seat) => seat.code).join(', ');
  return `${head} (+${selectedSeats.length - 7})`;
}

function SingleSeatInspector({
  seat,
  seatTypes,
  canManage,
  busy,
  errorMessage,
  onSave,
  onRequestDelete,
}) {
  const { t } = useLocale();
  const [form, setForm] = useState({
    seatCode: seat.code,
    rowLabel: seat.rowLabel,
    seatNumber: String(seat.seatNumber),
    rowPosition: seat.rowPosition === null ? '0' : String(seat.rowPosition),
    columnPosition: seat.columnPosition === null ? String(Math.max(0, seat.seatNumber - 1)) : String(seat.columnPosition),
    seatTypeId: String(seat.seatTypeId),
    seatStatus: seat.seatStatus,
  });
  const [validationError, setValidationError] = useState('');

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!canManage || busy) return;
    setValidationError('');
    const updates = {};
    const trimmedCode = form.seatCode.trim().toUpperCase();
    const trimmedRow = form.rowLabel.trim().toUpperCase();
    const nextNumber = Number(form.seatNumber);
    const nextRowPos = Number(form.rowPosition);
    const nextColPos = Number(form.columnPosition);
    const nextTypeId = Number(form.seatTypeId);

    if (trimmedCode !== seat.code) updates.seatCode = trimmedCode;
    if (trimmedRow !== seat.rowLabel) updates.rowLabel = trimmedRow;
    if (Number.isInteger(nextNumber) && nextNumber !== seat.seatNumber) updates.seatNumber = nextNumber;
    if (Number.isInteger(nextRowPos) && nextRowPos !== seat.rowPosition) updates.rowPosition = nextRowPos;
    if (Number.isInteger(nextColPos) && nextColPos !== seat.columnPosition) updates.columnPosition = nextColPos;
    if (nextTypeId !== seat.seatTypeId) updates.seatTypeId = nextTypeId;
    if (form.seatStatus !== seat.seatStatus) updates.seatStatus = form.seatStatus;

    if (!Object.keys(updates).length) {
      setValidationError(t('seats.noChangesError'));
      return;
    }
    onSave({ seatIds: [seat.id], ...updates });
  };

  return (
    <form className="seat-inspector-form" onSubmit={handleSubmit}>
      <div className="seat-inspector-head">
        <div>
          <h4>{t('seats.inspectorSingleTitle', { code: seat.code })}</h4>
          <p className="seat-inspector-meta">
            {localizeSeatType(seat.seatTypeCode, seat.seatTypeName, t)} · {t(`seats.status.${seat.seatStatus}`)}
          </p>
        </div>
        {canManage && !seat.hasHistory ? (
          <Button variant="danger" size="sm" onClick={onRequestDelete} disabled={busy}>
            <Trash2 size={14} aria-hidden="true" /> {t('seats.deleteSeats')}
          </Button>
        ) : null}
      </div>

      {seat.hasActiveBooking ? (
        <div className="seat-banner seat-banner--warning" role="status">
          {t('seats.activeBookingWarning', { count: 1 })}
        </div>
      ) : null}
      {!seat.hasActiveBooking && seat.hasHistory ? (
        <div className="seat-banner seat-banner--info" role="status">
          {t('seats.hasHistoryNote')}
        </div>
      ) : null}
      {validationError || errorMessage ? (
        <div className="cinema-form-error" role="alert">{validationError || errorMessage}</div>
      ) : null}

      <fieldset className="seat-inspector-grid" disabled={!canManage || busy}>
        <div className="form-field">
          <label htmlFor="seat-edit-code" className="form-label">{t('seats.fieldCode')}</label>
          <input
            id="seat-edit-code"
            className="form-input"
            value={form.seatCode}
            onChange={(event) => setForm({ ...form, seatCode: event.target.value.toUpperCase() })}
            maxLength={20}
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]*"
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="seat-edit-row" className="form-label">{t('seats.fieldRowLabel')}</label>
          <input
            id="seat-edit-row"
            className="form-input"
            value={form.rowLabel}
            onChange={(event) => setForm({ ...form, rowLabel: event.target.value.toUpperCase() })}
            maxLength={10}
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]*"
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="seat-edit-number" className="form-label">{t('seats.fieldSeatNumber')}</label>
          <input
            id="seat-edit-number"
            type="number"
            className="form-input"
            value={form.seatNumber}
            onChange={(event) => setForm({ ...form, seatNumber: event.target.value })}
            min={1}
            max={999}
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="seat-edit-type" className="form-label">{t('seats.fieldType')}</label>
          <select
            id="seat-edit-type"
            className="form-select"
            value={form.seatTypeId}
            onChange={(event) => setForm({ ...form, seatTypeId: event.target.value })}
          >
            {seatTypes.map((type) => (
              <option key={type.id} value={String(type.id)}>
                {localizeSeatType(type.code, type.name, t)}
              </option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="seat-edit-status" className="form-label">{t('seats.fieldStatus')}</label>
          <select
            id="seat-edit-status"
            className="form-select"
            value={form.seatStatus}
            onChange={(event) => setForm({ ...form, seatStatus: event.target.value })}
          >
            {SEAT_STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>{t(`seats.status.${status}`)}</option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="seat-edit-rowpos" className="form-label">{t('seats.fieldRowPosition')}</label>
          <input
            id="seat-edit-rowpos"
            type="number"
            className="form-input"
            value={form.rowPosition}
            onChange={(event) => setForm({ ...form, rowPosition: event.target.value })}
            min={0}
            max={999}
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="seat-edit-colpos" className="form-label">{t('seats.fieldColumnPosition')}</label>
          <input
            id="seat-edit-colpos"
            type="number"
            className="form-input"
            value={form.columnPosition}
            onChange={(event) => setForm({ ...form, columnPosition: event.target.value })}
            min={0}
            max={999}
            required
          />
        </div>
      </fieldset>

      {canManage ? (
        <div className="seat-inspector-actions">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t('seats.applying') : t('seats.applyChanges')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function BulkSeatInspector({
  selectedSeats,
  seatTypes,
  canManage,
  busy,
  errorMessage,
  onSave,
  onRequestDelete,
}) {
  const { t } = useLocale();
  const [seatTypeId, setSeatTypeId] = useState('');
  const [seatStatus, setSeatStatus] = useState('');
  const [validationError, setValidationError] = useState('');
  const bookedCount = selectedSeats.filter((seat) => seat.hasActiveBooking).length;
  const anyHistory = selectedSeats.some((seat) => seat.hasHistory);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!canManage || busy) return;
    setValidationError('');
    const payload = { seatIds: selectedSeats.map((seat) => seat.id) };
    if (seatTypeId) payload.seatTypeId = Number(seatTypeId);
    if (seatStatus) payload.seatStatus = seatStatus;
    if (!payload.seatTypeId && !payload.seatStatus) {
      setValidationError(t('seats.noChangesError'));
      return;
    }
    onSave(payload);
  };

  return (
    <form className="seat-inspector-form" onSubmit={handleSubmit}>
      <div className="seat-inspector-head">
        <div>
          <h4>{t('seats.inspectorBulkTitle', { count: selectedSeats.length })}</h4>
          <p className="seat-inspector-meta">{t('seats.selectedPreview', { list: previewSelectedList(selectedSeats) })}</p>
        </div>
        {canManage && !anyHistory ? (
          <Button variant="danger" size="sm" onClick={onRequestDelete} disabled={busy}>
            <Trash2 size={14} aria-hidden="true" /> {t('seats.deleteSeats')}
          </Button>
        ) : null}
      </div>

      {bookedCount > 0 ? (
        <div className="seat-banner seat-banner--warning" role="status">
          {t('seats.activeBookingWarning', { count: bookedCount })}
        </div>
      ) : null}
      {bookedCount === 0 && anyHistory ? (
        <div className="seat-banner seat-banner--info" role="status">
          {t('seats.hasHistoryNote')}
        </div>
      ) : null}
      {validationError || errorMessage ? (
        <div className="cinema-form-error" role="alert">{validationError || errorMessage}</div>
      ) : null}

      <fieldset className="seat-inspector-grid seat-inspector-grid--bulk" disabled={!canManage || busy}>
        <div className="form-field">
          <label htmlFor="seat-bulk-type" className="form-label">{t('seats.fieldType')}</label>
          <select
            id="seat-bulk-type"
            className="form-select"
            value={seatTypeId}
            onChange={(event) => setSeatTypeId(event.target.value)}
          >
            <option value="">{t('seats.keepUnchanged')}</option>
            {seatTypes.map((type) => (
              <option key={type.id} value={String(type.id)}>
                {localizeSeatType(type.code, type.name, t)}
              </option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="seat-bulk-status" className="form-label">{t('seats.fieldStatus')}</label>
          <select
            id="seat-bulk-status"
            className="form-select"
            value={seatStatus}
            onChange={(event) => setSeatStatus(event.target.value)}
          >
            <option value="">{t('seats.keepUnchanged')}</option>
            {SEAT_STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>{t(`seats.status.${status}`)}</option>
            ))}
          </select>
        </div>
      </fieldset>

      {canManage ? (
        <div className="seat-inspector-actions">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t('seats.applying') : t('seats.applyBulk', { count: selectedSeats.length })}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function SeatCreateForm({
  mode,
  auditoriumName,
  defaultRowLabel,
  seatTypes,
  layoutAnalysis,
  isEmptyRoom,
  busy,
  errorMessage,
  onCancel,
  onSubmit,
}) {
  const { t } = useLocale();
  const defaultType = seatTypes[0] || null;
  const defaultTypeId = defaultType ? String(defaultType.id) : '';
  const initialCapacity = computeRowCapacity(layoutAnalysis, mode === 'GRID' ? (isEmptyRoom ? 'A' : defaultRowLabel) : defaultRowLabel, defaultType, mode);

  const [form, setForm] = useState({
    rowLabel: defaultRowLabel,
    seatNumber: String(initialCapacity.suggestedStart),
    seatCode: '',
    rowPosition: '',
    columnPosition: '',
    startSeatNumber: String(initialCapacity.suggestedStart),
    count: String(initialCapacity.defaultSeats),
    rowStart: isEmptyRoom ? 'A' : defaultRowLabel,
    rowCount: isEmptyRoom ? '8' : '2',
    seatsPerRow: String(initialCapacity.defaultSeats),
    seatTypeId: defaultTypeId,
  });
  const [validationError, setValidationError] = useState('');

  const selectedSeatType = seatTypes.find((item) => String(item.id) === form.seatTypeId) || defaultType;
  const activeRowKey = mode === 'GRID' ? form.rowStart : form.rowLabel;
  const activeCapacity = computeRowCapacity(layoutAnalysis, activeRowKey, selectedSeatType, mode);
  const rowLockedFull = (mode === 'ROW' || (mode === 'GRID' && activeCapacity.syncedCols !== null)) && activeCapacity.maxSeats === 0;

  const handleRowLabelChange = (rawValue) => {
    const nextRow = rawValue.toUpperCase();
    setValidationError('');
    setForm((current) => {
      const currentType = seatTypes.find((item) => String(item.id) === current.seatTypeId) || defaultType;
      const prevCap = computeRowCapacity(layoutAnalysis, current.rowLabel, currentType, mode);
      const nextCap = computeRowCapacity(layoutAnalysis, nextRow, currentType, mode);
      const next = { ...current, rowLabel: nextRow };
      if (mode === 'SINGLE') {
        if (current.seatNumber === String(prevCap.suggestedStart)) {
          next.seatNumber = String(nextCap.suggestedStart);
        }
      } else if (mode === 'ROW') {
        if (current.startSeatNumber === String(prevCap.suggestedStart)) {
          next.startSeatNumber = String(nextCap.suggestedStart);
        }
        const currentCount = Number(current.count);
        if (current.count === String(prevCap.defaultSeats) || (Number.isFinite(currentCount) && currentCount > nextCap.maxSeats)) {
          next.count = String(nextCap.defaultSeats);
        }
      }
      return next;
    });
  };

  const handleSeatTypeChange = (nextTypeId) => {
    setValidationError('');
    setForm((current) => {
      const prevType = seatTypes.find((item) => String(item.id) === current.seatTypeId) || defaultType;
      const nextType = seatTypes.find((item) => String(item.id) === nextTypeId) || defaultType;
      const rowKey = mode === 'GRID' ? current.rowStart : current.rowLabel;
      const prevCap = computeRowCapacity(layoutAnalysis, rowKey, prevType, mode);
      const nextCap = computeRowCapacity(layoutAnalysis, rowKey, nextType, mode);
      const next = { ...current, seatTypeId: nextTypeId };
      if (mode === 'ROW') {
        const currentCount = Number(current.count);
        if (current.count === String(prevCap.defaultSeats) || (Number.isFinite(currentCount) && currentCount > nextCap.maxSeats)) {
          next.count = String(nextCap.defaultSeats);
        }
      } else if (mode === 'GRID') {
        const currentPerRow = Number(current.seatsPerRow);
        if (current.seatsPerRow === String(prevCap.defaultSeats) || (Number.isFinite(currentPerRow) && currentPerRow > nextCap.maxSeats)) {
          next.seatsPerRow = String(nextCap.defaultSeats);
        }
      }
      return next;
    });
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (busy || !form.seatTypeId || rowLockedFull) return;
    setValidationError('');
    const seatTypeId = Number(form.seatTypeId);
    if (mode === 'SINGLE') {
      const payload = {
        mode: 'SINGLE',
        rowLabel: form.rowLabel.trim().toUpperCase(),
        seatNumber: Number(form.seatNumber),
        seatTypeId,
      };
      if (form.seatCode.trim()) payload.seatCode = form.seatCode.trim().toUpperCase();
      if (form.rowPosition !== '') payload.rowPosition = Number(form.rowPosition);
      if (form.columnPosition !== '') payload.columnPosition = Number(form.columnPosition);
      onSubmit(payload);
      return;
    }
    if (mode === 'ROW') {
      const count = Number(form.count);
      if (activeCapacity.syncedCols !== null && count > activeCapacity.maxSeats) {
        setValidationError(t('seats.rowLimitExceededInline', {
          row: form.rowLabel.trim().toUpperCase(),
          max: activeCapacity.maxSeats,
          cols: activeCapacity.syncedCols,
        }));
        return;
      }
      onSubmit({
        mode: 'ROW',
        rowLabel: form.rowLabel.trim().toUpperCase(),
        startSeatNumber: Number(form.startSeatNumber),
        count,
        seatTypeId,
      });
      return;
    }
    const seatsPerRow = Number(form.seatsPerRow);
    if (activeCapacity.syncedCols !== null && seatsPerRow > activeCapacity.maxSeats) {
      setValidationError(t('seats.gridLimitExceededInline', {
        max: activeCapacity.maxSeats,
        cols: activeCapacity.syncedCols,
      }));
      return;
    }
    onSubmit({
      mode: 'GRID',
      rowStart: form.rowStart.trim().toUpperCase(),
      rowCount: Number(form.rowCount),
      seatsPerRow,
      startSeatNumber: Number(form.startSeatNumber),
      seatTypeId,
    });
  };

  const rowLimitHint = mode === 'ROW' || mode === 'GRID'
    ? activeCapacity.syncedCols === null
      ? t('seats.initialRowLimitHint', { span: activeCapacity.unitSpan })
      : activeCapacity.maxSeats === 0
        ? t('seats.syncedRowFullHint', {
            row: activeRowKey.trim().toUpperCase() || '?',
            cols: activeCapacity.syncedCols,
          })
        : t('seats.syncedRowLimitHint', {
            cols: activeCapacity.syncedCols,
            max: activeCapacity.maxSeats,
            span: activeCapacity.unitSpan,
          })
    : null;

  return (
    <form id="seat-create-form" onSubmit={handleSubmit}>
      {validationError || errorMessage ? <div className="cinema-form-error" role="alert">{validationError || errorMessage}</div> : null}
      <fieldset className="form-grid cinema-form-fields" disabled={busy}>
        {mode === 'SINGLE' ? (
          <>
            <div className="form-field">
              <label htmlFor="create-seat-row" className="form-label">{t('seats.fieldRowLabel')}</label>
              <input
                id="create-seat-row"
                className="form-input"
                value={form.rowLabel}
                onChange={(event) => handleRowLabelChange(event.target.value)}
                maxLength={10}
                pattern="[A-Za-z0-9][A-Za-z0-9_\-]*"
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-seat-number" className="form-label">{t('seats.fieldSeatNumber')}</label>
              <input
                id="create-seat-number"
                type="number"
                className="form-input"
                value={form.seatNumber}
                onChange={(event) => setForm({ ...form, seatNumber: event.target.value })}
                min={1}
                max={999}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-seat-code" className="form-label">{t('seats.fieldCode')}</label>
              <input
                id="create-seat-code"
                className="form-input"
                value={form.seatCode}
                onChange={(event) => setForm({ ...form, seatCode: event.target.value.toUpperCase() })}
                placeholder={`${form.rowLabel || 'A'}${Number(form.seatNumber) < 10 ? `0${Number(form.seatNumber) || 1}` : form.seatNumber}`}
                maxLength={20}
                pattern="[A-Za-z0-9][A-Za-z0-9_\-]*"
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-seat-type" className="form-label">{t('seats.fieldType')}</label>
              <select
                id="create-seat-type"
                className="form-select"
                value={form.seatTypeId}
                onChange={(event) => handleSeatTypeChange(event.target.value)}
                required
              >
                {seatTypes.map((type) => (
                  <option key={type.id} value={String(type.id)}>
                    {localizeSeatType(type.code, type.name, t)}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="create-seat-rpos" className="form-label">{t('seats.fieldRowPosition')}</label>
              <input
                id="create-seat-rpos"
                type="number"
                className="form-input"
                value={form.rowPosition}
                onChange={(event) => setForm({ ...form, rowPosition: event.target.value })}
                min={0}
                max={999}
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-seat-cpos" className="form-label">{t('seats.fieldColumnPosition')}</label>
              <input
                id="create-seat-cpos"
                type="number"
                className="form-input"
                value={form.columnPosition}
                onChange={(event) => setForm({ ...form, columnPosition: event.target.value })}
                min={0}
                max={999}
              />
            </div>
            <p className="seat-form-hint form-field--full">{t('seats.fieldOptionalPositionHint')}</p>
          </>
        ) : mode === 'ROW' ? (
          <>
            <div className="form-field">
              <label htmlFor="create-row-label" className="form-label">{t('seats.fieldRowLabel')}</label>
              <input
                id="create-row-label"
                className="form-input"
                value={form.rowLabel}
                onChange={(event) => handleRowLabelChange(event.target.value)}
                maxLength={10}
                pattern="[A-Za-z0-9][A-Za-z0-9_\-]*"
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-row-type" className="form-label">{t('seats.fieldType')}</label>
              <select
                id="create-row-type"
                className="form-select"
                value={form.seatTypeId}
                onChange={(event) => handleSeatTypeChange(event.target.value)}
                required
              >
                {seatTypes.map((type) => (
                  <option key={type.id} value={String(type.id)}>
                    {localizeSeatType(type.code, type.name, t)}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="create-row-start" className="form-label">{t('seats.fieldStartSeatNumber')}</label>
              <input
                id="create-row-start"
                type="number"
                className="form-input"
                value={form.startSeatNumber}
                onChange={(event) => setForm({ ...form, startSeatNumber: event.target.value })}
                min={1}
                max={999}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-row-count" className="form-label">{t('seats.fieldSeatCount')}</label>
              <input
                id="create-row-count"
                type="number"
                className="form-input"
                value={form.count}
                onChange={(event) => {
                  setValidationError('');
                  setForm({ ...form, count: event.target.value });
                }}
                min={activeCapacity.maxSeats > 0 ? 1 : 0}
                max={activeCapacity.maxSeats}
                required
              />
            </div>
            {rowLimitHint ? (
              <p className={`seat-form-hint form-field--full ${rowLockedFull ? 'seat-form-hint--warning' : ''}`}>
                {rowLimitHint}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <div className="form-field">
              <label htmlFor="create-grid-rowstart" className="form-label">{t('seats.fieldRowStart')}</label>
              <input
                id="create-grid-rowstart"
                className="form-input"
                value={form.rowStart}
                onChange={(event) => {
                  setValidationError('');
                  setForm({ ...form, rowStart: event.target.value.toUpperCase().slice(0, 1) });
                }}
                maxLength={1}
                pattern="[A-Z]"
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-grid-rowcount" className="form-label">{t('seats.fieldRowCount')}</label>
              <input
                id="create-grid-rowcount"
                type="number"
                className="form-input"
                value={form.rowCount}
                onChange={(event) => setForm({ ...form, rowCount: event.target.value })}
                min={1}
                max={26}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-grid-cols" className="form-label">{t('seats.fieldSeatsPerRow')}</label>
              <input
                id="create-grid-cols"
                type="number"
                className="form-input"
                value={form.seatsPerRow}
                onChange={(event) => {
                  setValidationError('');
                  setForm({ ...form, seatsPerRow: event.target.value });
                }}
                min={activeCapacity.maxSeats > 0 ? 1 : 0}
                max={activeCapacity.maxSeats}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="create-grid-startnum" className="form-label">{t('seats.fieldStartSeatNumber')}</label>
              <input
                id="create-grid-startnum"
                type="number"
                className="form-input"
                value={form.startSeatNumber}
                onChange={(event) => setForm({ ...form, startSeatNumber: event.target.value })}
                min={1}
                max={999}
                required
              />
            </div>
            <div className="form-field form-field--full">
              <label htmlFor="create-grid-type" className="form-label">{t('seats.fieldType')}</label>
              <select
                id="create-grid-type"
                className="form-select"
                value={form.seatTypeId}
                onChange={(event) => handleSeatTypeChange(event.target.value)}
                required
              >
                {seatTypes.map((type) => (
                  <option key={type.id} value={String(type.id)}>
                    {localizeSeatType(type.code, type.name, t)}
                  </option>
                ))}
              </select>
            </div>
            {rowLimitHint ? (
              <p className={`seat-form-hint form-field--full ${rowLockedFull ? 'seat-form-hint--warning' : ''}`}>
                {rowLimitHint}
              </p>
            ) : null}
          </>
        )}
      </fieldset>
      <div className="seat-modal-footer-inline">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>{t('common.cancel')}</Button>
        <Button type="submit" variant="primary" disabled={busy || !form.seatTypeId || rowLockedFull}>
          {busy ? t('seats.creating') : mode === 'SINGLE' ? t('seats.addSeat') : mode === 'ROW' ? t('seats.addRow') : t('seats.generateLayout')}
        </Button>
      </div>
      <span className="sr-only">{auditoriumName}</span>
    </form>
  );
}

export function SeatMapEditor({
  branchId,
  auditorium,
  canManage,
  seatState,
  onRetry,
  onSeatsUpdated,
  expireSession,
  pushToast,
}) {
  const { locale, t } = useLocale();
  const [selectedIds, setSelectedIds] = useState([]);
  const [mutating, setMutating] = useState(false);
  const [mutationError, setMutationError] = useState('');
  const [createMode, setCreateMode] = useState(null);
  const [createError, setCreateError] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const seats = useMemo(() => seatState.seats || [], [seatState.seats]);
  const seatTypes = useMemo(() => seatState.seatTypes || [], [seatState.seatTypes]);
  const seatsById = useMemo(() => new Map(seats.map((seat) => [seat.id, seat])), [seats]);
  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => seatsById.has(id)),
    [selectedIds, seatsById]
  );
  const selectedIdSet = useMemo(() => new Set(validSelectedIds), [validSelectedIds]);
  const selectedSeats = useMemo(
    () => validSelectedIds.map((id) => seatsById.get(id)).filter(Boolean),
    [validSelectedIds, seatsById]
  );

  const layoutAnalysis = useMemo(() => analyzeSeatGrid(seats), [seats]);
  const { rows: seatRows, baseCol, gridCols } = layoutAnalysis;

  const activeCount = useMemo(() => seats.filter((s) => s.seatStatus === 'ACTIVE' && s.isEnabled).length, [seats]);
  const disabledCount = useMemo(() => seats.filter((s) => s.seatStatus === 'DISABLED').length, [seats]);
  const removedCount = useMemo(() => seats.filter((s) => s.seatStatus === 'REMOVED').length, [seats]);
  const coupleCount = useMemo(() => seats.filter((s) => s.seatTypeCode === 'COUPLE' && s.seatStatus === 'ACTIVE').length, [seats]);

  const toggleSeat = (seatId) => {
    setMutationError('');
    setSelectedIds((current) => {
      const cleaned = current.filter((id) => seatsById.has(id));
      return cleaned.includes(seatId) ? cleaned.filter((id) => id !== seatId) : [...cleaned, seatId];
    });
  };

  const toggleRow = (rowSeats) => {
    setMutationError('');
    const rowSeatIds = rowSeats.map((seat) => seat.id);
    setSelectedIds((current) => {
      const cleaned = current.filter((id) => seatsById.has(id));
      const allSelected = rowSeatIds.every((id) => cleaned.includes(id));
      if (allSelected) {
        return cleaned.filter((id) => !rowSeatIds.includes(id));
      }
      const next = new Set(cleaned);
      rowSeatIds.forEach((id) => next.add(id));
      return [...next];
    });
  };

  const handleApplyUpdate = async (payload) => {
    setMutating(true);
    setMutationError('');
    try {
      const result = await adminApi.branches.auditoriums.seats.update(branchId, auditorium.id, payload);
      onSeatsUpdated(result);
      pushToast(t('seats.toastUpdated', { count: payload.seatIds.length }));
    } catch (error) {
      setMutationError(apiErrorMessage(error, locale));
      expireSession(error);
    } finally {
      setMutating(false);
    }
  };

  const handleCreateSeats = async (payload) => {
    setMutating(true);
    setCreateError('');
    try {
      const result = await adminApi.branches.auditoriums.seats.create(branchId, auditorium.id, payload);
      onSeatsUpdated(result);
      setCreateMode(null);
      pushToast(t('seats.toastCreated'));
    } catch (error) {
      setCreateError(apiErrorMessage(error, locale));
      expireSession(error);
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!validSelectedIds.length) return;
    setMutating(true);
    setMutationError('');
    try {
      const deletedCount = validSelectedIds.length;
      const result = await adminApi.branches.auditoriums.seats.delete(branchId, auditorium.id, { seatIds: validSelectedIds });
      setDeleteDialogOpen(false);
      setSelectedIds([]);
      onSeatsUpdated(result);
      pushToast(t('seats.toastDeleted', { count: deletedCount }));
    } catch (error) {
      setDeleteDialogOpen(false);
      setMutationError(apiErrorMessage(error, locale));
      expireSession(error);
    } finally {
      setMutating(false);
    }
  };

  if (seatState.status === 'loading' || seatState.status === 'idle') {
    return (
      <div className="surface-card seat-editor-card">
        <p role="status" className="seat-loading-state">{t('cinemas.loadingRoomDetails')}</p>
      </div>
    );
  }

  if (seatState.status === 'error') {
    return (
      <div className="surface-card seat-editor-card">
        <div className="cinema-inline-error" role="alert">
          <span>{seatState.error}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>{t('common.retry')}</Button>
        </div>
      </div>
    );
  }

  const createModalTitle = createMode === 'SINGLE'
    ? t('seats.addSeatModalTitle', { room: auditorium.name })
    : createMode === 'ROW'
      ? t('seats.addRowModalTitle', { room: auditorium.name })
      : t('seats.generateModalTitle', { room: auditorium.name });

  const createModalSubtitle = createMode === 'SINGLE'
    ? t('seats.addSeatModalSubtitle')
    : createMode === 'ROW'
      ? t('seats.addRowModalSubtitle')
      : t('seats.generateModalSubtitle');

  const renderSeatButton = (seat, gridStartCol, gridSpan) => {
    const isSelected = selectedIdSet.has(seat.id);
    const typeKey = seat.seatTypeCode === 'PREMIUM'
      ? 'premium'
      : seat.seatTypeCode === 'COUPLE'
        ? 'couple'
        : seat.seatTypeCode === 'WHEELCHAIR'
          ? 'wheelchair'
          : 'standard';
    const statusKey = seat.seatStatus.toLowerCase();
    const label = t('seats.seatAria', {
      code: seat.code,
      type: localizeSeatType(seat.seatTypeCode, seat.seatTypeName, t),
      status: t(`seats.status.${seat.seatStatus}`),
    });

    return (
      <button
        key={seat.id}
        type="button"
        aria-pressed={isSelected}
        aria-label={label}
        title={label}
        style={{ gridColumn: `${gridStartCol} / span ${gridSpan}`, gridRow: 1 }}
        className={`seat-cell seat-cell--${typeKey} seat-cell--${statusKey} ${isSelected ? 'is-selected' : ''} ${seat.hasActiveBooking ? 'is-locked' : ''}`.trim()}
        onClick={() => toggleSeat(seat.id)}
      >
        <span className="seat-cell-code">{seat.code}</span>
        {seat.hasActiveBooking ? <Lock size={10} className="seat-cell-lock" aria-hidden="true" /> : null}
      </button>
    );
  };

  return (
    <div className="surface-card seat-editor-card">
      <div className="seat-editor-header">
        <div className="seat-editor-title-block">
          <div className="seat-editor-heading-row">
            <h3>{auditorium.name}</h3>
            <span className="mono-code room-code-pill">{auditorium.code}</span>
            <span className="seat-layout-badge">
              {seatState.layout
                ? t('seats.layoutBadge', { name: seatState.layout.layoutName, version: seatState.layout.versionNumber })
                : t('seats.noLayoutYet')}
            </span>
          </div>
          <p className="seat-editor-subtitle">{t('seats.entryNote')}</p>
        </div>

        {canManage ? (
          <div className="seat-editor-toolbar">
            <Button variant="secondary" size="sm" onClick={() => { setCreateError(''); setCreateMode('SINGLE'); }} disabled={mutating}>
              <Plus size={14} aria-hidden="true" /> {t('seats.addSeat')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => { setCreateError(''); setCreateMode('ROW'); }} disabled={mutating}>
              <Rows3 size={14} aria-hidden="true" /> {t('seats.addRow')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => { setCreateError(''); setCreateMode('GRID'); }} disabled={mutating}>
              <Grid3X3 size={14} aria-hidden="true" /> {t('seats.generateLayout')}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="seat-stats-strip">
        <div className="seat-stat-item">
          <span className="seat-stat-label">{t('seats.statActive')}</span>
          <span className="seat-stat-value tabular-nums">{formatNumber(activeCount, locale)}</span>
        </div>
        <div className="seat-stat-item">
          <span className="seat-stat-label">{t('seats.statDisabled')}</span>
          <span className="seat-stat-value tabular-nums">{formatNumber(disabledCount, locale)}</span>
        </div>
        <div className="seat-stat-item">
          <span className="seat-stat-label">{t('seats.statRemoved')}</span>
          <span className="seat-stat-value tabular-nums">{formatNumber(removedCount, locale)}</span>
        </div>
        <div className="seat-stat-item">
          <span className="seat-stat-label">{t('seats.statCouple')}</span>
          <span className="seat-stat-value tabular-nums">{formatNumber(coupleCount, locale)}</span>
        </div>
      </div>

      {!seats.length ? (
        <EmptyState
          title={t('seats.noSeatsTitle')}
          description={t('seats.noSeatsDescription')}
          action={
            canManage ? (
              <Button variant="primary" onClick={() => { setCreateError(''); setCreateMode('GRID'); }}>
                <Grid3X3 size={15} aria-hidden="true" /> {t('seats.generateLayout')}
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          <div className="seat-selection-bar">
            <div className="seat-selection-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSelectedIds(seats.map((seat) => seat.id))}
                disabled={validSelectedIds.length === seats.length}
              >
                {t('seats.selectAll')}
              </Button>
              {validSelectedIds.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setSelectedIds([])}>
                  {t('seats.clearSelection', { count: validSelectedIds.length })}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="seat-stage">
            <div className="seat-screen-wrap">
              <div className="seat-screen-curve" aria-hidden="true" />
              <span className="seat-screen-label">{t('seats.screenLabel')}</span>
            </div>

            <div className="seat-matrix-scroll" tabIndex={0}>
              <div className="seat-matrix">
                {seatRows.map((row) => {
                  const rowSelected = row.seats.every((seat) => selectedIdSet.has(seat.id));
                  return (
                    <div key={row.key} className="seat-matrix-row">
                      <button
                        type="button"
                        className={`seat-row-toggle ${rowSelected ? 'is-active' : ''}`.trim()}
                        aria-label={t('seats.rowToggleAria', { row: row.rowLabel })}
                        aria-pressed={rowSelected}
                        onClick={() => toggleRow(row.seats)}
                      >
                        {row.rowLabel}
                      </button>

                      <div
                        className="seat-matrix-cells"
                        style={{ '--seat-grid-cols': gridCols }}
                      >
                        {row.placements.map(({ seat, startCol, span }) =>
                          renderSeatButton(seat, startCol - baseCol + 1, span)
                        )}
                      </div>

                      <button
                        type="button"
                        className={`seat-row-toggle ${rowSelected ? 'is-active' : ''}`.trim()}
                        aria-label={t('seats.rowToggleAria', { row: row.rowLabel })}
                        aria-pressed={rowSelected}
                        onClick={() => toggleRow(row.seats)}
                      >
                        {row.rowLabel}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="seat-legend">
              <div className="seat-legend-item"><span className="seat-swatch seat-swatch--standard" aria-hidden="true" /><span>{t('seats.legendStandard')}</span></div>
              <div className="seat-legend-item"><span className="seat-swatch seat-swatch--premium" aria-hidden="true" /><span>{t('seats.legendPremium')}</span></div>
              <div className="seat-legend-item"><span className="seat-swatch seat-swatch--couple" aria-hidden="true" /><span>{t('seats.legendCouple')}</span></div>
              <div className="seat-legend-item"><span className="seat-swatch seat-swatch--wheelchair" aria-hidden="true" /><span>{t('seats.legendWheelchair')}</span></div>
              <div className="seat-legend-item"><span className="seat-swatch seat-swatch--disabled" aria-hidden="true" /><span>{t('seats.legendDisabled')}</span></div>
              <div className="seat-legend-item"><span className="seat-swatch seat-swatch--removed" aria-hidden="true" /><span>{t('seats.legendRemoved')}</span></div>
              <div className="seat-legend-item"><span className="seat-swatch seat-swatch--selected" aria-hidden="true" /><span>{t('seats.legendSelected')}</span></div>
              <div className="seat-legend-item"><Lock size={12} className="seat-legend-lock-icon" aria-hidden="true" /><span>{t('seats.legendLocked')}</span></div>
            </div>
          </div>

          <div className="seat-inspector-panel">
            {!canManage ? (
              <div className="seat-banner seat-banner--info" role="status">{t('seats.readOnlyHint')}</div>
            ) : null}
            {!selectedSeats.length ? (
              <p className="seat-inspector-empty">{t('seats.inspectorEmpty')}</p>
            ) : selectedSeats.length === 1 ? (
              <SingleSeatInspector
                key={`${selectedSeats[0].id}:${selectedSeats[0].code}:${selectedSeats[0].rowLabel}:${selectedSeats[0].seatNumber}:${selectedSeats[0].rowPosition}:${selectedSeats[0].columnPosition}:${selectedSeats[0].seatTypeId}:${selectedSeats[0].seatStatus}`}
                seat={selectedSeats[0]}
                seatTypes={seatTypes}
                canManage={canManage}
                busy={mutating}
                errorMessage={mutationError}
                onSave={handleApplyUpdate}
                onRequestDelete={() => setDeleteDialogOpen(true)}
              />
            ) : (
              <BulkSeatInspector
                key={selectedSeats.map((s) => s.id).join(',')}
                selectedSeats={selectedSeats}
                seatTypes={seatTypes}
                canManage={canManage}
                busy={mutating}
                errorMessage={mutationError}
                onSave={handleApplyUpdate}
                onRequestDelete={() => setDeleteDialogOpen(true)}
              />
            )}
          </div>
        </>
      )}

      <Modal
        isOpen={Boolean(createMode)}
        onClose={() => { if (!mutating) setCreateMode(null); }}
        title={createModalTitle}
        subtitle={createModalSubtitle}
      >
        {createMode ? (
          <SeatCreateForm
            key={`${auditorium.id}:${createMode}:${seats.length}`}
            mode={createMode}
            auditoriumName={auditorium.name}
            defaultRowLabel={nextRowLetter(seats)}
            seatTypes={seatTypes}
            layoutAnalysis={layoutAnalysis}
            isEmptyRoom={seats.length === 0}
            busy={mutating}
            errorMessage={createError}
            onCancel={() => setCreateMode(null)}
            onSubmit={handleCreateSeats}
          />
        ) : null}
      </Modal>

      <ConfirmDialog
        isOpen={deleteDialogOpen}
        onClose={() => { if (!mutating) setDeleteDialogOpen(false); }}
        onConfirm={handleDeleteConfirm}
        title={t('seats.deleteConfirmTitle')}
        message={t('seats.deleteConfirmMessage', {
          count: selectedSeats.length,
          list: previewSelectedList(selectedSeats),
          room: auditorium.name,
        })}
        confirmLabel={mutating ? t('seats.deleting') : t('seats.deleteSeats')}
        variant="danger"
      />
    </div>
  );
}
