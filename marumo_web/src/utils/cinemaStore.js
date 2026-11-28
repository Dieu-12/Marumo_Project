import { httpJson, isHttpTimeout } from './httpClient.js';
import { toShowtimeView } from './catalogModel.js';

const PAGE_SIZE = 100;
const BRANCHES_PATH = '/catalog/branches';
const EMPTY_BRANCH_LIST = { status: 'idle', branches: [], error: null };
const EMPTY_DETAIL = { status: 'idle', branch: null, error: null, notFound: false };
const EMPTY_SCHEDULE = { status: 'idle', showtimes: [], error: null, notFound: false };
const EMPTY_STATE = { branches: EMPTY_BRANCH_LIST, details: {}, schedules: {} };
const TIMEOUT_ERROR = 'Máy chủ không phản hồi trong 15 giây. Vui lòng thử lại.';

function requestError(message, httpStatus, requestPath) {
  const error = new Error(message);
  error.httpStatus = httpStatus;
  error.requestPath = requestPath;
  return error;
}

async function requestJson(path, fetchImpl, signal) {
  const response = await httpJson(path, { fetchImpl, signal });
  if (!response.ok) {
    throw requestError(`Không thể tải dữ liệu rạp (mã ${response.status}).`, response.status, path);
  }
  return response.body;
}

function errorMessage(error, fallback) {
  if (error?.httpStatus) return error.message;
  return isHttpTimeout(error) ? TIMEOUT_ERROR : fallback;
}

function hasBranchShape(branch) {
  return branch && typeof branch === 'object' &&
    typeof branch.id === 'string' && /^[1-9][0-9]*$/.test(branch.id) &&
    typeof branch.code === 'string' && branch.code.length > 0 &&
    typeof branch.name === 'string' && branch.name.length > 0;
}

function hasShowtimeShape(showtime) {
  return showtime && typeof showtime === 'object' &&
    typeof showtime.id === 'string' && /^[1-9][0-9]*$/.test(showtime.id) &&
    typeof showtime.movieId === 'string' && /^[1-9][0-9]*$/.test(showtime.movieId) &&
    typeof showtime.startAt === 'string' && typeof showtime.endAt === 'string' &&
    typeof showtime.isBookable === 'boolean';
}

async function collectPages(path, key, fetchImpl, filters = {}) {
  const rows = [];
  const cursors = new Set();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const error = new Error(TIMEOUT_ERROR);
    error.name = 'HttpTimeoutError';
    error.timedOut = true;
    controller.abort(error);
  }, 15000);
  let after = null;
  try {
    do {
      const query = new URLSearchParams({ ...filters, limit: String(PAGE_SIZE) });
      if (after) query.set('after', after);
      const payload = await requestJson(`${path}?${query.toString()}`, fetchImpl, controller.signal);
      if (!Array.isArray(payload?.[key]) || !Object.hasOwn(payload, 'nextAfter')) {
        throw requestError('Phản hồi danh sách rạp không hợp lệ.');
      }
      const page = payload[key];
      rows.push(...page);
      const next = payload.nextAfter;
      if (next !== null && (
        typeof next !== 'string' || !/^[1-9][0-9]*$/.test(next) ||
        cursors.has(next) || (after && BigInt(next) <= BigInt(after))
      )) {
        throw requestError('Phân trang rạp không hợp lệ. Vui lòng tải lại.');
      }
      if (next) cursors.add(next);
      after = next;
    } while (after);
    return rows;
  } finally {
    clearTimeout(timer);
  }
}

export function createCinemaStore(fetchImpl) {
  let state = EMPTY_STATE;
  let branchesRequest = null;
  const detailRequests = new Map();
  const scheduleRequests = new Map();
  const listeners = new Set();

  const publish = (next) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  const scheduleKey = (code, date, days = 1) => days === 1 ? `${code}\u0000${date}` : `${code}\u0000${date}\u0000${days}`;
  const detailOf = (code) => state.details[code] ?? EMPTY_DETAIL;
  const scheduleOf = (code, date, days = 1) => state.schedules[scheduleKey(code, date, days)] ?? EMPTY_SCHEDULE;

  function loadBranches(force) {
    if (!force && state.branches.status === 'ready') return Promise.resolve(state.branches);
    if (branchesRequest) return branchesRequest;

    publish({ ...state, branches: { ...state.branches, status: 'loading', error: null } });
    branchesRequest = collectPages(BRANCHES_PATH, 'branches', fetchImpl)
      .then((branches) => {
        if (!branches.every(hasBranchShape)) throw requestError('Phản hồi danh sách rạp không hợp lệ.');
        publish({ ...state, branches: { status: 'ready', branches, error: null } });
      })
      .catch((error) => {
        publish({
          ...state,
          branches: {
            ...state.branches,
            status: 'error',
            error: errorMessage(error, 'Không thể tải danh sách rạp. Vui lòng thử lại.'),
          },
        });
      })
      .finally(() => {
        branchesRequest = null;
      });
    return branchesRequest;
  }

  function loadDetail(code, force) {
    const current = detailOf(code);
    if (!force && current.status === 'ready') return Promise.resolve(current);
    const pending = detailRequests.get(code);
    if (pending) return pending;

    const path = `${BRANCHES_PATH}/${encodeURIComponent(code)}`;
    publish({
      ...state,
      details: { ...state.details, [code]: { ...current, status: 'loading', error: null, notFound: false } },
    });

    const promise = requestJson(path, fetchImpl)
      .then((payload) => {
        if (!hasBranchShape(payload?.branch)) throw requestError('Phản hồi thông tin rạp không hợp lệ.');
        publish({
          ...state,
          details: { ...state.details, [code]: { status: 'ready', branch: payload.branch, error: null, notFound: false } },
        });
      })
      .catch((error) => {
        publish({
          ...state,
          details: {
            ...state.details,
            [code]: {
              ...detailOf(code),
              status: 'error',
              error: errorMessage(error, 'Không thể tải thông tin rạp. Vui lòng thử lại.'),
              notFound: error?.httpStatus === 404 && error?.requestPath === path,
            },
          },
        });
      })
      .finally(() => detailRequests.delete(code));
    detailRequests.set(code, promise);
    return promise;
  }

  function loadShowtimes(code, date, days, force) {
    const key = scheduleKey(code, date, days);
    const current = scheduleOf(code, date, days);
    if (!force && current.status === 'ready') return Promise.resolve(current);
    const pending = scheduleRequests.get(key);
    if (pending) return pending;

    const path = `${BRANCHES_PATH}/${encodeURIComponent(code)}/showtimes`;
    publish({
      ...state,
      schedules: { ...state.schedules, [key]: { ...current, status: 'loading', error: null, notFound: false } },
    });

    const promise = collectPages(path, 'showtimes', fetchImpl, { date, days: String(days) })
      .then((showtimes) => {
        if (!showtimes.every(hasShowtimeShape)) throw requestError('Phản hồi lịch chiếu không hợp lệ.');
        const mapped = showtimes.map((showtime) => toShowtimeView(showtime));
        publish({
          ...state,
          schedules: { ...state.schedules, [key]: { status: 'ready', showtimes: mapped, error: null, notFound: false } },
        });
      })
      .catch((error) => {
        publish({
          ...state,
          schedules: {
            ...state.schedules,
            [key]: {
              ...scheduleOf(code, date, days),
              status: 'error',
              error: errorMessage(error, 'Không thể tải lịch chiếu. Vui lòng thử lại.'),
              notFound: error?.httpStatus === 404,
            },
          },
        });
      })
      .finally(() => scheduleRequests.delete(key));
    scheduleRequests.set(key, promise);
    return promise;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return state;
    },
    ensureBranches() {
      return loadBranches(false);
    },
    reloadBranches() {
      return loadBranches(true);
    },
    ensureBranch(code) {
      return loadDetail(code, false);
    },
    reloadBranch(code) {
      return loadDetail(code, true);
    },
    ensureShowtimes(code, date, days = 1) {
      return loadShowtimes(code, date, days, false);
    },
    reloadShowtimes(code, date, days = 1) {
      return loadShowtimes(code, date, days, true);
    },
  };
}

export const cinemaStore = createCinemaStore();
