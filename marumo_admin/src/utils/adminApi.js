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
const CUSTOMER_FIELDS = ['id', 'name', 'email', 'phone', 'status', 'emailVerifiedAt', 'lockedUntil', 'lastLoginAt', 'createdAt', 'updatedAt'];
const UTC_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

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

function parseSavedCinema(value, parse) {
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
    create: async (branch) => parseSavedCinema((await request('/admin/branches', { method: 'POST', body: JSON.stringify(branch) }))?.branch, parseBranch),
    update: async (branchId, branch) => parseSavedCinema((await request(`/admin/branches/${encodeURIComponent(branchId)}`, { method: 'PATCH', body: JSON.stringify(branch) }))?.branch, parseBranch),
    auditoriums: {
      list: (branchId, params = {}) => request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums${queryString(params)}`),
      listAll: async (branchId, params = {}, options) => (await listAll(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums`, 'auditoriums', options, params)).map(parseAuditorium),
      get: async (branchId, auditoriumId, options) => parseAuditorium((await request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums/${encodeURIComponent(auditoriumId)}`, options)).auditorium),
      create: async (branchId, auditorium) => parseSavedCinema((await request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums`, { method: 'POST', body: JSON.stringify(auditorium) }))?.auditorium, parseAuditorium),
      update: async (branchId, auditoriumId, auditorium) => parseSavedCinema((await request(`/admin/branches/${encodeURIComponent(branchId)}/auditoriums/${encodeURIComponent(auditoriumId)}`, { method: 'PATCH', body: JSON.stringify(auditorium) }))?.auditorium, parseAuditorium),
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
    update: async (userId, status) => parseSavedCinema((await request(`/admin/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ status }) })).user, parseCustomer),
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
  return error.message || 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}
