import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Edit2, Eye, Plus, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { formatNumber } from '../../utils/formatters.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { DataTable } from '../../components/tables/DataTable.jsx';
import { BranchFormModal } from './BranchFormModal.jsx';
import {
  EMPTY_BRANCH_FORM,
  READY_WRITE,
  changedFields,
  formatBranchPayload,
  matchesPayload,
  sortById,
  startRequest,
} from './cinemaFormHelpers.js';
import './CinemasPage.css';

export function CinemasPage() {
  const navigate = useNavigate();
  const { canCreateCinemaBranches, canManageCinemaBranch, expireSession, pushToast } = useAdminStore();
  const { locale, t, tStatus } = useLocale();
  const [branches, setBranches] = useState([]);
  const [branchStatus, setBranchStatus] = useState('loading');
  const [branchError, setBranchError] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [branchFormOpen, setBranchFormOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState(null);
  const [branchForm, setBranchForm] = useState(EMPTY_BRANCH_FORM);
  const [branchFormError, setBranchFormError] = useState('');
  const [branchWrite, setBranchWrite] = useState(READY_WRITE);
  const lifecycle = useRef(0);
  const requests = useRef({});

  const refreshBranches = useCallback(async () => {
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'branches');
    setBranchStatus('loading');
    setBranchError(null);
    try {
      const rows = await adminApi.branches.listAll({}, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranches(sortById(rows));
      setBranchStatus('ready');
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranchError(error);
      setBranchStatus('error');
      expireSession(error);
    }
  }, [expireSession]);

  const bindCinemaPage = useCallback((node) => {
    if (!node) return undefined;
    lifecycle.current += 1;
    refreshBranches();
    return () => {
      lifecycle.current += 1;
      Object.values(requests.current).forEach((controller) => controller.abort());
      requests.current = {};
    };
  }, [refreshBranches]);

  const cities = useMemo(() => ['ALL', ...new Set(branches.map((branch) => branch.city).filter(Boolean))], [branches]);
  const filteredBranches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return branches.filter((branch) => {
      if (statusFilter !== 'ALL' && branch.status !== statusFilter) return false;
      if (cityFilter !== 'ALL' && branch.city !== cityFilter) return false;
      return !query || [branch.name, branch.code, branch.city, branch.address, branch.phone]
        .some((value) => String(value || '').toLowerCase().includes(query));
    });
  }, [branches, search, statusFilter, cityFilter]);
  const activeCount = useMemo(() => branches.filter((branch) => branch.status === 'ACTIVE').length, [branches]);

  const openCreateBranch = () => {
    setEditingBranch(null);
    setBranchForm({ ...EMPTY_BRANCH_FORM });
    setBranchFormError('');
    setBranchWrite(READY_WRITE);
    setBranchFormOpen(true);
  };

  const openEditBranch = (branch) => {
    setEditingBranch(branch);
    setBranchForm({
      ...EMPTY_BRANCH_FORM,
      name: branch.name || '',
      phone: branch.phone || '',
      email: branch.email || '',
      description: branch.description || '',
      status: branch.status,
    });
    setBranchFormError('');
    setBranchWrite(READY_WRITE);
    setBranchFormOpen(true);
  };

  const closeBranchForm = () => {
    if (branchWrite.phase !== 'ready') return;
    setBranchFormOpen(false);
    setBranchWrite(READY_WRITE);
  };

  const finishBranchSave = (saved, snapshot) => {
    setBranches((current) => sortById([...current.filter((branch) => branch.id !== saved.id), saved]));
    setBranchWrite(READY_WRITE);
    setBranchFormOpen(false);
    pushToast(t(snapshot.operation === 'create' ? 'cinemas.toastBranchCreated' : 'cinemas.toastBranchUpdated'));
    refreshBranches();
  };

  const handleBranchSubmit = async (event) => {
    event.preventDefault();
    if (branchWrite.phase !== 'ready') return;
    const snapshot = branchWrite.snapshot || {
      operation: editingBranch ? 'update' : 'create',
      targetId: editingBranch?.id,
      payload: editingBranch ? changedFields(formatBranchPayload(branchForm, false), editingBranch) : formatBranchPayload(branchForm, true),
    };
    if (!Object.keys(snapshot.payload).length) {
      closeBranchForm();
      return;
    }
    const epoch = lifecycle.current;
    setBranchWrite({ phase: 'saving', snapshot });
    setBranchFormError('');
    try {
      const saved = snapshot.operation === 'create'
        ? await adminApi.branches.create(snapshot.payload)
        : await adminApi.branches.update(snapshot.targetId, snapshot.payload);
      if (epoch !== lifecycle.current) return;
      finishBranchSave(saved, snapshot);
    } catch (error) {
      if (epoch !== lifecycle.current) return;
      setBranchFormError(apiErrorMessage(error, locale));
      setBranchWrite(error.outcomeUnknown ? { phase: 'uncertain', snapshot } : READY_WRITE);
      expireSession(error);
    }
  };

  const checkBranchSave = async () => {
    if (branchWrite.phase !== 'uncertain') return;
    const { snapshot } = branchWrite;
    const epoch = lifecycle.current;
    const controller = startRequest(requests, 'branchCheck');
    setBranchWrite({ phase: 'checking', snapshot });
    try {
      const saved = snapshot.operation === 'create'
        ? (await adminApi.branches.listAll({}, { signal: controller.signal })).find((branch) => branch.code === snapshot.payload.code.toUpperCase())
        : await adminApi.branches.get(snapshot.targetId, { signal: controller.signal });
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      if (saved && matchesPayload(saved, snapshot.payload)) {
        finishBranchSave(saved, snapshot);
        return;
      }
      setBranchWrite({ phase: 'ready', snapshot });
      setBranchFormError(saved && snapshot.operation === 'create'
        ? t('cinemas.checkBranchDuplicate')
        : t('cinemas.checkBranchUnconfirmed'));
      refreshBranches();
    } catch (error) {
      if (controller.signal.aborted || epoch !== lifecycle.current) return;
      setBranchWrite(error.status === 404 ? READY_WRITE : { phase: 'uncertain', snapshot });
      setBranchFormError(apiErrorMessage(error, locale));
      expireSession(error);
    }
  };

  const branchColumns = [
    {
      key: 'name',
      label: t('cinemas.colBranch'),
      sortable: true,
      sortKey: 'name',
      render: (branch) => (
        <div>
          <Link to={`/cinemas/${branch.id}`} className="cinema-branch-link">
            {branch.name}
          </Link>
          <div className="cinema-row-meta">
            <span className="mono-code">{branch.code}</span>
            <span>{branch.city || '—'}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'address',
      label: t('cinemas.colLocation'),
      render: (branch) => <div><div>{branch.address || '—'}</div><div className="cinema-row-meta">{branch.phone || '—'}</div></div>,
    },
    {
      key: 'status',
      label: t('cinemas.colStatus'),
      sortable: true,
      sortKey: 'status',
      render: (branch) => <StatusBadge status={branch.status} />,
    },
  ];

  return (
    <div ref={bindCinemaPage}>
      <PageHeader
        title={t('cinemas.title')}
        subtitle={t('cinemas.subtitle')}
        actions={
          <>
            <Button variant="secondary" onClick={refreshBranches} disabled={branchStatus === 'loading'}>
              <RefreshCw size={15} aria-hidden="true" /> {t('common.refresh')}
            </Button>
            {canCreateCinemaBranches ? (
              <Button variant="primary" onClick={openCreateBranch}>
                <Plus size={16} aria-hidden="true" /><span>{t('cinemas.addBranch')}</span>
              </Button>
            ) : null}
          </>
        }
      />

      <div className="cinema-summary-strip">
        <div className="summary-tile">
          <span className="summary-tile-label">{t('cinemas.permittedBranches')}</span>
          <span className="summary-tile-value tabular-nums">{formatNumber(branches.length, locale)}</span>
        </div>
        <div className="summary-tile">
          <span className="summary-tile-label">{t('cinemas.activeBranches')}</span>
          <span className="summary-tile-value tabular-nums">{formatNumber(activeCount, locale)}</span>
        </div>
      </div>

      <DataTable
        columns={branchColumns}
        data={filteredBranches}
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder={t('cinemas.searchPlaceholder')}
        isLoading={branchStatus === 'loading'}
        errorMessage={branchStatus === 'error' ? apiErrorMessage(branchError, locale) : ''}
        onRetry={refreshBranches}
        filters={
          <>
            <select
              className="data-table-filter-select"
              aria-label={t('cinemas.filterCityAria')}
              value={cityFilter}
              onChange={(event) => setCityFilter(event.target.value)}
            >
              <option value="ALL">{t('cinemas.allCities')}</option>
              {cities.filter((city) => city !== 'ALL').map((city) => <option key={city} value={city}>{city}</option>)}
            </select>
            <select
              className="data-table-filter-select"
              aria-label={t('cinemas.filterStatusAria')}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="ALL">{t('common.allStatuses')}</option>
              <option value="ACTIVE">{tStatus('ACTIVE')}</option>
              <option value="INACTIVE">{tStatus('INACTIVE')}</option>
              <option value="CLOSED">{tStatus('CLOSED')}</option>
            </select>
          </>
        }
        emptyTitle={t('cinemas.emptyTitle')}
        emptyDescription={t('cinemas.emptyDescription')}
        renderActions={(branch) => [
          { key: 'view', label: t('cinemas.viewBranch'), icon: Eye, onClick: () => navigate(`/cinemas/${branch.id}`) },
          ...(canManageCinemaBranch(branch.id) ? [{ key: 'edit', label: t('cinemas.editBranch'), icon: Edit2, onClick: () => openEditBranch(branch) }] : []),
        ]}
      />

      <BranchFormModal
        isOpen={branchFormOpen}
        editingBranch={editingBranch}
        branchForm={branchForm}
        setBranchForm={setBranchForm}
        branchFormError={branchFormError}
        branchWrite={branchWrite}
        onClose={closeBranchForm}
        onSubmit={handleBranchSubmit}
        onCheckResult={checkBranchSave}
      />
    </div>
  );
}
