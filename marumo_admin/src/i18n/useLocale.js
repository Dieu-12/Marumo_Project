import { useCallback, useSyncExternalStore } from 'react';
import { adminLocaleStore } from '../utils/adminLocaleStore.js';
import { translate, translateRole, translateStatus } from './translations.js';

export function useLocale() {
  const locale = useSyncExternalStore(
    adminLocaleStore.subscribe,
    adminLocaleStore.getSnapshot,
    adminLocaleStore.getSnapshot
  );

  const t = useCallback(
    (key, params) => translate(key, params, locale),
    [locale]
  );

  const tStatus = useCallback(
    (status) => translateStatus(status, locale),
    [locale]
  );

  const tRole = useCallback(
    (roleCode, fallbackName = '') => translateRole(roleCode, fallbackName, locale),
    [locale]
  );

  const setLocale = useCallback((nextLocale) => {
    adminLocaleStore.set(nextLocale);
  }, []);

  const toggleLocale = useCallback(() => {
    adminLocaleStore.toggle();
  }, []);

  const bindDocumentLocale = useCallback((node) => {
    if (!node) return undefined;
    const doc = node.ownerDocument;
    if (doc?.documentElement) {
      doc.documentElement.lang = locale;
    }
    if (doc) {
      doc.title = translate('app.documentTitle', {}, locale);
    }
    return undefined;
  }, [locale]);

  return {
    locale,
    setLocale,
    toggleLocale,
    t,
    tStatus,
    tRole,
    bindDocumentLocale,
  };
}
