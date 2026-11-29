import { httpJson, isHttpTimeout } from './httpClient.js';

const PAGE_SIZE = 100;
const PROMOTIONS_PATH = '/catalog/promotions';
const TIMEOUT_ERROR = 'Máy chủ không phản hồi trong 15 giây. Vui lòng thử lại.';
const EMPTY_STATE = { status: 'idle', promotions: [], error: null };

function requestError(message, httpStatus, requestPath) {
  const error = new Error(message);
  error.httpStatus = httpStatus;
  error.requestPath = requestPath;
  return error;
}

function errorMessage(error, fallback) {
  if (error?.httpStatus) return error.message;
  return isHttpTimeout(error) ? TIMEOUT_ERROR : fallback;
}

function isBigintId(value) {
  return typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
}

function hasPromotionShape(promotion) {
  const validBranch = promotion.branch === null || (promotion.branch && typeof promotion.branch === 'object'
    && isBigintId(promotion.branch.id)
    && typeof promotion.branch.code === 'string' && promotion.branch.code.length > 0
    && typeof promotion.branch.name === 'string' && promotion.branch.name.length > 0);
  const validAmount = (amount) => amount === null || (typeof amount === 'number' && Number.isFinite(amount) && amount > 0);
  return promotion && typeof promotion === 'object'
    && isBigintId(promotion.id)
    && typeof promotion.code === 'string' && promotion.code.length > 0
    && typeof promotion.title === 'string' && promotion.title.length > 0
    && (promotion.description === null || typeof promotion.description === 'string')
    && (promotion.imageUrl === null || typeof promotion.imageUrl === 'string')
    && (promotion.discountType === 'PERCENT' || promotion.discountType === 'AMOUNT')
    && typeof promotion.discountValue === 'number' && Number.isFinite(promotion.discountValue) && promotion.discountValue > 0
    && validAmount(promotion.maxDiscountAmount)
    && typeof promotion.minOrderAmount === 'number' && Number.isFinite(promotion.minOrderAmount) && promotion.minOrderAmount >= 0
    && (promotion.startsAt === null || typeof promotion.startsAt === 'string')
    && (promotion.expiresAt === null || typeof promotion.expiresAt === 'string')
    && validBranch;
}

async function collectPages(path, key, fetchImpl) {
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
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (after) query.set('after', after);
      const response = await httpJson(`${path}?${query.toString()}`, { fetchImpl, signal: controller.signal });
      if (!response.ok) throw requestError(`Không thể tải dữ liệu khuyến mãi (mã ${response.status}).`, response.status, path);
      const payload = response.body;
      if (!Array.isArray(payload?.[key]) || !Object.hasOwn(payload, 'nextAfter')) {
        throw requestError('Phản hồi danh sách khuyến mãi không hợp lệ.');
      }
      rows.push(...payload[key]);
      const next = payload.nextAfter;
      if (next !== null && (
        typeof next !== 'string' || !/^[1-9][0-9]*$/.test(next) ||
        cursors.has(next) || (after && BigInt(next) <= BigInt(after))
      )) {
        throw requestError('Phân trang khuyến mãi không hợp lệ. Vui lòng tải lại.');
      }
      if (next) cursors.add(next);
      after = next;
    } while (after);
    return rows;
  } finally {
    clearTimeout(timer);
  }
}

export function createPromotionsStore(fetchImpl) {
  let state = EMPTY_STATE;
  let loadRequest = null;
  const listeners = new Set();

  const publish = (next) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  function load(force) {
    if (!force && state.status === 'ready') return Promise.resolve(state);
    if (loadRequest) return loadRequest;

    publish({ ...state, status: 'loading', error: null });
    loadRequest = collectPages(PROMOTIONS_PATH, 'promotions', fetchImpl)
      .then((promotions) => {
        if (!promotions.every(hasPromotionShape)) throw requestError('Phản hồi danh sách khuyến mãi không hợp lệ.');
        publish({ status: 'ready', promotions, error: null });
      })
      .catch((error) => {
        publish({
          ...state,
          status: 'error',
          error: errorMessage(error, 'Không thể tải danh sách khuyến mãi. Vui lòng thử lại.'),
        });
      })
      .finally(() => {
        loadRequest = null;
      });
    return loadRequest;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return state;
    },
    load,
  };
}

export const promotionsStore = createPromotionsStore();
