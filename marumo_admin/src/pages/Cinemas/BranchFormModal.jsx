import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { useLocale } from '../../i18n/useLocale.js';

export function BranchFormModal({
  isOpen,
  editingBranch,
  branchForm,
  setBranchForm,
  branchFormError,
  branchWrite,
  onClose,
  onSubmit,
  onCheckResult,
}) {
  const { t, tStatus } = useLocale();
  const locked = branchWrite.phase !== 'ready' || Boolean(branchWrite.snapshot);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingBranch ? t('cinemas.editBranchTitle', { name: editingBranch.name }) : t('cinemas.createBranchTitle')}
      subtitle={t('cinemas.branchFormSubtitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={branchWrite.phase !== 'ready'}>
            {t('common.cancel')}
          </Button>
          {['uncertain', 'checking'].includes(branchWrite.phase) ? (
            <Button variant="primary" onClick={onCheckResult} disabled={branchWrite.phase === 'checking'}>
              {branchWrite.phase === 'checking' ? t('common.checking') : t('common.checkResult')}
            </Button>
          ) : (
            <Button variant="primary" type="submit" form="branch-form" disabled={branchWrite.phase !== 'ready'}>
              {branchWrite.phase === 'saving'
                ? t('common.saving')
                : branchWrite.snapshot
                  ? t('common.retrySave')
                  : editingBranch
                    ? t('common.saveChanges')
                    : t('cinemas.createBranchBtn')}
            </Button>
          )}
        </>
      }
    >
      <form id="branch-form" onSubmit={onSubmit}>
        {branchFormError ? <div className="cinema-form-error" role="alert">{branchFormError}</div> : null}
        <fieldset className="form-grid cinema-form-fields" disabled={locked}>
          {!editingBranch ? (
            <div className="form-field">
              <label htmlFor="branch-code" className="form-label">{t('cinemas.branchCode')}</label>
              <input
                id="branch-code"
                className="form-input"
                value={branchForm.code}
                onChange={(event) => setBranchForm({ ...branchForm, code: event.target.value.toUpperCase() })}
                maxLength={20}
                pattern="[A-Z0-9][A-Z0-9_\-]*"
                required
              />
            </div>
          ) : null}
          <div className="form-field">
            <label htmlFor="branch-name" className="form-label">{t('cinemas.branchName')}</label>
            <input
              id="branch-name"
              className="form-input"
              value={branchForm.name}
              onChange={(event) => setBranchForm({ ...branchForm, name: event.target.value })}
              maxLength={150}
              required
            />
          </div>
          <div className="form-field">
            <label htmlFor="branch-phone" className="form-label">{t('common.phone')}</label>
            <input
              id="branch-phone"
              className="form-input"
              value={branchForm.phone}
              onChange={(event) => setBranchForm({ ...branchForm, phone: event.target.value })}
              maxLength={20}
              pattern="[+0-9\(\). \-]*"
            />
          </div>
          <div className="form-field">
            <label htmlFor="branch-email" className="form-label">{t('common.email')}</label>
            <input
              id="branch-email"
              type="email"
              className="form-input"
              value={branchForm.email}
              onChange={(event) => setBranchForm({ ...branchForm, email: event.target.value })}
              maxLength={255}
            />
          </div>
          <div className="form-field">
            <label htmlFor="branch-status" className="form-label">{t('common.status')}</label>
            <select
              id="branch-status"
              className="form-select"
              value={branchForm.status}
              onChange={(event) => setBranchForm({ ...branchForm, status: event.target.value })}
            >
              <option value="ACTIVE">{tStatus('ACTIVE')}</option>
              <option value="INACTIVE">{tStatus('INACTIVE')}</option>
              <option value="CLOSED">{tStatus('CLOSED')}</option>
            </select>
          </div>
          <div className="form-field form-field--full">
            <label htmlFor="branch-description" className="form-label">{t('common.description')}</label>
            <textarea
              id="branch-description"
              className="form-input cinema-textarea"
              value={branchForm.description}
              onChange={(event) => setBranchForm({ ...branchForm, description: event.target.value })}
              maxLength={1000}
              rows={4}
            />
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
