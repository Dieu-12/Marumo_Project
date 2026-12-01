import { useCallback, useMemo, useRef, useState } from 'react';
import { Eye, UserCheck, UserX, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatDateTime } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';

export function UsersPage() {
  const { session, canReadUsers, canUpdateUsers, expireSession, pushToast } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [detail, setDetail] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [patching, setPatching] = useState(false);
  const generation = useRef(0);
  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const listController = useRef(null);
  const detailController = useRef(null);

  const refresh = useCallback(async () => {
    const epoch = generation.current;
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setLoading(true);
    setListError('');
    try {
      const rows = await adminApi.users.listAll({ signal: controller.signal });
      if (epoch !== generation.current || requestId !== listRequest.current) return;
      setUsers(rows);
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== listRequest.current) return;
      setUsers([]);
      setListError(apiErrorMessage(error));
      expireSession(error);
    } finally {
      if (epoch === generation.current && requestId === listRequest.current) setLoading(false);
    }
  }, [expireSession]);

  const bindUsersPage = useCallback((node) => {
    if (!node) return undefined;
    generation.current += 1;
    setUsers([]);
    setSearch('');
    setStatusFilter('');
    setDetail(null);
    setStatusTarget(null);
    setStatusError('');
    setPatching(false);
    if (canReadUsers) refresh();
    return () => {
      generation.current += 1;
      listController.current?.abort();
      detailController.current?.abort();
    };
  }, [session, canReadUsers, refresh]);

  async function openDetail(userId) {
    const epoch = generation.current;
    const requestId = ++detailRequest.current;
    detailController.current?.abort();
    const controller = new AbortController();
    detailController.current = controller;
    setDetail({ id: userId, loading: true, error: '', user: null });
    try {
      const user = await adminApi.users.get(userId, { signal: controller.signal });
      if (epoch !== generation.current || requestId !== detailRequest.current) return;
      setDetail({ id: userId, loading: false, error: '', user });
      setUsers((previous) => previous.map((entry) => entry.id === userId ? user : entry));
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current || requestId !== detailRequest.current) return;
      setDetail({ id: userId, loading: false, error: apiErrorMessage(error), user: null });
      expireSession(error);
    }
  }

  function closeDetail() {
    detailRequest.current += 1;
    detailController.current?.abort();
    setDetail(null);
  }

  function openStatus(user) {
    closeDetail();
    setStatusTarget(user);
    setStatusError('');
  }

  async function changeStatus() {
    if (patching || !statusTarget) return;
    const epoch = generation.current;
    const userId = statusTarget.id;
    const nextStatus = statusTarget.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED';
    setPatching(true);
    setStatusError('');
    try {
      const user = await adminApi.users.update(userId, nextStatus);
      if (epoch !== generation.current) return;
      listRequest.current += 1;
      detailRequest.current += 1;
      listController.current?.abort();
      detailController.current?.abort();
      setLoading(false);
      setUsers((previous) => previous.map((entry) => entry.id === userId ? user : entry));
      setStatusTarget(null);
      pushToast(t('users.toastStatusUpdated', { email: user.email }));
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
    return users.filter((user) => (!statusFilter || user.status === statusFilter) && [user.name, user.email, user.phone].some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [users, search, statusFilter]);

  const dateTime = (value) => formatDateTime(value, locale);

  const columns = [
    { key: 'name', label: t('users.colCustomer'), sortable: true, sortKey: 'name', render: (user) => <div><div style={{ fontWeight: 600 }}>{user.name}</div><div className="meta-row">{user.email}</div><div className="meta-row">{user.phone || '—'}</div></div> },
    { key: 'status', label: t('common.status'), sortable: true, sortKey: 'status', render: (user) => <StatusBadge status={user.status} /> },
    { key: 'createdAt', label: t('users.colRegistered'), sortable: true, sortKey: 'createdAt', render: (user) => <span className="tabular-nums">{dateTime(user.createdAt)}</span> },
    { key: 'lastLoginAt', label: t('users.colLastLogin'), sortable: true, sortKey: 'lastLoginAt', render: (user) => <span className="tabular-nums">{dateTime(user.lastLoginAt)}</span> },
    { key: 'emailVerifiedAt', label: t('users.colVerified'), sortable: true, sortKey: 'emailVerifiedAt', render: (user) => <span className="tabular-nums">{dateTime(user.emailVerifiedAt)}</span> },
  ];
  const detailUser = detail?.user;

  if (!canReadUsers) return <p role="alert">{t('users.noPermission')}</p>;

  return <div ref={bindUsersPage}>
    <PageHeader title={t('users.title')} subtitle={t('users.subtitle')} actions={<Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}</Button>} />
    <DataTable columns={columns} data={filtered} searchQuery={search} onSearchChange={setSearch} searchPlaceholder={t('users.searchPlaceholder')} isLoading={loading} errorMessage={listError} onRetry={refresh} filters={
      <select className="data-table-filter-select" aria-label={t('users.filterStatusAria')} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="">{t('common.allStatuses')}</option>
        <option value="PENDING">{tStatus('PENDING')}</option>
        <option value="ACTIVE">{tStatus('ACTIVE')}</option>
        <option value="DISABLED">{tStatus('DISABLED')}</option>
      </select>
    } emptyAction={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setStatusFilter(''); }}>{t('common.resetFilters')}</Button>} renderActions={(row) => [
      { key: 'details', label: t('users.customerDetails'), icon: Eye, onClick: () => openDetail(row.id) },
      ...(canUpdateUsers && row.status !== 'DISABLED' ? [{ key: 'deactivate', label: t('users.deactivateAccount'), icon: UserX, danger: true, onClick: () => openStatus(row) }] : []),
      ...(canUpdateUsers && row.status === 'DISABLED' ? [{ key: 'activate', label: t('users.activateAccount'), icon: UserCheck, onClick: () => openStatus(row) }] : []),
    ]} />
    <Modal isOpen={Boolean(detail)} onClose={closeDetail} title={detailUser ? detailUser.name : t('users.customerDetails')} subtitle={detailUser ? `${tStatus(detailUser.status)} · ${detailUser.email}` : ''} footer={<><Button variant="secondary" onClick={closeDetail}>{t('common.close')}</Button>{detailUser && canUpdateUsers && detailUser.status !== 'DISABLED' ? <Button variant="danger" onClick={() => openStatus(detailUser)}>{t('users.deactivateAccount')}</Button> : null}{detailUser && canUpdateUsers && detailUser.status === 'DISABLED' ? <Button variant="primary" onClick={() => openStatus(detailUser)}>{t('users.activateAccount')}</Button> : null}</>}>
      {detail?.loading ? <p role="status">{t('users.loadingDetail')}</p> : null}
      {detail?.error ? <div role="alert"><p className="form-error">{detail.error}</p><Button variant="secondary" onClick={() => openDetail(detail.id)}>{t('bookings.retryDetails')}</Button></div> : null}
      {detailUser ? <>
        <div style={{ marginBottom: 16 }}><StatusBadge status={detailUser.status} /></div>
        <div className="detail-kv-grid">
          <div className="detail-kv"><span className="detail-kv-label">{t('common.email')}</span><span className="detail-kv-value">{detailUser.email}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('common.phone')}</span><span className="detail-kv-value">{detailUser.phone || '—'}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('users.colRegistered')}</span><span className="detail-kv-value">{dateTime(detailUser.createdAt)}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('users.emailVerified')}</span><span className="detail-kv-value">{dateTime(detailUser.emailVerifiedAt)}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('users.colLastLogin')}</span><span className="detail-kv-value">{dateTime(detailUser.lastLoginAt)}</span></div>
          <div className="detail-kv"><span className="detail-kv-label">{t('users.loginLockUntil')}</span><span className="detail-kv-value">{dateTime(detailUser.lockedUntil)}</span></div>
        </div>
      </> : null}
    </Modal>
    <Modal isOpen={Boolean(statusTarget)} onClose={() => { if (!patching) { setStatusTarget(null); setStatusError(''); } }} title={statusTarget?.status === 'DISABLED' ? t('users.activateModalTitle') : t('users.deactivateModalTitle')} subtitle={statusTarget ? `${statusTarget.name} · ${statusTarget.email}` : ''} size="sm" footer={<><Button variant="secondary" onClick={() => { setStatusTarget(null); setStatusError(''); }} disabled={patching}>{t('users.keepAccount')}</Button><Button variant={statusTarget?.status === 'DISABLED' ? 'primary' : 'danger'} onClick={changeStatus} disabled={patching}>{patching ? t('common.saving') : statusError ? t('common.retry') : statusTarget?.status === 'DISABLED' ? t('users.activateAccount') : t('users.deactivateAccount')}</Button></>}>
      {statusTarget?.status === 'DISABLED' ? <p>{t('users.activateDescription')}</p> : <p>{t('users.deactivateDescription')}</p>}
      {statusError ? <p className="form-error" role="alert">{statusError}</p> : null}
    </Modal>
  </div>;
}
