import { useState } from 'react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';

export function MovieArchiveModal({ movie, onClose, onArchived }) {
  const { saveMovie, refreshMovies, expireSession, pushToast } = useAdminStore();
  const { t } = useLocale();
  const [target, setTarget] = useState(movie);
  const [saving, setSaving] = useState(false);
  const [pendingArchive, setPendingArchive] = useState(false);
  const [error, setError] = useState('');

  async function archive() {
    if (!target || saving || pendingArchive) return;
    setSaving(true);
    setError('');
    try {
      const updated = await saveMovie({ status: 'ARCHIVED' }, target.id);
      onArchived?.(updated);
      onClose();
    } catch (failure) {
      setError(apiErrorMessage(failure));
      if (failure.outcomeUnknown) setPendingArchive(true);
    } finally {
      setSaving(false);
    }
  }

  async function checkArchive() {
    if (!target || saving) return;
    setSaving(true);
    try {
      const { movie: latest } = await adminApi.movies.get(target.id);
      setPendingArchive(false);
      if (latest.status === 'ARCHIVED') {
        onArchived?.(latest);
        onClose();
        pushToast(t('movies.toastArchived'));
      } else {
        setTarget(latest);
        onArchived?.(latest);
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

  return (
    <Modal
      isOpen={Boolean(target)}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={t('movies.archiveMovie')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          {pendingArchive ? (
            <Button variant="secondary" onClick={checkArchive} disabled={saving}>
              {t('common.checkResult')}
            </Button>
          ) : (
            <Button variant="danger" onClick={archive} disabled={saving}>
              {saving ? t('common.saving') : t('movies.archiveMovie')}
            </Button>
          )}
        </>
      }
    >
      <p>{t('movies.archiveConfirm', { title: target?.title || '' })}</p>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </Modal>
  );
}
