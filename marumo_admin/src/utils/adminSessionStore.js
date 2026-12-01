import { translate } from '../i18n/translations.js';
import { adminApi, apiErrorMessage } from './adminApi.js';

let snapshot = { status: 'loading', session: null, error: '', errorObject: null };
const listeners = new Set();
let requestToken = 0;
let authMutation = false;
let restoreRequest = null;

function publish(next) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

async function restore() {
  if (authMutation) return;
  if (restoreRequest) return restoreRequest.promise;
  const token = ++requestToken;
  const controller = new AbortController();
  const pending = { controller, promise: null };
  restoreRequest = pending;
  publish({ status: 'loading', session: null, error: '', errorObject: null });
  pending.promise = (async () => {
    try {
      const session = await adminApi.auth.session({ signal: controller.signal });
      if (token !== requestToken) return;
      publish({ status: 'authenticated', session, error: '', errorObject: null });
    } catch (error) {
      if (token !== requestToken) return;
      if (error.status === 401) {
        publish({ status: 'anonymous', session: null, error: '', errorObject: null });
        return;
      }
      publish({ status: 'error', session: null, error: apiErrorMessage(error), errorObject: error });
    } finally {
      if (restoreRequest === pending) restoreRequest = null;
    }
  })();
  return pending.promise;
}

async function signIn(email, password) {
  if (authMutation) throw new Error(translate('auth.concurrentMutation'));
  authMutation = true;
  const token = ++requestToken;
  restoreRequest?.controller.abort();
  restoreRequest = null;
  try {
    const session = await adminApi.auth.login(email, password);
    if (token === requestToken) publish({ status: 'authenticated', session, error: '', errorObject: null });
    return session;
  } catch (error) {
    if (token === requestToken && (error.outcomeUnknown || snapshot.status === 'loading')) {
      const sessionFailure = new Error(translate('auth.loginUncertain'));
      sessionFailure.messageKey = 'auth.loginUncertain';
      publish({ status: 'error', session: null, error: sessionFailure.message, errorObject: sessionFailure });
    }
    throw error;
  } finally {
    authMutation = false;
  }
}

async function signOut() {
  if (authMutation) throw new Error(translate('auth.concurrentMutation'));
  authMutation = true;
  const token = ++requestToken;
  restoreRequest?.controller.abort();
  restoreRequest = null;
  try {
    try {
      await adminApi.auth.logout();
    } catch (error) {
      if (error.status !== 401) {
        if (token === requestToken && (error.outcomeUnknown || snapshot.status === 'loading')) {
          const sessionFailure = new Error(translate('auth.logoutUncertain'));
          sessionFailure.messageKey = 'auth.logoutUncertain';
          publish({ status: 'error', session: null, error: sessionFailure.message, errorObject: sessionFailure });
        }
        throw error;
      }
    }
    if (token === requestToken) publish({ status: 'anonymous', session: null, error: '', errorObject: null });
  } finally {
    authMutation = false;
  }
}

function expire() {
  requestToken += 1;
  restoreRequest?.controller.abort();
  restoreRequest = null;
  publish({ status: 'anonymous', session: null, error: '', errorObject: null });
}

restore();

export const adminSessionStore = {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot() {
    return snapshot;
  },
  restore,
  signIn,
  signOut,
  expire,
};
