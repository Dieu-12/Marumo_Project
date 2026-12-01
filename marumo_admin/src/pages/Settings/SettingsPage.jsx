import { useCallback, useRef, useState } from 'react';
import { Loader2, RotateCcw, Save } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import './SettingsPage.css';

const SETTING_FIELDS = [
  {
    key: 'BOOKING_HOLD_MINUTES',
    labelKey: 'settings.holdMinutes.label',
    descKey: 'settings.holdMinutes.desc',
    minimum: 1,
    maximum: 120,
  },
  {
    key: 'LOYALTY_EARN_VND_PER_POINT',
    labelKey: 'settings.loyaltyEarn.label',
    descKey: 'settings.loyaltyEarn.desc',
    minimum: 1,
    maximum: 2147483647,
  },
  {
    key: 'LOYALTY_REDEEM_VND_PER_POINT',
    labelKey: 'settings.loyaltyRedeem.label',
    descKey: 'settings.loyaltyRedeem.desc',
    minimum: 1,
    maximum: 2147483647,
  },
];

const READY_WRITE = { phase: 'ready', snapshot: null };

function valuesFromSettings(settings) {
  return Object.fromEntries(settings.map((setting) => [setting.key, String(setting.value)]));
}

function settingByKey(settings, key) {
  return settings?.find((setting) => setting.key === key) ?? null;
}

function matchesSettings(response, snapshot) {
  return response.branchId === snapshot.branchId && Object.entries(snapshot.settings).every(([key, value]) => {
    const setting = settingByKey(response.settings, key);
    if (value === null) return setting?.source === 'SYSTEM';
    return setting?.value === value && (snapshot.branchId === null || setting.source === 'BRANCH');
  });
}

export function SettingsPage() {
  const { canUpdateSettings, pushToast } = useAdminStore();
  const { t } = useLocale();
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState(null);
  const [settings, setSettings] = useState(null);
  const [formValues, setFormValues] = useState({});
  const [loading, setLoading] = useState(false);
  const [writeState, setWriteState] = useState(READY_WRITE);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const loadRef = useRef(false);
  const loadSequence = useRef(0);
  const controllerRef = useRef(null);
  const saving = writeState.phase === 'saving';
  const checking = writeState.phase === 'checking';
  const writeLocked = writeState.phase !== 'ready';

  const applySettings = useCallback((response) => {
    setBranchId(response.branchId);
    setSettings(response.settings);
    setFormValues(valuesFromSettings(response.settings));
  }, []);

  const loadSettings = useCallback(async (nextBranchId, fallbackBranchId) => {
    const sequence = loadSequence.current + 1;
    loadSequence.current = sequence;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setLoadError('');
    setSaveError('');
    try {
      const [options, response] = await Promise.all([
        adminApi.settings.options({ signal: controller.signal }),
        adminApi.settings.get(nextBranchId, { signal: controller.signal }),
      ]);
      if (sequence !== loadSequence.current) return;
      setBranches(options.branches);
      applySettings(response);
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      setBranchId(fallbackBranchId);
      setLoadError(apiErrorMessage(error));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [applySettings]);

  const pageRef = useCallback((node) => {
    if (node && !loadRef.current) {
      loadRef.current = true;
      void loadSettings(null, null);
    }
    if (!node) {
      loadRef.current = false;
      loadSequence.current += 1;
      controllerRef.current?.abort();
    }
  }, [loadSettings]);

  const handleScopeChange = (event) => {
    if (loading || writeLocked) return;
    const previousBranchId = branchId;
    const nextBranchId = event.target.value || null;
    setBranchId(nextBranchId);
    void loadSettings(nextBranchId, previousBranchId);
  };

  const handleValueChange = (key, value) => {
    setFormValues((previous) => ({ ...previous, [key]: value }));
    setSaveError('');
  };

  const parseFormValues = (keys) => {
    const parsed = {};
    for (const key of keys) {
      const definition = SETTING_FIELDS.find((field) => field.key === key);
      const label = definition ? t(definition.labelKey) : key;
      const rawValue = formValues[key];
      if (!definition || typeof rawValue !== 'string' || !/^[1-9][0-9]*$/.test(rawValue)) {
        throw new Error(t('settings.errWholeNumber', { label }));
      }
      const value = Number(rawValue);
      if (!Number.isSafeInteger(value) || value < definition.minimum || value > definition.maximum) {
        throw new Error(t('settings.errRange', { label, min: definition.minimum, max: definition.maximum }));
      }
      parsed[key] = value;
    }
    return parsed;
  };

  const save = async (nextSettings) => {
    if (!canUpdateSettings || writeLocked || loading || loadError) return;
    const sequence = loadSequence.current;
    const snapshot = { branchId, settings: nextSettings };
    setSaveError('');
    setWriteState({ phase: 'saving', snapshot });
    try {
      const response = await adminApi.settings.update(snapshot.branchId, snapshot.settings);
      if (sequence !== loadSequence.current) return;
      applySettings(response);
      setWriteState(READY_WRITE);
      pushToast(t('settings.toastSaved'));
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      setSaveError(apiErrorMessage(error));
      setWriteState(error.outcomeUnknown ? { phase: 'uncertain', snapshot } : READY_WRITE);
    }
  };

  const checkWriteResult = async () => {
    if (writeState.phase !== 'uncertain') return;
    const { snapshot } = writeState;
    const sequence = loadSequence.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setWriteState({ phase: 'checking', snapshot });
    setSaveError('');
    try {
      const response = await adminApi.settings.get(snapshot.branchId, { signal: controller.signal });
      if (controller.signal.aborted || sequence !== loadSequence.current) return;
      if (matchesSettings(response, snapshot)) {
        applySettings(response);
        setWriteState(READY_WRITE);
        pushToast(t('settings.toastConfirmed'));
        return;
      }
      setSettings(response.settings);
      setWriteState(READY_WRITE);
      setSaveError(t('settings.checkUnconfirmed'));
    } catch (error) {
      if (controller.signal.aborted || sequence !== loadSequence.current) return;
      setWriteState({ phase: 'uncertain', snapshot });
      setSaveError(apiErrorMessage(error));
    }
  };

  const handleSave = async (event) => {
    event.preventDefault();
    try {
      const keys = branchId === null
        ? SETTING_FIELDS.map((field) => field.key)
        : ['BOOKING_HOLD_MINUTES'];
      await save(parseFormValues(keys));
    } catch (error) {
      setSaveError(error.message);
    }
  };

  const clearBranchOverride = async () => {
    if (branchId === null || !canUpdateSettings || writeLocked || loading || loadError) return;
    await save({ BOOKING_HOLD_MINUTES: null });
  };

  const holdSetting = settingByKey(settings, 'BOOKING_HOLD_MINUTES');

  return (
    <div ref={pageRef}>
      <PageHeader
        title={t('settings.title')}
        subtitle={t('settings.subtitle')}
        actions={(
          <label className="settings-scope-field">
            <span>{t('settings.scope')}</span>
            <select className="form-select" value={branchId ?? ''} disabled={loading || writeLocked} onChange={handleScopeChange}>
              <option value="">{t('settings.systemWide')}</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
        )}
      />

      {loadError ? (
        <div className="settings-error" role="alert">
          <span>{loadError}</span>
          <Button variant="secondary" size="sm" onClick={() => loadSettings(branchId, branchId)} disabled={loading}>
            {t('common.retry')}
          </Button>
        </div>
      ) : null}
      {saveError ? <div className="settings-error" role="alert">{saveError}</div> : null}
      {loading && !settings ? (
        <div className="settings-loading" role="status"><Loader2 className="spin" size={20} aria-hidden="true" /> {t('settings.loadingSql')}</div>
      ) : null}

      {settings ? (
        <form className="settings-layout" onSubmit={handleSave} noValidate>
          <div className="settings-card">
            <div className="settings-fields">
              {SETTING_FIELDS.map((field) => {
                const branchReadOnly = branchId !== null && field.key !== 'BOOKING_HOLD_MINUTES';
                return (
                  <div className="settings-field" key={field.key}>
                    <label htmlFor={`setting-${field.key}`} className="form-label">{t(field.labelKey)}</label>
                    <p className="settings-description">{t(field.descKey)}</p>
                    <input
                      id={`setting-${field.key}`}
                      className="form-input"
                      type="number"
                      min={field.minimum}
                      max={field.maximum}
                      step="1"
                      inputMode="numeric"
                      value={formValues[field.key] ?? ''}
                      disabled={!canUpdateSettings || loading || writeLocked || branchReadOnly || Boolean(loadError)}
                      onChange={(event) => handleValueChange(field.key, event.target.value)}
                    />
                    {field.key === 'BOOKING_HOLD_MINUTES' && branchId !== null ? (
                      <div className="settings-source">
                        {holdSetting?.source === 'BRANCH'
                          ? t('settings.branchOverrideNote')
                          : t('settings.branchInheritedNote')}
                      </div>
                    ) : null}
                    {branchReadOnly ? <div className="settings-source">{t('settings.systemOnlyNote')}</div> : null}
                  </div>
                );
              })}
            </div>

            <div className="settings-actions-bar">
              {branchId !== null && holdSetting?.source === 'BRANCH' ? (
                <Button variant="secondary" onClick={clearBranchOverride} disabled={!canUpdateSettings || writeLocked || loading || Boolean(loadError)}>
                  <RotateCcw size={15} aria-hidden="true" />
                  <span>{t('settings.useSystemValue')}</span>
                </Button>
              ) : null}
              {writeState.phase === 'uncertain' || checking ? (
                <Button variant="primary" type="button" onClick={checkWriteResult} disabled={checking}>
                  {checking ? <Loader2 className="spin" size={15} aria-hidden="true" /> : null}
                  <span>{checking ? t('common.checking') : t('common.checkResult')}</span>
                </Button>
              ) : (
                <Button variant="primary" type="submit" disabled={!canUpdateSettings || writeLocked || loading || Boolean(loadError)}>
                  {saving ? <Loader2 className="spin" size={15} aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
                  <span>{saving ? t('common.saving') : t('settings.saveBtn')}</span>
                </Button>
              )}
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
}
