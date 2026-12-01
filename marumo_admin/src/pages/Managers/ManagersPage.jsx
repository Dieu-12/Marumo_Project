import { useCallback, useMemo, useRef, useState } from 'react';
import { Pause, Play, Plus, RefreshCw, ShieldOff } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatDateTime } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import './ManagersPage.css';

const STATUS_ACTION_KEYS = {
  SUSPENDED: 'managers.suspendAction',
  ACTIVE: 'managers.activateAction',
  REVOKED: 'managers.revokeAction',
};
const EMPTY_OPTIONS = { roles: [], branches: [] };
const EMPTY_FORM = { email: '', branchId: '', roleCode: '', startsAt: '', endsAt: '' };
const READY_WRITE = { phase: 'ready', snapshot: null };

function sortAssignments(rows) {
  return [...rows].sort((left, right) => {
    const leftId = BigInt(left.id);
    const rightId = BigInt(right.id);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
}

function toUtcIso(value) {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function validateCreateForm(values, t) {
  const errors = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) errors.email = t('managers.errEmail');
  if (!values.branchId) errors.branchId = t('managers.errBranch');
  if (!values.roleCode) errors.roleCode = t('managers.errRole');
  if (values.startsAt && values.endsAt) {
    const startsAt = new Date(values.startsAt);
    const endsAt = new Date(values.endsAt);
    if (Number.isFinite(startsAt.getTime()) && Number.isFinite(endsAt.getTime()) && endsAt.getTime() <= startsAt.getTime()) {
      errors.endsAt = t('managers.errEndsAt');
    }
  }
  return errors;
}

function buildCreatePayload(values) {
  const payload = { email: values.email.trim().toLowerCase(), branchId: values.branchId, roleCode: values.roleCode };
  const startsAt = values.startsAt ? toUtcIso(values.startsAt) : null;
  const endsAt = values.endsAt ? toUtcIso(values.endsAt) : null;
  if (startsAt) payload.startsAt = startsAt;
  if (endsAt) payload.endsAt = endsAt;
  return payload;
}

function matchesCreateSnapshot(assignment, payload) {
  if (assignment.status !== 'ACTIVE') return false;
  if (assignment.user.email !== payload.email.toLowerCase() || assignment.branch.id !== payload.branchId || assignment.roleCode !== payload.roleCode) return false;
  if (payload.startsAt && assignment.startsAt.slice(0, 19) !== payload.startsAt.slice(0, 19)) return false;
  if (payload.endsAt && (assignment.endsAt === null || assignment.endsAt.slice(0, 19) !== payload.endsAt.slice(0, 19))) return false;
  return true;
}

function findCreatedAssignment(rows, payload) {
  const matches = rows.filter((assignment) => matchesCreateSnapshot(assignment, payload));
  return matches.sort((left, right) => right.assignedAt.localeCompare(left.assignedAt))[0] ?? null;
}

export function ManagersPage() {
  const { session, canReadManagers, canUpdateManagers, expireSession, pushToast } = useAdminStore();
  const { locale, t, tRole, tStatus } = useLocale();
  const [assignments, setAssignments] = useState([]);
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [createWrite, setCreateWrite] = useState(READY_WRITE);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [patching, setPatching] = useState(false);
  const generation = useRef(0);
  const listRequest = useRef(0);
  const optionsRequest = useRef(0);
  const listController = useRef(null);
  const optionsController = useRef(null);

  const refresh = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setLoading(true);
    setListError('');
    try {
      const rows = await adminApi.staff.listAll({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      setAssignments(rows);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setAssignments([]);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === listRequest.current) setLoading(false);
    }
  }, [expireSession]);

  const refreshOptions = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++optionsRequest.current;
    optionsController.current?.abort();
    const controller = new AbortController();
    optionsController.current = controller;
    setOptionsError('');
    try {
      const result = await adminApi.staff.options({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== optionsRequest.current) return;
      setOptions(result);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== optionsRequest.current) return;
      setOptions(EMPTY_OPTIONS);
      setOptionsError(apiErrorMessage(error));
      expireSession(error);
    }
  }, [expireSession]);

  const bindManagersPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setAssignments([]);
    setOptions(EMPTY_OPTIONS);
    setSearch('');
    setBranchFilter('');
    setRoleFilter('');
    setStatusFilter('');
    setCreateOpen(false);
    setForm(EMPTY_FORM);
    setFormErrors({});
    setFormError('');
    setCreateWrite(READY_WRITE);
    setStatusTarget(null);
    setStatusError('');
    setPatching(false);
    if (canReadManagers) {
      refresh();
      refreshOptions();
    }
    return () => {
      generation.current += 1;
      listController.current?.abort();
      optionsController.current?.abort();
    };
  }, [session, canReadManagers, refresh, refreshOptions]);

  function openCreate() {
    setForm({ ...EMPTY_FORM });
    setFormErrors({});
    setFormError('');
    setCreateWrite(READY_WRITE);
    setCreateOpen(true);
  }

  function closeCreate() {
    if (createWrite.phase !== 'ready') return;
    setCreateOpen(false);
    setCreateWrite(READY_WRITE);
  }

  function finishCreate(saved) {
    setAssignments((current) => sortAssignments([...current.filter((entry) => entry.id !== saved.id), saved]));
    setCreateWrite(READY_WRITE);
    setCreateOpen(false);
    setForm(EMPTY_FORM);
    pushToast(t('managers.toastCreated', { email: saved.user.email, branch: saved.branch.name }));
  }

  async function handleCreateSubmit(event) {
    event.preventDefault();
    if (createWrite.phase !== 'ready') return;
    const errors = validateCreateForm(form, t);
    if (Object.keys(errors).length) {
      setFormErrors(errors);
      return;
    }
    setFormErrors({});
    const payload = buildCreatePayload(form);
    const epoch = generation.current;
    setCreateWrite({ phase: 'saving', snapshot: { payload } });
    setFormError('');
    try {
      const saved = await adminApi.staff.create(payload);
      if (epoch !== generation.current) return;
      finishCreate(saved);
      refresh();
    } catch (error) {
      if (epoch !== generation.current) return;
      setFormError(apiErrorMessage(error));
      setCreateWrite(error.outcomeUnknown ? { phase: 'uncertain', snapshot: { payload } } : READY_WRITE);
      expireSession(error);
    }
  }

  async function checkCreateResult() {
    if (createWrite.phase !== 'uncertain') return;
    const { snapshot } = createWrite;
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setCreateWrite({ phase: 'checking', snapshot });
    try {
      const rows = await adminApi.staff.listAll({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      const saved = findCreatedAssignment(rows, snapshot.payload);
      if (saved) {
        setAssignments(rows);
        finishCreate(saved);
        return;
      }
      setCreateWrite({ phase: 'ready', snapshot });
      setFormError(t('managers.checkMissing'));
      refresh();
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setCreateWrite({ phase: 'uncertain', snapshot });
      setFormError(apiErrorMessage(error));
      expireSession(error);
    }
  }

  function openStatus(assignment, nextStatus) {
    setStatusTarget({ id: assignment.id, user: assignment.user, branch: assignment.branch, nextStatus });
    setStatusError('');
  }

  async function changeStatus() {
    if (patching || !statusTarget) return;
    const epoch = generation.current;
    const assignmentId = statusTarget.id;
    const nextStatus = statusTarget.nextStatus;
    setPatching(true);
    setStatusError('');
    try {
      const saved = await adminApi.staff.update(assignmentId, nextStatus);
      if (epoch !== generation.current) return;
      listRequest.current += 1;
      listController.current?.abort();
      setLoading(false);
      setAssignments((previous) => previous.map((entry) => entry.id === assignmentId ? saved : entry));
      setStatusTarget(null);
      pushToast(t('managers.toastUpdated', { email: saved.user.email, status: tStatus(saved.status) }));
    } catch (error) {
      if (epoch !== generation.current) return;
      setStatusError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current) setPatching(false);
    }
  }

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return assignments.filter((assignment) => (!branchFilter || assignment.branch.id === branchFilter)
      && (!roleFilter || assignment.roleCode === roleFilter)
      && (!statusFilter || assignment.status === statusFilter)
      && [assignment.user.name, assignment.user.email, assignment.user.phone, assignment.branch.name, assignment.branch.code]
        .some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [assignments, search, branchFilter, roleFilter, statusFilter]);

  const dateTime = (value) => formatDateTime(value, locale);

  const columns = [
    { key: 'user', label: t('managers.colUser'), render: (assignment) => <div><div style={{ fontWeight: 600 }}>{assignment.user.name}</div><div className="meta-row">{assignment.user.email}</div><div className="meta-row">{assignment.user.phone || '—'}</div></div> },
    { key: 'roleCode', label: t('managers.colRole'), sortable: true, sortKey: 'roleCode', render: (assignment) => tRole(assignment.roleCode, assignment.roleCode) },
    { key: 'branch', label: t('managers.colBranch'), render: (assignment) => <div className="manager-branch-cell"><div style={{ fontWeight: 500 }}>{assignment.branch.name}</div><div className="meta-row"><span className="mono-code">{assignment.branch.code}</span></div></div> },
    { key: 'status', label: t('common.status'), sortable: true, sortKey: 'status', render: (assignment) => <StatusBadge status={assignment.status} /> },
    { key: 'window', label: t('managers.colWindow'), render: (assignment) => <div><div className="tabular-nums">{dateTime(assignment.startsAt)}</div><div className="meta-row tabular-nums">{assignment.endsAt ? `→ ${dateTime(assignment.endsAt)}` : '→ —'}</div></div> },
    { key: 'assignedAt', label: t('managers.colAssigned'), sortable: true, sortKey: 'assignedAt', render: (assignment) => <span className="tabular-nums">{dateTime(assignment.assignedAt)}</span> },
  ];

  if (!canReadManagers) return <p role="alert">{t('managers.noPermission')}</p>;

  return <div ref={bindManagersPage}>
    <PageHeader title={t('managers.title')} subtitle={t('managers.subtitle')} actions={<>
      <Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}</Button>
      {canUpdateManagers ? <Button variant="primary" onClick={openCreate}><Plus size={16} aria-hidden="true" /><span>{t('managers.addAssignment')}</span></Button> : null}
    </>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder={t('managers.searchPlaceholder')} isLoading={loading} errorMessage={listError} onRetry={refresh} filters={<>
      <select className="data-table-filter-select" aria-label={t('managers.filterBranchAria')} value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}>
        <option value="">{t('common.allBranches')}</option>
        {options.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
      </select>
      <select className="data-table-filter-select" aria-label={t('managers.filterRoleAria')} value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}>
        <option value="">{t('managers.allRoles')}</option>
        {options.roles.map((role) => <option key={role.code} value={role.code}>{tRole(role.code, role.name)}</option>)}
      </select>
      <select className="data-table-filter-select" aria-label={t('managers.filterStatusAria')} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="">{t('common.allStatuses')}</option>
        <option value="ACTIVE">{tStatus('ACTIVE')}</option>
        <option value="SUSPENDED">{tStatus('SUSPENDED')}</option>
        <option value="REVOKED">{tStatus('REVOKED')}</option>
      </select>
    </>} emptyAction={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setBranchFilter(''); setRoleFilter(''); setStatusFilter(''); }}>{t('common.resetFilters')}</Button>} renderActions={canUpdateManagers ? (assignment) => [
      ...(assignment.status === 'ACTIVE' ? [{ key: 'suspend', label: t('managers.suspendAction'), icon: Pause, onClick: () => openStatus(assignment, 'SUSPENDED') }] : []),
      ...(assignment.status === 'SUSPENDED' ? [{ key: 'activate', label: t('managers.activateAction'), icon: Play, onClick: () => openStatus(assignment, 'ACTIVE') }] : []),
      ...(assignment.status !== 'REVOKED' ? [{ key: 'revoke', label: t('managers.revokeAction'), icon: ShieldOff, danger: true, onClick: () => openStatus(assignment, 'REVOKED') }] : []),
    ] : undefined} />
    <Modal isOpen={createOpen} onClose={closeCreate} title={t('managers.addAssignment')} subtitle={t('managers.createModalSubtitle')} footer={<>
      <Button variant="secondary" onClick={closeCreate} disabled={createWrite.phase !== 'ready'}>{t('common.cancel')}</Button>
      {['uncertain', 'checking'].includes(createWrite.phase) ? <Button variant="primary" onClick={checkCreateResult} disabled={createWrite.phase === 'checking'}>{createWrite.phase === 'checking' ? t('common.checking') : t('common.checkResult')}</Button> : <Button variant="primary" type="submit" form="assignment-form" disabled={createWrite.phase !== 'ready' || optionsError !== ''}>{createWrite.phase === 'saving' ? t('common.saving') : createWrite.snapshot ? t('common.retrySave') : t('managers.createBtn')}</Button>}
    </>}>
      <form id="assignment-form" onSubmit={handleCreateSubmit} noValidate>
        {formError ? <div className="form-error" role="alert">{formError}</div> : null}
        {optionsError ? <div role="alert"><p className="form-error">{optionsError}</p><Button variant="secondary" size="sm" onClick={refreshOptions}>{t('managers.retryOptions')}</Button></div> : null}
        <div className="form-grid">
          <div className="form-field form-field--full">
            <label htmlFor="assignment-email" className="form-label">{t('common.email')} <span className="form-required">*</span></label>
            <input id="assignment-email" type="email" className={`form-input ${formErrors.email ? 'form-input--error' : ''}`.trim()} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength={255} placeholder={t('managers.emailPlaceholder')} />
            {formErrors.email ? <span className="form-error">{formErrors.email}</span> : null}
            <span className="form-hint">{t('managers.emailHint')}</span>
          </div>
          <div className="form-field">
            <label htmlFor="assignment-branch" className="form-label">{t('managers.branchField')} <span className="form-required">*</span></label>
            <select id="assignment-branch" className={`form-select ${formErrors.branchId ? 'form-select--error' : ''}`.trim()} value={form.branchId} onChange={(event) => setForm({ ...form, branchId: event.target.value })}>
              <option value="">{t('managers.selectBranch')}</option>
              {options.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name} ({branch.code})</option>)}
            </select>
            {formErrors.branchId ? <span className="form-error">{formErrors.branchId}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="assignment-role" className="form-label">{t('managers.roleField')} <span className="form-required">*</span></label>
            <select id="assignment-role" className={`form-select ${formErrors.roleCode ? 'form-select--error' : ''}`.trim()} value={form.roleCode} onChange={(event) => setForm({ ...form, roleCode: event.target.value })}>
              <option value="">{t('managers.selectRole')}</option>
              {options.roles.map((role) => <option key={role.code} value={role.code}>{tRole(role.code, role.name)}</option>)}
            </select>
            {formErrors.roleCode ? <span className="form-error">{formErrors.roleCode}</span> : null}
          </div>
          <div className="form-field">
            <label htmlFor="assignment-starts-at" className="form-label">{t('managers.startsAtField')}</label>
            <input id="assignment-starts-at" type="datetime-local" className="form-input" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} />
            <span className="form-hint">{t('managers.startsAtHint')}</span>
          </div>
          <div className="form-field">
            <label htmlFor="assignment-ends-at" className="form-label">{t('managers.endsAtField')}</label>
            <input id="assignment-ends-at" type="datetime-local" className="form-input" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} />
            {formErrors.endsAt ? <span className="form-error">{formErrors.endsAt}</span> : null}
          </div>
        </div>
      </form>
    </Modal>
    <Modal isOpen={Boolean(statusTarget)} onClose={() => { if (!patching) { setStatusTarget(null); setStatusError(''); } }} title={statusTarget ? t(STATUS_ACTION_KEYS[statusTarget.nextStatus]) : ''} subtitle={statusTarget ? `${statusTarget.user.name} · ${statusTarget.user.email} · ${statusTarget.branch.name}` : ''} size="sm" footer={<>
      <Button variant="secondary" onClick={() => { setStatusTarget(null); setStatusError(''); }} disabled={patching}>{t('managers.keepAssignment')}</Button>
      <Button variant={statusTarget?.nextStatus === 'REVOKED' ? 'danger' : 'primary'} onClick={changeStatus} disabled={patching}>{patching ? t('common.saving') : statusError ? t('common.retry') : statusTarget ? t(STATUS_ACTION_KEYS[statusTarget.nextStatus]) : ''}</Button>
    </>}>
      {statusTarget?.nextStatus === 'SUSPENDED' ? <p>{t('managers.suspendDescription')}</p> : null}
      {statusTarget?.nextStatus === 'ACTIVE' ? <p>{t('managers.activateDescription')}</p> : null}
      {statusTarget?.nextStatus === 'REVOKED' ? <p>{t('managers.revokeDescription')}</p> : null}
      {statusError ? <p className="form-error" role="alert">{statusError}</p> : null}
    </Modal>
  </div>;
}
