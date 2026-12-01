import { translate } from '../i18n/translations.js';

function invalidResponse() {
  return new Error(translate('api.invalidResponse'));
}

function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidResponse();
  return value;
}

function row(value) {
  record(value);
  if (typeof value.id !== 'string' || !/^[1-9]\d*$/.test(value.id)) throw invalidResponse();
  return value;
}

function rule(value, kind) {
  row(value);
  if (typeof value.ruleName !== 'string' || typeof value.isActive !== 'boolean' || typeof value.effectiveFrom !== 'string' || !Number.isInteger(value.priority)) throw invalidResponse();
  const amount = kind === 'rules' ? value.basePrice : value.adjustmentValue;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) throw invalidResponse();
  return value;
}

async function request(path, { signal, method, body } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), 15000);
  const csrf = document.cookie.match(/(?:^|; )marumo_csrf=([^;]*)/);
  try {
    const response = await fetch(path, { credentials: 'include', signal: controller.signal, method,
      headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': decodeURIComponent(csrf[1]) } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    if (!response.ok) {
      const error = new Error(data?.message ?? translate('api.httpError', { status: response.status }));
      error.status = response.status;
      error.code = data?.code;
      throw error;
    }
    return record(data);
  } catch (error) {
    if (!signal?.aborted && controller.signal.aborted) error.message = translate('api.timeout');
    if (method && method !== 'GET' && (!error.status || error.status >= 500)) {
      error.outcomeUnknown = true;
      error.message = translate('api.outcomeUnknown');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

async function list(path, key, options, parse = row) {
  const rows = [];
  let after = null;
  do {
    const data = await request(`${path}?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, options);
    if (!Array.isArray(data[key]) || (data.nextAfter !== null && (typeof data.nextAfter !== 'string' || !/^[1-9]\d*$/.test(data.nextAfter)))) throw invalidResponse();
    rows.push(...data[key].map(parse));
    if (data.nextAfter !== null && after !== null && BigInt(data.nextAfter) <= BigInt(after)) throw invalidResponse();
    after = data.nextAfter;
  } while (after !== null);
  return rows;
}

export const pricingApi = {
  async options(options) {
    const data = await request('/admin/pricing/options', options);
    for (const key of ['branches', 'formats', 'seatTypes']) {
      if (!Array.isArray(data[key]) || data[key].some(value => !value || !['number', 'string'].includes(typeof value.id) || typeof value.name !== 'string')) throw invalidResponse();
    }
    return data;
  },
  rules: (kind, options) => list(`/admin/pricing/${kind}`, 'rules', options, value => rule(value, kind)),
  async saveRule(kind, id, input) {
    const data = await request(`/admin/pricing/${kind}${id ? `/${encodeURIComponent(id)}` : ''}`, { method: id ? 'PATCH' : 'POST', body: input });
    return rule(data.rule, kind);
  },
  async overrides(showtimeId, options) {
    const data = await request(`/admin/pricing/showtimes/${encodeURIComponent(showtimeId)}/overrides`, options);
    if (!Array.isArray(data.overrides)) throw invalidResponse();
    return data.overrides.map(row);
  },
  async saveOverride(showtimeId, id, input) {
    const data = await request(`/admin/pricing/showtimes/${encodeURIComponent(showtimeId)}/overrides${id ? `/${encodeURIComponent(id)}` : ''}`, { method: id ? 'PATCH' : 'POST', body: input });
    return row(data.override);
  },
  history: options => list('/admin/pricing/history', 'history', options),
  async seats(showtimeId, options) {
    const data = await request(`/admin/pricing/showtimes/${encodeURIComponent(showtimeId)}/seats`, options);
    if (!Array.isArray(data.seats)) throw invalidResponse();
    return data.seats.map(row);
  },
  async preview(input) {
    const data = await request('/admin/pricing/preview', { method: 'POST', body: input });
    record(data.quote);
    if (!Array.isArray(data.quote.items) || typeof data.quote.totalAmount !== 'number' || !Number.isFinite(data.quote.totalAmount)) throw invalidResponse();
    return data.quote;
  },
  async promotionPolicy(id, options) {
    const data = await request(`/admin/pricing/promotions/${encodeURIComponent(id)}/policy`, options);
    return row(data.policy);
  },
  async savePromotionPolicy(id, input) {
    const data = await request(`/admin/pricing/promotions/${encodeURIComponent(id)}/policy`, { method: 'PATCH', body: input });
    return row(data.policy);
  },
};
