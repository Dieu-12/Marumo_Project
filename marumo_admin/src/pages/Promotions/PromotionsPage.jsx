import { useCallback, useMemo, useRef, useState } from 'react';
import { Ban, CheckCircle2, Edit2, Plus, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatCurrency, formatDateTime } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';

const EMPTY_BRANCHES = [];
const EMPTY_FORM = {
  promoCode: '',
  title: '',
  description: '',
  imageUrl: '',
  discountType: 'PERCENT',
  discountValue: '',
  maxDiscountAmount: '',
  minOrderAmount: '',
  maxUses: '',
  maxUsesPerUser: '',
  branchId: '',
  startsAt: '',
  expiresAt: '',
  isActive: true,
};
const READY_WRITE = { phase: 'ready', snapshot: null };
const PROMO_CODE_PATTERN = /^[A-Z0-9_-]{1,40}$/;
const DECIMAL_PATTERN = /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/;
const INTEGER_PATTERN = /^(0|[1-9][0-9]*)$/;
const AMOUNT_LIMIT = 1_000_000_000_000;
const USES_LIMIT = 2147483647;

function trimNumber(value) {
  const num = Number(value);
  return Number.isInteger(num) ? String(num) : String(num).replace(/0+$/, '').replace(/\.$/, '');
}

function toLocalInput(value) {
  return value === null ? '' : value.slice(0, 16);
}

function toBusinessIso(value) {
  if (!value) return null;
  return `${value.length === 16 ? `${value}:00` : value}+07:00`;
}

function sortPromotions(rows) {
  return [...rows].sort((left, right) => {
    const leftId = BigInt(left.id);
    const rightId = BigInt(right.id);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
}

function trimInputNumber(raw) {
  const value = raw.trim();
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}

function formToPayload(values) {
  const amount = (raw, { positive = true } = {}) => {
    if (raw.trim() === '') return positive ? null : 0;
    return Number(trimInputNumber(raw));
  };
  return {
    title: values.title.trim(),
    description: values.description.trim() === '' ? null : values.description.trim(),
    imageUrl: values.imageUrl.trim() === '' ? null : values.imageUrl.trim(),
    discountType: values.discountType,
    discountValue: Number(trimInputNumber(values.discountValue)),
    maxDiscountAmount: amount(values.maxDiscountAmount),
    minOrderAmount: amount(values.minOrderAmount, { positive: false }),
    maxUses: values.maxUses.trim() === '' ? null : Number(values.maxUses.trim()),
    maxUsesPerUser: values.maxUsesPerUser.trim() === '' ? null : Number(values.maxUsesPerUser.trim()),
    branchId: values.branchId === '' ? null : values.branchId,
    startsAt: toBusinessIso(values.startsAt),
    expiresAt: toBusinessIso(values.expiresAt),
    isActive: values.isActive,
  };
}

function validateForm(values, { requireCode }, t) {
  const errors = {};
  if (requireCode) {
    const code = values.promoCode.trim().toUpperCase();
    if (!PROMO_CODE_PATTERN.test(code)) errors.promoCode = t('promotions.errCode');
  }
  const title = values.title.trim();
  if (title.length < 1 || title.length > 150) errors.title = t('promotions.errTitle');
  if (values.description.trim().length > 1000) errors.description = t('promotions.errDescription');
  if (values.imageUrl.trim().length > 500) errors.imageUrl = t('promotions.errImageUrl');
  const discountRaw = trimInputNumber(values.discountValue);
  if (!DECIMAL_PATTERN.test(discountRaw) || Number(discountRaw) <= 0 || Number(discountRaw) > AMOUNT_LIMIT) {
    errors.discountValue = t('promotions.errDiscountPositive');
  } else if (values.discountType === 'PERCENT' && Number(discountRaw) > 100) {
    errors.discountValue = t('promotions.errDiscountPercent');
  }
  const maxDiscountRaw = trimInputNumber(values.maxDiscountAmount);
  if (maxDiscountRaw !== '' && (!DECIMAL_PATTERN.test(maxDiscountRaw) || Number(maxDiscountRaw) <= 0 || Number(maxDiscountRaw) > AMOUNT_LIMIT)) {
    errors.maxDiscountAmount = t('promotions.errMaxDiscount');
  }
  const minOrderRaw = values.minOrderAmount.trim();
  if (minOrderRaw !== '' && (!INTEGER_PATTERN.test(minOrderRaw) || Number(minOrderRaw) > AMOUNT_LIMIT)) {
    errors.minOrderAmount = t('promotions.errMinOrder');
  }
  for (const key of ['maxUses', 'maxUsesPerUser']) {
    const raw = values[key].trim();
    if (raw !== '' && (!INTEGER_PATTERN.test(raw) || Number(raw) < 1 || Number(raw) > USES_LIMIT)) {
      errors[key] = t('promotions.errMaxUses');
    }
  }
  if (values.startsAt && values.expiresAt && toBusinessIso(values.expiresAt) <= toBusinessIso(values.startsAt)) {
    errors.expiresAt = t('promotions.errExpiresAt');
  }
  return errors;
}

function promotionFromRow(row) {
  return {
    ...EMPTY_FORM,
    promoCode: row.code,
    title: row.title,
    description: row.description ?? '',
    imageUrl: row.imageUrl ?? '',
    discountType: row.discountType,
    discountValue: trimNumber(row.discountValue),
    maxDiscountAmount: row.maxDiscountAmount === null ? '' : trimNumber(row.maxDiscountAmount),
    minOrderAmount: String(row.minOrderAmount),
    maxUses: row.maxUses === null ? '' : String(row.maxUses),
    maxUsesPerUser: row.maxUsesPerUser === null ? '' : String(row.maxUsesPerUser),
    branchId: row.branch ? row.branch.id : '',
    startsAt: toLocalInput(row.startsAt),
    expiresAt: toLocalInput(row.expiresAt),
    isActive: row.isActive,
  };
}

export function PromotionsPage() {
  const { session, hasPermission, canReadPromotions, canWritePromotions, expireSession, pushToast } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const [promotions, setPromotions] = useState([]);
  const [branches, setBranches] = useState(EMPTY_BRANCHES);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [branchError, setBranchError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [formValues, setFormValues] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [writeState, setWriteState] = useState(READY_WRITE);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [patching, setPatching] = useState(false);
  const generation = useRef(0);
  const listRequest = useRef(0);
  const branchesRequest = useRef(0);
  const listController = useRef(null);
  const branchesController = useRef(null);

  const refresh = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setLoading(true);
    setListError('');
    try {
      const rows = await adminApi.promotions.listAll({}, { signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      setPromotions(rows);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setPromotions([]);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === listRequest.current) setLoading(false);
    }
  }, [expireSession]);

  const refreshBranches = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++branchesRequest.current;
    branchesController.current?.abort();
    const controller = new AbortController();
    branchesController.current = controller;
    setBranchError('');
    try {
      const rows = await adminApi.branches.listAll({}, { signal: controller.signal });
      if (epoch !== generation.current || requestId !== branchesRequest.current) return;
      setBranches(rows);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== branchesRequest.current) return;
      setBranches(EMPTY_BRANCHES);
      setBranchError(apiErrorMessage(error));
      expireSession(error);
    }
  }, [expireSession]);

  const bindPromotionsPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setPromotions([]);
    setBranches(EMPTY_BRANCHES);
    setSearch('');
    setStatusFilter('');
    setBranchFilter('');
    setFormOpen(false);
    setEditing(null);
    setFormValues(EMPTY_FORM);
    setFormErrors({});
    setFormError('');
    setWriteState(READY_WRITE);
    setStatusTarget(null);
    setStatusError('');
    setPatching(false);
    if (canReadPromotions) {
      refresh();
      if (hasPermission('branch.view')) refreshBranches();
    }
    return () => {
      generation.current += 1;
      listController.current?.abort();
      branchesController.current?.abort();
    };
  }, [session, canReadPromotions, hasPermission, refresh, refreshBranches]);

  function openCreate() {
    setEditing(null);
    setFormValues({ ...EMPTY_FORM });
    setFormErrors({});
    setFormError('');
    setWriteState(READY_WRITE);
    setFormOpen(true);
  }

  function openEdit(promotion) {
    setEditing(promotion);
    setFormValues(promotionFromRow(promotion));
    setFormErrors({});
    setFormError('');
    setWriteState(READY_WRITE);
    setFormOpen(true);
  }

  function closeForm() {
    if (writeState.phase !== 'ready') return;
    setFormOpen(false);
    setWriteState(READY_WRITE);
  }

  function finishWrite(saved) {
    setPromotions((current) => sortPromotions([...current.filter((entry) => entry.id !== saved.id), saved]));
    setWriteState(READY_WRITE);
    setFormOpen(false);
    setEditing(null);
    setFormValues(EMPTY_FORM);
    pushToast(t(editing ? 'promotions.toastUpdated' : 'promotions.toastCreated', { code: saved.code }));
  }

  async function handleFormSubmit(event) {
    event.preventDefault();
    if (writeState.phase !== 'ready') return;
    const errors = validateForm(formValues, { requireCode: !editing }, t);
    if (Object.keys(errors).length) {
      setFormErrors(errors);
      return;
    }
    setFormErrors({});
    const payload = formToPayload(formValues);
    const body = editing ? { ...payload } : { promoCode: formValues.promoCode.trim().toUpperCase(), ...payload };
    const epoch = generation.current;
    setWriteState({ phase: 'saving', snapshot: editing ? { mode: 'edit', id: editing.id, payload: body } : { mode: 'create', payload: body } });
    setFormError('');
    try {
      const saved = editing ? await adminApi.promotions.update(editing.id, body) : await adminApi.promotions.create(body);
      if (epoch !== generation.current) return;
      finishWrite(saved);
      refresh();
    } catch (error) {
      if (epoch !== generation.current) return;
      setFormError(apiErrorMessage(error));
      setWriteState(error.outcomeUnknown ? { phase: 'uncertain', snapshot: { mode: editing ? 'edit' : 'create', id: editing?.id, payload: body } } : READY_WRITE);
      expireSession(error);
    }
  }

  async function checkWriteResult() {
    if (writeState.phase !== 'uncertain') return;
    const current = writeState;
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setWriteState({ phase: 'checking', snapshot: current.snapshot });
    try {
      const rows = await adminApi.promotions.listAll({}, { signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      const saved = current.snapshot.mode === 'create'
        ? rows.find((row) => row.code === current.snapshot.payload.promoCode) ?? null
        : rows.find((row) => row.id === current.snapshot.id) ?? null;
      if (saved) {
        setPromotions(rows);
        finishWrite(saved);
        return;
      }
      setWriteState({ phase: 'ready', snapshot: current.snapshot });
      setFormError(t('promotions.checkMissing'));
      refresh();
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setWriteState({ phase: 'uncertain', snapshot: current.snapshot });
      setFormError(apiErrorMessage(error));
      expireSession(error);
    }
  }

  async function changeStatus() {
    if (patching || !statusTarget) return;
    const epoch = generation.current;
    const target = statusTarget;
    setPatching(true);
    setStatusError('');
    try {
      const saved = await adminApi.promotions.update(target.id, { isActive: target.nextActive });
      if (epoch !== generation.current) return;
      listRequest.current += 1;
      listController.current?.abort();
      setLoading(false);
      setPromotions((previous) => previous.map((entry) => entry.id === target.id ? saved : entry));
      setStatusTarget(null);
      pushToast(t(saved.isActive ? 'promotions.toastActivated' : 'promotions.toastDeactivated', { code: saved.code }));
    } catch (error) {
      if (epoch !== generation.current) return;
      setStatusError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current) setPatching(false);
    }
  }

  function openStatus(row, nextActive) {
    setStatusTarget({ id: row.id, code: row.code, nextActive });
  }

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return promotions.filter((promotion) => (!statusFilter || promotion.status === statusFilter)
      && (!branchFilter || (promotion.branch ? promotion.branch.id === branchFilter : branchFilter === 'global'))
      && [promotion.code, promotion.title].some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [promotions, search, statusFilter, branchFilter]);

  const dateTime = (value) => formatDateTime(value, locale);

  const columns = [
    { key: 'title', label: t('promotions.colPromotion'), sortable: true, sortKey: 'title', render: (row) => <div><div style={{ fontWeight: 600 }}>{row.title}</div><div className="meta-row"><span className="mono-code">{row.code}</span></div></div> },
    { key: 'discountValue', label: t('promotions.colDiscount'), sortable: true, sortKey: 'discountValue', render: (row) => <span className="tabular-nums" style={{ fontWeight: 600 }}>{row.discountType === 'PERCENT' ? `${trimNumber(row.discountValue)}%` : formatCurrency(row.discountValue)}</span> },
    { key: 'window', label: t('promotions.colWindow'), render: (row) => <div className="tabular-nums"><div>{dateTime(row.startsAt)}</div><div className="meta-row">{row.expiresAt ? `→ ${dateTime(row.expiresAt)}` : '→ —'}</div></div> },
    { key: 'branch', label: t('promotions.colBranchScope'), render: (row) => row.branch ? <div><div style={{ fontWeight: 500 }}>{row.branch.name}</div><div className="meta-row"><span className="mono-code">{row.branch.code}</span></div></div> : <span>{t('promotions.allBranchesSystem')}</span> },
    { key: 'redeemedCount', label: t('promotions.colRedemptions'), align: 'right', sortable: true, sortKey: 'redeemedCount', render: (row) => <span className="tabular-nums">{row.redeemedCount} / {row.maxUses ?? '—'}</span> },
    { key: 'status', label: t('common.status'), sortable: true, sortKey: 'status', render: (row) => <StatusBadge status={row.status} /> },
  ];

  if (!canReadPromotions) return <p role="alert">{t('promotions.noPermission')}</p>;

  return <div ref={bindPromotionsPage}>
    <PageHeader title={t('promotions.title')} subtitle={t('promotions.subtitle')} actions={<>
      <Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}</Button>
      {canWritePromotions ? <Button variant="primary" onClick={openCreate}><Plus size={16} aria-hidden="true" /><span>{t('promotions.createBtn')}</span></Button> : null}
    </>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder={t('promotions.searchPlaceholder')} isLoading={loading} errorMessage={listError} onRetry={refresh} filters={<>
      <select className="data-table-filter-select" aria-label={t('promotions.filterStatusAria')} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="">{t('common.allStatuses')}</option>
        <option value="ACTIVE">{tStatus('ACTIVE')}</option>
        <option value="SCHEDULED">{tStatus('SCHEDULED')}</option>
        <option value="EXPIRED">{tStatus('EXPIRED')}</option>
        <option value="INACTIVE">{tStatus('INACTIVE')}</option>
      </select>
      {hasPermission('branch.view') ? <select className="data-table-filter-select" aria-label={t('promotions.filterBranchAria')} value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}>
        <option value="">{t('common.allBranches')}</option>
        {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        <option value="global">{t('promotions.allBranchesSystem')}</option>
      </select> : null}
    </>} emptyAction={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setStatusFilter(''); setBranchFilter(''); }}>{t('common.resetFilters')}</Button>} renderActions={canWritePromotions ? (row) => [
      { key: 'edit', label: t('promotions.editAction'), icon: Edit2, onClick: () => openEdit(row) },
      ...(row.isActive ? [{ key: 'deactivate', label: t('promotions.deactivateAction'), icon: Ban, danger: true, onClick: () => openStatus(row, false) }] : []),
      ...(!row.isActive ? [{ key: 'activate', label: t('promotions.activateAction'), icon: CheckCircle2, onClick: () => openStatus(row, true) }] : []),
    ] : undefined} />
    <Modal isOpen={formOpen} onClose={closeForm} title={editing ? t('promotions.editModalTitle', { code: editing.code }) : t('promotions.createModalTitle')} subtitle={t('promotions.formSubtitle')} footer={<>
      <Button variant="secondary" onClick={closeForm} disabled={writeState.phase !== 'ready'}>{t('common.cancel')}</Button>
      {['uncertain', 'checking'].includes(writeState.phase) ? <Button variant="primary" onClick={checkWriteResult} disabled={writeState.phase === 'checking'}>{writeState.phase === 'checking' ? t('common.checking') : t('common.checkResult')}</Button> : <Button variant="primary" type="submit" form="promotion-form" disabled={writeState.phase !== 'ready' || branchError !== ''}>{writeState.phase === 'saving' ? t('common.saving') : writeState.snapshot ? t('common.retrySave') : editing ? t('common.saveChanges') : t('promotions.launchBtn')}</Button>}
    </>}>
      <form id="promotion-form" onSubmit={handleFormSubmit} noValidate>
        {formError ? <div className="form-error" role="alert">{formError}</div> : null}
        {branchError ? <div role="alert"><p className="form-error">{branchError}</p><Button variant="secondary" size="sm" onClick={refreshBranches}>{t('promotions.retryBranches')}</Button></div> : null}
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="promotion-code" className="form-label">{t('promotions.codeLabel')} <span className="form-required">*</span></label>
            <input id="promotion-code" className={`form-input mono-code ${formErrors.promoCode ? 'form-input--error' : ''}`.trim()} value={formValues.promoCode} onChange={(event) => setFormValues({ ...formValues, promoCode: event.target.value.toUpperCase() })} maxLength={40} placeholder="MARUMO20" disabled={Boolean(editing)} />
            {formErrors.promoCode ? <span className="form-error">{formErrors.promoCode}</span> : null}
            <span className="form-hint">{editing ? t('promotions.codeHintEdit') : t('promotions.codeHintNew')}</span>
          </div>
          <div className="form-field">
            <label htmlFor="promotion-title" className="form-label">{t('promotions.titleLabel')} <span className="form-required">*</span></label>
            <input id="promotion-title" className={`form-input ${formErrors.title ? 'form-input--error' : ''}`.trim()} value={formValues.title} onChange={(event) => setFormValues({ ...formValues, title: event.target.value })} maxLength={150} placeholder={t('promotions.titlePlaceholder')} />
            {formErrors.title ? <span className="form-error">{formErrors.title}</span> : null}
          </div>
          <div className="form-field form-field--full">
            <label htmlFor="promotion-description" className="form-label">{t('common.description')}</label>
            <textarea id="promotion-description" className={`form-input ${formErrors.description ? 'form-input--error' : ''}`.trim()} value={formValues.description} onChange={(event) => setFormValues({ ...formValues, description: event.target.value })} maxLength={1000} rows={3} placeholder={t('promotions.descPlaceholder')} />
            {formErrors.description ? <span className="form-error">{formErrors.description}</span> : null}
          </div>
          <div className="form-field form-field--full">
            <label htmlFor="promotion-image" className="form-label">{t('promotions.imageUrlLabel')}</label>
            <input id="promotion-image" className={`form-input ${formErrors.imageUrl ? 'form-input--error' : ''}`.trim()} value={formValues.imageUrl} onChange={(event) => setFormValues({ ...formValues, imageUrl: event.target.value })} maxLength={500} placeholder="https://..." />
            {formErrors.imageUrl ? <span className="form-error">{formErrors.imageUrl}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="promotion-discount-type" className="form-label">{t('promotions.discountTypeLabel')}</label>
            <select id="promotion-discount-type" className="form-select" value={formValues.discountType} onChange={(event) => setFormValues({ ...formValues, discountType: event.target.value })}>
              <option value="PERCENT">{t('promotions.discountPercent')}</option>
              <option value="AMOUNT">{t('promotions.discountAmount')}</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="promotion-discount-value" className="form-label">{t('promotions.discountValueLabel')} <span className="form-required">*</span></label>
            <input id="promotion-discount-value" type="number" step="0.01" min="0" className={`form-input ${formErrors.discountValue ? 'form-input--error' : ''}`.trim()} value={formValues.discountValue} onChange={(event) => setFormValues({ ...formValues, discountValue: event.target.value })} />
            {formErrors.discountValue ? <span className="form-error">{formErrors.discountValue}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="promotion-max-discount" className="form-label">{t('promotions.maxDiscountLabel')}</label>
            <input id="promotion-max-discount" type="number" step="0.01" min="0" className={`form-input ${formErrors.maxDiscountAmount ? 'form-input--error' : ''}`.trim()} value={formValues.maxDiscountAmount} onChange={(event) => setFormValues({ ...formValues, maxDiscountAmount: event.target.value })} />
            {formErrors.maxDiscountAmount ? <span className="form-error">{formErrors.maxDiscountAmount}</span> : null}
            <span className="form-hint">{t('promotions.maxDiscountHint')}</span>
          </div>
          <div className="form-field">
            <label htmlFor="promotion-min-order" className="form-label">{t('promotions.minOrderLabel')}</label>
            <input id="promotion-min-order" type="number" step="1" min="0" className={`form-input ${formErrors.minOrderAmount ? 'form-input--error' : ''}`.trim()} value={formValues.minOrderAmount} onChange={(event) => setFormValues({ ...formValues, minOrderAmount: event.target.value })} />
            {formErrors.minOrderAmount ? <span className="form-error">{formErrors.minOrderAmount}</span> : null}
            <span className="form-hint">{t('promotions.minOrderHint')}</span>
          </div>
          <div className="form-field">
            <label htmlFor="promotion-max-uses" className="form-label">{t('promotions.maxUsesLabel')}</label>
            <input id="promotion-max-uses" type="number" step="1" min="1" className={`form-input ${formErrors.maxUses ? 'form-input--error' : ''}`.trim()} value={formValues.maxUses} onChange={(event) => setFormValues({ ...formValues, maxUses: event.target.value })} />
            {formErrors.maxUses ? <span className="form-error">{formErrors.maxUses}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="promotion-max-uses-per-user" className="form-label">{t('promotions.maxUsesPerUserLabel')}</label>
            <input id="promotion-max-uses-per-user" type="number" step="1" min="1" className={`form-input ${formErrors.maxUsesPerUser ? 'form-input--error' : ''}`.trim()} value={formValues.maxUsesPerUser} onChange={(event) => setFormValues({ ...formValues, maxUsesPerUser: event.target.value })} />
            {formErrors.maxUsesPerUser ? <span className="form-error">{formErrors.maxUsesPerUser}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="promotion-branch" className="form-label">{t('promotions.branchScopeLabel')}</label>
            <select id="promotion-branch" className="form-select" value={formValues.branchId} onChange={(event) => setFormValues({ ...formValues, branchId: event.target.value })} disabled={!hasPermission('branch.view')}>
              <option value="">{t('promotions.allBranchesSystem')}</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name} ({branch.code})</option>)}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="promotion-starts-at" className="form-label">{t('promotions.startsAtLabel')}</label>
            <input id="promotion-starts-at" type="datetime-local" className={`form-input ${formErrors.startsAt ? 'form-input--error' : ''}`.trim()} value={formValues.startsAt} onChange={(event) => setFormValues({ ...formValues, startsAt: event.target.value })} />
            {formErrors.startsAt ? <span className="form-error">{formErrors.startsAt}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="promotion-expires-at" className="form-label">{t('promotions.expiresAtLabel')}</label>
            <input id="promotion-expires-at" type="datetime-local" className={`form-input ${formErrors.expiresAt ? 'form-input--error' : ''}`.trim()} value={formValues.expiresAt} onChange={(event) => setFormValues({ ...formValues, expiresAt: event.target.value })} />
            {formErrors.expiresAt ? <span className="form-error">{formErrors.expiresAt}</span> : null}
          </div>
          <div className="form-field form-field--full">
            <label className="promo-check-item">
              <input type="checkbox" checked={formValues.isActive} onChange={(event) => setFormValues({ ...formValues, isActive: event.target.checked })} />
              <span>{t('promotions.isActiveLabel')}</span>
            </label>
          </div>
        </div>
      </form>
    </Modal>
    <Modal isOpen={Boolean(statusTarget)} onClose={() => { if (!patching) { setStatusTarget(null); setStatusError(''); } }} title={statusTarget?.nextActive ? t('promotions.activateModalTitle') : t('promotions.deactivateModalTitle')} subtitle={statusTarget ? statusTarget.code : ''} size="sm" footer={<>
      <Button variant="secondary" onClick={() => { setStatusTarget(null); setStatusError(''); }} disabled={patching}>{t('promotions.keepStatus')}</Button>
      <Button variant={statusTarget?.nextActive ? 'primary' : 'danger'} onClick={changeStatus} disabled={patching}>{patching ? t('common.saving') : statusError ? t('common.retry') : statusTarget?.nextActive ? t('promotions.activateAction') : t('promotions.deactivateAction')}</Button>
    </>}>
      {statusTarget?.nextActive ? <p>{t('promotions.activateDesc')}</p> : <p>{t('promotions.deactivateDesc')}</p>}
      {statusError ? <p className="form-error" role="alert">{statusError}</p> : null}
    </Modal>
  </div>;
}
