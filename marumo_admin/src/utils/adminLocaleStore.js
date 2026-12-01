const STORAGE_KEY = 'marumo_admin_locale';
const DEFAULT_LOCALE = 'en';

export function normalizeLocale(value) {
  return value === 'vi' ? 'vi' : 'en';
}

function readStoredLocale() {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_LOCALE;
    if (raw === 'en' || raw === 'vi') return raw;
    return normalizeLocale(JSON.parse(raw));
  } catch {
    return DEFAULT_LOCALE;
  }
}

let initialized = false;
let currentLocale = DEFAULT_LOCALE;
const listeners = new Set();

function getSnapshot() {
  if (!initialized) {
    currentLocale = readStoredLocale();
    initialized = true;
  }
  return currentLocale;
}

function publish() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  if (typeof window === 'undefined') {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
  const handleStorage = (event) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      currentLocale = readStoredLocale();
      initialized = true;
      publish();
    }
  };
  listeners.add(listener);
  window.addEventListener('storage', handleStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', handleStorage);
  };
}

function set(nextLocale) {
  const normalized = normalizeLocale(typeof nextLocale === 'function' ? nextLocale(getSnapshot()) : nextLocale);
  currentLocale = normalized;
  initialized = true;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
    }
  }
  publish();
  return normalized;
}

function toggle() {
  return set((previous) => (previous === 'en' ? 'vi' : 'en'));
}

export const adminLocaleStore = {
  subscribe,
  getSnapshot,
  set,
  toggle,
};
