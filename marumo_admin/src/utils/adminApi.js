function getCsrfToken() {
  const match = document.cookie.match(/(?:^|; )marumo_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : null;
}

const REQUEST_TIMEOUT_MS = 15000;

function serverTimeoutError() {
  const error = new Error('Máy chủ không phản hồi trong 15 giây.');
  error.timedOut = true;
  return error;
}

async function request(path, options = {}) {
  const { signal: callerSignal, ...fetchOptions } = options;
  const csrfToken = getCsrfToken();
  const controller = new AbortController();
  const abort = () => controller.abort(callerSignal.reason);
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort(callerSignal.reason);
    else callerSignal.addEventListener('abort', abort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      ...fetchOptions,
      signal: controller.signal,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        ...fetchOptions.headers,
      },
    });
    const isJson = response.headers.get('content-type')?.includes('application/json');
    const data = response.status === 204 || !isJson ? null : await response.json();
    if (!response.ok) {
      const error = new Error(data?.message || `Không thể tải dữ liệu từ máy chủ (HTTP ${response.status}). Vui lòng thử lại.`);
      error.status = response.status;
      error.code = data?.code;
      throw error;
    }
    if (response.status !== 204 && !isJson) throw new Error('Phản hồi máy chủ không hợp lệ. Vui lòng thử lại.');
    return data;
  } catch (error) {
    const failure = !callerSignal?.aborted && controller.signal.aborted ? serverTimeoutError() : error;
    if (fetchOptions.method && (!failure.status || failure.status >= 500)) {
      failure.outcomeUnknown = true;
      failure.message = 'Chưa xác nhận được kết quả lưu. Kiểm tra dữ liệu máy chủ trước khi gửi lại.';
    }
    throw failure;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', abort);
  }
}

function queryString(params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== null && value !== undefined && value !== ''));
  return query.size ? `?${query}` : '';
}

const BIGINT_ID = /^[1-9][0-9]*$/;
const MAX_BIGINT_ID = 9223372036854775807n;
const BRANCH_STATUSES = new Set(['ACTIVE', 'INACTIVE', 'CLOSED']);
const USER_STATUSES = new Set(['PENDING', 'ACTIVE', 'DISABLED']);
const STAFF_ROLES = new Set(['MANAGER', 'STAFF']);
const STAFF_ASSIGNMENT_STATUSES = new Set(['ACTIVE', 'SUSPENDED', 'REVOKED']);
const CUSTOMER_FIELDS = ['id', 'name', 'email', 'phone', 'status', 'emailVerifiedAt', 'lockedUntil', 'lastLoginAt', 'createdAt', 'updatedAt'];
const STAFF_ASSIGNMENT_FIELDS = ['id', 'user', 'branch', 'roleCode', 'status', 'startsAt', 'endsAt', 'assignedAt'];
const PROMOTION_FIELDS = ['id', 'code', 'title', 'description', 'imageUrl', 'discountType', 'discountValue', 'maxDiscountAmount', 'minOrderAmount', 'maxUses', 'maxUsesPerUser', 'startsAt', 'expiresAt', 'isActive', 'status', 'redeemedCount', 'branch', 'createdAt', 'updatedAt'];
const PROMOTION_STATUSES = new Set(['ACTIVE', 'SCHEDULED', 'EXPIRED', 'INACTIVE']);
const PROMOTION_DISCOUNT_TYPES = new Set(['PERCENT', 'AMOUNT']);
const ADMIN_SETTING_RANGES = Object.freeze({
  BOOKING_HOLD_MINUTES: Object.freeze({ minimum: 1, maximum: 120 }),
  LOYALTY_EARN_VND_PER_POINT: Object.freeze({ minimum: 1, maximum: 2147483647 }),
  LOYALTY_REDEEM_VND_PER_POINT: Object.freeze({ minimum: 1, maximum: 2147483647 }),
});
const ADMIN_SETTING_SOURCES = new Set(['SYSTEM', 'BRANCH']);
const UTC_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const OFFSET_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/;

function parseBranch(value) {
  if (!value || typeof value.id !== 'string' || !BIGINT_ID.test(value.id) || typeof value.code !== 'string' || typeof value.name !== 'string' || !BRANCH_STATUSES.has(value.status)) {
    throw new Error('Phản hồi chi nhánh không hợp lệ. Vui lòng tải lại.');
  }
  return value;
}

function parseAuditorium(value) {
  const validFormats = Array.isArray(value?.formatIds) && value.formatIds.every((id) => Number.isSafeInteger(id) && id > 0);
  if (!value || typeof value.id !== 'string' || !BIGINT_ID.test(value.id) || typeof value.branchId !== 'string' || !BIGINT_ID.test(value.branchId) || typeof value.code !== 'string' || typeof value.name !== 'string' || !Number.isSafeInteger(value.roomTypeId) || value.roomTypeId < 1 || typeof value.isActive !== 'boolean' || !validFormats || !Number.isSafeInteger(value.capacity) || value.capacity < 0) {
    throw new Error('Phản hồi phòng chiếu không hợp lệ. Vui lòng tải lại.');
  }
  return value;
}

function parseCinemaOptions(value) {
  const validChoices = (choices) => Array.isArray(choices) && choices.every((choice) => Number.isSafeInteger(choice?.id) && choice.id > 0 && typeof choice.code === 'string' && typeof choice.name === 'string');
  if (!value || !validChoices(value.roomTypes) || !validChoices(value.formats)) throw new Error('Danh sách loại phòng và định dạng không hợp lệ. Vui lòng tải lại.');
  return value;
}

function parseWriteResult(value, parse) {
  try {
    return parse(value);
  } catch (error) {
    error.outcomeUnknown = true;
    error.message = 'Chưa xác nhận được kết quả lưu. Kiểm tra dữ liệu máy chủ trước khi gửi lại.';
    throw error;
  }
}

function parseUtcTimestamp(value) {
  return value === null || (typeof value === 'string' && UTC_ISO.test(value) && Number.isFinite(new Date(value).getTime()));
}

function parseCustomer(value) {
  const validId = typeof value?.id === 'string' && /^[1-9][0-9]{0,18}$/.test(value.id) && BigInt(value.id) <= MAX_BIGINT_ID;
  const shape = value && typeof value === 'object' && Object.keys(value).every((key) => CUSTOMER_FIELDS.includes(key)) && CUSTOMER_FIELDS.every((key) => Object.hasOwn(value, key));
  if (!validId || !shape || typeof value.name !== 'string' || typeof value.email !== 'string' || (value.phone !== null && typeof value.phone !== 'string') || !USER_STATUSES.has(value.status)
    || !parseUtcTimestamp(value.emailVerifiedAt) || !parseUtcTimestamp(value.lockedUntil) || !parseUtcTimestamp(value.lastLoginAt)
    || !parseUtcTimestamp(value.createdAt) || !parseUtcTimestamp(value.updatedAt)) {
    throw new Error('Phản hồi tài khoản khách hàng không hợp lệ. Vui lòng tải lại.');
  }
  return value;
}

function parseStaffOptions(value) {
  const validRoles = Array.isArray(value?.roles) && value.roles.every((role) => STAFF_ROLES.has(role?.code) && typeof role?.name === 'string');
  const validBranches = Array.isArray(value?.branches) && value.branches.every((branch) => typeof branch?.id === 'string' && BIGINT_ID.test(branch.id) && typeof branch?.code === 'string' && typeof branch?.name === 'string');
  if (!validRoles || !validBranches) throw new Error('Danh sách vai trò và chi nhánh không hợp lệ. Vui lòng tải lại.');
  return value;
}

function parseAssignment(value) {
  const validId = typeof value?.id === 'string' && /^[1-9][0-9]{0,18}$/.test(value.id) && BigInt(value.id) <= MAX_BIGINT_ID;
  const shape = value && typeof value === 'object' && Object.keys(value).every((key) => STAFF_ASSIGNMENT_FIELDS.includes(key)) && STAFF_ASSIGNMENT_FIELDS.every((key) => Object.hasOwn(value, key));
  const validUser = value?.user && typeof value.user.id === 'string' && BIGINT_ID.test(value.user.id) && typeof value.user.name === 'string'
    && typeof value.user.email === 'string' && (value.user.phone === null || typeof value.user.phone === 'string');
  const validBranch = value?.branch && typeof value.branch.id === 'string' && BIGINT_ID.test(value.branch.id)
    && typeof value.branch.code === 'string' && typeof value.branch.name === 'string';
  const utcTimestamp = (timestamp) => typeof timestamp === 'string' && UTC_ISO.test(timestamp) && Number.isFinite(new Date(timestamp).getTime());
  if (!validId || !shape || !validUser || !validBranch || !STAFF_ROLES.has(value.roleCode) || !STAFF_ASSIGNMENT_STATUSES.has(value.status)
    || !utcTimestamp(value.startsAt) || !utcTimestamp(value.assignedAt) || !parseUtcTimestamp(value.endsAt)) {
    throw new Error('Phản hồi phân công nhân sự không hợp lệ. Vui lòng tải lại.');
  }
  return value;
}

function parsePromotion(value) {
  const validId = typeof value?.id === 'string' && /^[1-9][0-9]{0,18}$/.test(value.id) && BigInt(value.id) <= MAX_BIGINT_ID;
  const shape = value && typeof value === 'object' && Object.keys(value).every((key) => PROMOTION_FIELDS.includes(key)) && PROMOTION_FIELDS.every((key) => Object.hasOwn(value, key));
  const validBranch = value?.branch === null || (Boolean(value?.branch) && typeof value.branch.id === 'string' && BIGINT_ID.test(value.branch.id) && typeof value.branch.code === 'string' && typeof value.branch.name === 'string');
  const offsetTimestamp = (timestamp) => timestamp === null || (typeof timestamp === 'string' && OFFSET_ISO.test(timestamp) && Number.isFinite(new Date(timestamp).getTime()));
  const positiveNumber = (amount) => typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
  const positiveInteger = (amount) => Number.isInteger(amount) && amount >= 1;
  if (!validId || !shape || typeof value.code !== 'string' || typeof value.title !== 'string'
    || (value.description !== null && typeof value.description !== 'string')
    || (value.imageUrl !== null && typeof value.imageUrl !== 'string')
    || !PROMOTION_DISCOUNT_TYPES.has(value.discountType)
    || !positiveNumber(value.discountValue)
    || (value.maxDiscountAmount !== null && !positiveNumber(value.maxDiscountAmount))
    || !Number.isInteger(value.minOrderAmount) || value.minOrderAmount < 0
    || (value.maxUses !== null && !positiveInteger(value.maxUses))
    || (value.maxUsesPerUser !== null && !positiveInteger(value.maxUsesPerUser))
    || !offsetTimestamp(value.startsAt) || !offsetTimestamp(value.expiresAt)
    || typeof value.isActive !== 'boolean' || !PROMOTION_STATUSES.has(value.status)
    || !Number.isInteger(value.redeemedCount) || value.redeemedCount < 0
    || !validBranch || !parseUtcTimestamp(value.createdAt) || !parseUtcTimestamp(value.updatedAt)) {
    throw new Error('Phản hồi khuyến mãi không hợp lệ. Vui lòng tải lại.');
  }
  return value;
}

const REPORT_WINDOWS = new Set(['day', 'week', 'month', 'year']);
const REPORT_BOOKING_STATUSES = new Set(['PENDING_PAYMENT', 'CONFIRMED', 'EXPIRED', 'CANCELLED']);

function isBigintString(value) {
  return typeof value === 'string' && BIGINT_ID.test(value) && BigInt(value) <= MAX_BIGINT_ID;
}

function parseReportAmount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseReportBranchOption(value) {
  if (!value || typeof value.id !== 'string' || !BIGINT_ID.test(value.id) || typeof value.code !== 'string' || typeof value.name !== 'string' || !value.code || !value.name) {
    throw new Error('Phản hồi chi nhánh không hợp lệ. Vui lòng tải lại.');
  }
  return { id: value.id, code: value.code, name: value.name };
}

function parseReportSeries(value) {
  if (!Array.isArray(value)) throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  return value.map((point) => {
    if (!point || typeof point.label !== 'string' || !point.label || !parseReportAmount(point.revenue)
      || !Number.isInteger(point.bookings) || point.bookings < 0 || !Number.isInteger(point.tickets) || point.tickets < 0) {
      throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
    }
    return { label: point.label, revenue: point.revenue, bookings: point.bookings, tickets: point.tickets };
  });
}

function parseReportBranchRevenue(value) {
  if (!Array.isArray(value)) throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  return value.map((row) => {
    if (!row || !parseReportBranchOption(row.branch) || !parseReportAmount(row.revenue)
      || !Number.isInteger(row.bookings) || row.bookings < 0) {
      throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
    }
    return { branch: row.branch, revenue: row.revenue, bookings: row.bookings };
  });
}

function parseReportTotals(value, withAverage) {
  if (!value || !parseReportAmount(value.revenue) || !Number.isInteger(value.bookings) || value.bookings < 0
    || !Number.isInteger(value.tickets) || value.tickets < 0
    || (withAverage && !parseReportAmount(value.avgBooking))) {
    throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  }
  return { revenue: value.revenue, bookings: value.bookings, tickets: value.tickets, ...(withAverage ? { avgBooking: value.avgBooking } : {}) };
}

function parseReportActivities(value) {
  if (!Array.isArray(value)) throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  return value.map((row) => {
    if (!row || typeof row.actionCode !== 'string' || !row.actionCode || typeof row.entityType !== 'string' || !row.entityType
      || (row.entityId !== null && typeof row.entityId !== 'string')
      || (row.actorEmail !== null && typeof row.actorEmail !== 'string')
      || (row.branchId !== null && !isBigintString(row.branchId))
      || !(typeof row.createdAt === 'string' && (UTC_ISO.test(row.createdAt) || OFFSET_ISO.test(row.createdAt)))) {
      throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
    }
    return { actionCode: row.actionCode, entityType: row.entityType, entityId: row.entityId, actorEmail: row.actorEmail, branchId: row.branchId, createdAt: row.createdAt };
  });
}

function parseReportHeader(value, windowField) {
  if (!value || !REPORT_WINDOWS.has(value[windowField])
    || (value.branchId !== null && !isBigintString(value.branchId))
    || !(typeof value.generatedAt === 'string' && (UTC_ISO.test(value.generatedAt) || OFFSET_ISO.test(value.generatedAt)))) {
    throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  }
  return value;
}

function parseReportSummary(value) {
  parseReportHeader(value, 'window');
  const kpis = value.kpis;
  if (!kpis || !parseReportAmount(kpis.revenue) || !parseReportAmount(kpis.bookingRevenue) || !parseReportAmount(kpis.fnbRevenue)
    || !Number.isInteger(kpis.bookings) || kpis.bookings < 0 || !Number.isInteger(kpis.tickets) || kpis.tickets < 0
    || !Number.isInteger(kpis.fnbOrders) || kpis.fnbOrders < 0 || !Number.isInteger(kpis.pointsEarned) || kpis.pointsEarned < 0
    || !Number.isInteger(kpis.pointsRedeemed) || kpis.pointsRedeemed < 0 || !Number.isInteger(kpis.activeBranches) || kpis.activeBranches < 0) {
    throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  }
  if (!Array.isArray(value.statusDistribution) || value.statusDistribution.some((row) => !row || !REPORT_BOOKING_STATUSES.has(row.status) || !Number.isInteger(row.count) || row.count < 0)) {
    throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  }
  return {
    window: value.window,
    branchId: value.branchId,
    generatedAt: value.generatedAt,
    kpis,
    series: parseReportSeries(value.series),
    statusDistribution: value.statusDistribution,
    branchRevenue: parseReportBranchRevenue(value.branchRevenue),
    activities: parseReportActivities(value.activities),
  };
}

function parseReportMovies(value) {
  if (!Array.isArray(value)) throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
  return value.map((row) => {
    if (!row || !isBigintString(row.id) || typeof row.title !== 'string' || !row.title
      || (row.genre !== null && typeof row.genre !== 'string')
      || !Number.isInteger(row.tickets) || row.tickets < 0 || !parseReportAmount(row.gross)) {
      throw new Error('Phản hồi báo cáo không hợp lệ. Vui lòng tải lại.');
    }
    return { id: row.id, title: row.title, genre: row.genre, tickets: row.tickets, gross: row.gross };
  });
}

function parseReportSales(value) {
  parseReportHeader(value, 'period');
  return {
    period: value.period,
    branchId: value.branchId,
    generatedAt: value.generatedAt,
    totals: parseReportTotals(value.totals, true),
    previousTotals: parseReportTotals(value.previousTotals, false),
    series: parseReportSeries(value.series),
    branchRevenue: parseReportBranchRevenue(value.branchRevenue),
    movies: parseReportMovies(value.movies),
  };
}

function parseAdminSettingsOptions(value) {
  const validBranch = (branch) => branch && typeof branch === 'object'
    && Object.keys(branch).every((key) => ['id', 'code', 'name'].includes(key))
    && Object.keys(branch).length === 3 && typeof branch.id === 'string'
    && BIGINT_ID.test(branch.id) && typeof branch.code === 'string' && typeof branch.name === 'string';
  const validShape = value && typeof value === 'object' && Object.keys(value).length === 1 && Object.hasOwn(value, 'branches');
  const validBranches = validShape && Array.isArray(value.branches) && value.branches.every(validBranch);
  if (!validBranches) throw new Error('Danh sách chi nhánh cài đặt không hợp lệ. Vui lòng tải lại.');
  return value;
}

function parseAdminSettings(value) {
  const validShape = value && typeof value === 'object' && Object.keys(value).length === 2
    && Object.hasOwn(value, 'branchId') && Object.hasOwn(value, 'settings');
  const validBranchId = value?.branchId === null || (typeof value?.branchId === 'string' && BIGINT_ID.test(value.branchId));
  const settingKeys = Object.keys(ADMIN_SETTING_RANGES);
  const validSettings = Array.isArray(value?.settings) && value.settings.length === settingKeys.length
    && value.settings.every((setting) => {
      const range = ADMIN_SETTING_RANGES[setting?.key];
      const fields = ['key', 'value', 'valueType', 'source', 'updatedAt'];
      const validFields = setting && typeof setting === 'object' && Object.keys(setting).length === fields.length
        && Object.keys(setting).every((key) => fields.includes(key));
      const validSource = ADMIN_SETTING_SOURCES.has(setting?.source)
        && (setting.key === 'BOOKING_HOLD_MINUTES' || setting.source === 'SYSTEM')
        && (value.branchId !== null || setting.source === 'SYSTEM');
      const validTimestamp = typeof setting?.updatedAt === 'string' && UTC_ISO.test(setting.updatedAt)
        && Number.isFinite(new Date(setting.updatedAt).getTime());
      return validFields && range && setting.valueType === 'INTEGER' && Number.isSafeInteger(setting.value)
        && setting.value >= range.minimum && setting.value <= range.maximum && validSource
        && validTimestamp;
    });
  const validKeys = validSettings && new Set(value.settings.map((setting) => setting.key)).size === settingKeys.length;
  if (!validShape || !validBranchId || !validSettings || !validKeys) throw new Error('Phản hồi cài đặt không hợp lệ. Vui lòng tải lại.');
  return value;
}
async function listAll(path, key, options = {}, query = {}) {
  const records = [];
  const cursors = new Set();
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal.reason);
  if (options.signal?.aborted) controller.abort(options.signal.reason);
  else options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const deadline = Date.now() + REQUEST_TIMEOUT_MS;
  let after = null;
  try {
    do {
      if (Date.now() >= deadline) throw serverTimeoutError();
      const data = await request(`${path}${queryString({ ...query, limit: 100, after })}`, { ...options, signal: controller.signal });
      if (!Array.isArray(data?.[key]) || !Object.hasOwn(data, 'nextAfter')) throw new Error('Danh sách máy chủ không hợp lệ.');
      records.push(...data[key]);
      const next = data.nextAfter;
      if (next !== null && (typeof next !== 'string' || !/^[1-9][0-9]*$/.test(next) || cursors.has(next) || (after !== null && BigInt(next) <= BigInt(after)))) throw new Error('Phân trang máy chủ không hợp lệ. Vui lòng tải lại.');
      if (next) cursors.add(next);
      after = next;
    } while (after);
    return records;
  } catch (error) {
    if (controller.signal.aborted && !options.signal?.aborted) throw serverTimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}

export const adminApi = {
  auth: {
    login: (email, password) => request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
    logout: () => request('/auth/logout', { method: 'POST' }),
    session: (options) => request('/auth/session', options),
  },
  options: (options) => request('/admin/catalog/options', options),
  movies: {
    list: (params = {}) => request(`/admin/movies${queryString(params)}`),
    listAll: (options) => listAll('/admin/movies', 'movies', options),
    get: (movieId) => request(`/admin/movies/${movieId}`),
    create: (movie) => request('/admin/movies', { method: 'POST', body: JSON.stringify(movie) }),
    update: (movieId, movie) => request(`/admin/movies/${movieId}`, { method: 'PATCH', body: JSON.stringify(movie) }),
    versions: (movieId, options) => request(`/admin/movies/${movieId}/versions`, options),
    createVersion: (movieId, version) => request(`/admin/movies/${movieId}/versions`, { method: 'POST', body: JSON.stringify(version) }),
  },
  showtimes: {
    list: (params = {}) => request(`/admin/showtimes${queryString(params)}`),
    listAll: (options) => listAll('/admin/showtimes', 'showtimes', options),
    create: (showtime) => request('/admin/showtimes', { method: 'POST', body: JSON.stringify(showtime) }),
  },
  branches: {
    options: async (options) => parseCinemaOptions(await request('/admin/branches/options', options)),
    list: (params = {}) => request(`/admin/branches${queryString(params)}`),
    listAll: async (params = {}, options) => (await listAll('/admin/branches', 'branches', options, params)).map(parseBranch),
    get: async (branchId, options) => parseBranch((await request(`/admin/branches/${encodeURIComponent(branchId)}`, options)).branch),
    create: async (branch) => parseWriteResult((await request('/admin/branches', { method: 'POST', body: JSON.stringify(branch) }))?.branch, parseBranch),
    update: async (branchId, branch) => parseWriteResult((await request(`/admin/branches/${encodeURIComponent(branchId)}`, { method: 'PATCH', body: JSON.stringify(branch) }))?.branch, parseBranch),
    auditoriums: {
      list: (branchId, params = {}) => request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums${queryString(params)}`),
      listAll: async (branchId, params = {}, options) => (await listAll(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums`, 'auditoriums', options, params)).map(parseAuditorium),
      get: async (branchId, auditoriumId, options) => parseAuditorium((await request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums/${encodeURIComponent(auditoriumId)}`, options)).auditorium),
      create: async (branchId, auditorium) => parseWriteResult((await request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums`, { method: 'POST', body: JSON.stringify(auditorium) }))?.auditorium, parseAuditorium),
      update: async (branchId, auditoriumId, auditorium) => parseWriteResult((await request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums/${encodeURIComponent(auditoriumId)}`, { method: 'PATCH', body: JSON.stringify(auditorium) }))?.auditorium, parseAuditorium),
    },
  },
  bookings: {
    options: (options) => request('/admin/bookings/options', options),
    listAll: (options) => listAll('/admin/bookings', 'bookings', options),
    get: (bookingId, options) => request(`/admin/bookings/${bookingId}`, options),
    cancel: (bookingId, reason) => request(`/admin/bookings/${bookingId}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  },
  users: {
    list: (params = {}, options) => request(`/admin/users${queryString(params)}`, options),
    listAll: async (options) => (await listAll('/admin/users', 'users', options)).map(parseCustomer),
    get: async (userId, options) => parseCustomer((await request(`/admin/users/${encodeURIComponent(userId)}`, options)).user),
    update: async (userId, status) => parseWriteResult((await request(`/admin/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ status }) })).user, parseCustomer),
  },
  staff: {
    options: async (options) => parseStaffOptions(await request('/admin/staff/options', options)),
    list: (params = {}, options) => request(`/admin/staff/assignments${queryString(params)}`, options),
    listAll: async (options) => (await listAll('/admin/staff/assignments', 'assignments', options)).map(parseAssignment),
    get: async (assignmentId, options) => parseAssignment((await request(`/admin/staff/assignments/${encodeURIComponent(assignmentId)}`, options)).assignment),
    create: async (assignment) => parseWriteResult((await request('/admin/staff/assignments', { method: 'POST', body: JSON.stringify(assignment) }))?.assignment, parseAssignment),
    update: async (assignmentId, status) => parseWriteResult((await request(`/admin/staff/assignments/${encodeURIComponent(assignmentId)}`, { method: 'PATCH', body: JSON.stringify({ status }) }))?.assignment, parseAssignment),
  },
  promotions: {
    list: (params = {}, options) => request(`/admin/promotions${queryString(params)}`, options),
    listAll: async (params = {}, options) => (await listAll('/admin/promotions', 'promotions', options, params)).map(parsePromotion),
    get: async (promoCodeId, options) => parsePromotion((await request(`/admin/promotions/${encodeURIComponent(promoCodeId)}`, options)).promotion),
    create: async (promotion) => parseWriteResult((await request('/admin/promotions', { method: 'POST', body: JSON.stringify(promotion) }))?.promotion, parsePromotion),
    update: async (promoCodeId, promotion) => parseWriteResult((await request(`/admin/promotions/${encodeURIComponent(promoCodeId)}`, { method: 'PATCH', body: JSON.stringify(promotion) }))?.promotion, parsePromotion),
  },
  reports: {
    options: async (options) => (await request('/admin/reports/options', options)).branches.map(parseReportBranchOption),
    summary: async (params, options) => parseReportSummary(await request('/admin/reports/summary' + queryString(params), options)),
    sales: async (params, options) => parseReportSales(await request('/admin/reports/sales' + queryString(params), options)),
  },
  settings: {
    options: async (options) => parseAdminSettingsOptions(await request('/admin/settings/options', options)),
    get: async (branchId = null, options) => parseAdminSettings(await request('/admin/settings' + queryString({ branchId }), options)),
    update: async (branchId, settings) => parseWriteResult(await request('/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ branchId, settings }),
    }), parseAdminSettings),
  },
};

export function apiErrorMessage(error) {
  if (error.status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  if (error.code === 'PERMISSION_DENIED') return 'Bạn không có quyền thực hiện hành động này.';
  if (error.code === 'BRANCH_IN_USE') return 'Không thể đổi trạng thái rạp khi còn suất chiếu chưa kết thúc.';
  if (error.code === 'AUDITORIUM_IN_USE') return 'Không thể tắt phòng khi còn suất chiếu chưa kết thúc.';
  if (error.code === 'BRANCH_CONFLICT') return 'Mã rạp đã tồn tại.';
  if (error.code === 'AUDITORIUM_CONFLICT') return 'Mã phòng đã tồn tại trong rạp này.';
  if (error.code === 'CINEMA_BUSY') return 'Dữ liệu rạp đang được cập nhật. Tải lại rồi thử lại.';
  if (error.code === 'SHOWTIME_CONFLICT') return 'Phòng đã có suất chiếu trùng thời gian, kể cả thời gian chuẩn bị và dọn phòng.';
  if (error.code === 'SHOWTIME_CODE_TAKEN') return 'Mã suất chiếu đã tồn tại.';
  if (error.code === 'MOVIE_CONFLICT') return 'Mã phim hoặc slug đã tồn tại.';
  if (error.code === 'MOVIE_VERSION_CONFLICT') return 'Mã phiên bản đã tồn tại trong phim này.';
  if (error.code === 'BOOKING_NOT_CANCELLABLE') return 'Chỉ có thể hủy booking đang chờ thanh toán và chưa được trả tiền. Vui lòng tải lại để xem trạng thái hiện tại.';
  if (error.code === 'BOOKING_NOT_FOUND') return 'Booking không tồn tại hoặc nằm ngoài phạm vi được phép xem.';
  if (error.code === 'USER_NOT_FOUND') return 'Khách hàng không tồn tại hoặc không còn là tài khoản khách hàng.';
  if (error.code === 'USER_STATUS_INVALID') return 'Tài khoản chưa xác thực email chỉ có thể bị vô hiệu hóa, không thể kích hoạt trực tiếp.';
  if (error.code === 'USER_BUSY') return 'Dữ liệu khách hàng đang được cập nhật. Tải lại rồi thử lại.';
  if (error.code === 'STAFF_USER_NOT_FOUND') return 'Không tìm thấy người dùng với email này.';
  if (error.code === 'STAFF_USER_NOT_ELIGIBLE') return 'Tài khoản không đủ điều kiện: chỉ nhận tài khoản ACTIVE và không giữ vai trò ADMIN.';
  if (error.code === 'STAFF_ROLE_CONFLICT') return 'Người dùng đang giữ một vai trò chi nhánh khác còn phân công chưa thu hồi.';
  if (error.code === 'STAFF_ASSIGNMENT_CONFLICT') return 'Người dùng đã có phân công đang ACTIVE tại chi nhánh này.';
  if (error.code === 'STAFF_ASSIGNMENT_NOT_FOUND') return 'Phân công không tồn tại hoặc nằm ngoài phạm vi được phép xem.';
  if (error.code === 'STAFF_ASSIGNMENT_INVALID') return 'Phân công đã thu hồi ở trạng thái chấm dứt, không thể đổi trạng thái.';
  if (error.code === 'BRANCH_NOT_FOUND') return 'Chi nhánh không tồn tại hoặc nằm ngoài phạm vi được phép xem.';
  if (error.code === 'BRANCH_INACTIVE') return 'Chi nhánh không còn hoạt động nên không thể tạo phân công.';
  if (error.code === 'PROMOTION_NOT_FOUND') return 'Khuyến mãi không tồn tại hoặc nằm ngoài phạm vi được phép xem.';
  if (error.code === 'PROMOTION_CODE_TAKEN') return 'Mã khuyến mãi đã tồn tại.';
  if (error.code === 'PROMOTION_BUSY') return 'Dữ liệu khuyến mãi đang được cập nhật. Tải lại rồi thử lại.';
  if (error.code === 'SETTINGS_BUSY') return 'Cài đặt đang được cập nhật. Tải lại rồi thử lại.';
  if (error.code === 'STAFF_BUSY') return 'Dữ liệu nhân sự đang được cập nhật. Tải lại rồi thử lại.';
  return error.message || 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}
