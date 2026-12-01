import { HttpError } from './validation.js';
import { objectFields } from './catalogValidation.js';
import { MAX_BIGINT_ID } from '../constants/ids.js';

const BRANCH_STATUSES = ['ACTIVE', 'INACTIVE', 'CLOSED'];
const BRANCH_FIELDS = ['name', 'phone', 'email', 'description', 'status'];
const AUDITORIUM_FIELDS = ['name', 'roomTypeId', 'formatIds', 'description', 'screenWidth', 'screenHeight', 'isActive'];
const SEAT_STATUSES = ['ACTIVE', 'DISABLED', 'REMOVED'];
const SEAT_CREATE_MODES = ['SINGLE', 'ROW', 'GRID'];
const SEAT_PATCH_FIELDS = ['seatIds', 'seatTypeId', 'seatStatus', 'seatCode', 'rowLabel', 'seatNumber', 'rowPosition', 'columnPosition'];
const SEAT_SINGLE_IDENTITY_FIELDS = ['seatCode', 'rowLabel', 'seatNumber', 'rowPosition', 'columnPosition'];

function invalid(message) {
  return new HttpError(400, 'INVALID_INPUT', message);
}

function text(value, key, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw invalid(`${key} must contain 1 to ${max} characters.`);
  return value.trim();
}

function code(value, max) {
  const parsed = text(value, 'code', max);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(parsed)) throw invalid('code must contain ASCII letters, digits, underscores or hyphens.');
  return parsed.toUpperCase();
}

export function parseCinemaId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > MAX_BIGINT_ID) throw invalid('ID must be a positive decimal BIGINT string.');
  return value;
}

export function parseBranchCode(value) {
  return code(value, 20);
}

function page(query) {
  const limit = query.limit ?? '25';
  if (typeof limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > 100) throw invalid('limit must be an integer from 1 to 100.');
  return { limit: Number(limit), after: query.after === undefined ? '0' : parseCinemaId(query.after) };
}

export function parseBranchQuery(query, { admin = false } = {}) {
  objectFields(query, admin ? ['limit', 'after', 'status', 'branchId'] : ['limit', 'after']);
  const result = page(query);
  if (admin && query.status !== undefined) {
    if (!BRANCH_STATUSES.includes(query.status)) throw invalid('status is invalid.');
    result.status = query.status;
  }
  if (admin && query.branchId !== undefined) result.branchId = parseCinemaId(query.branchId);
  return result;
}

export function parseAuditoriumQuery(query) {
  objectFields(query, ['limit', 'after', 'isActive']);
  const result = page(query);
  if (query.isActive !== undefined) {
    if (!['true', 'false'].includes(query.isActive)) throw invalid('isActive must be true or false.');
    result.isActive = query.isActive === 'true';
  }
  return result;
}

export function parseBranchShowtimeQuery(query, at) {
  objectFields(query, ['limit', 'after', 'date', 'days', 'movieId']);
  const result = page(query);
  const date = query.date ?? new Date(at + 7 * 3600000).toISOString().slice(0, 10);
  if (typeof date !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || date < '0001-01-02') throw invalid('date must be a real YYYY-MM-DD date.');
  const calendar = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== date) throw invalid('date must be a real YYYY-MM-DD date.');
  const days = query.days ?? '3';
  if (typeof days !== 'string' || !/^[1-9][0-9]?$/.test(days) || Number(days) > 14) throw invalid('days must be an integer from 1 to 14.');
  result.from = new Date(calendar.getTime() - 7 * 3600000);
  result.to = new Date(result.from.getTime() + Number(days) * 86400000);
  if (result.to.getUTCFullYear() > 9999) throw invalid('The date window exceeds the supported range.');
  if (query.movieId !== undefined) result.movieId = parseCinemaId(query.movieId);
  return result;
}

export function parseBranchInput(body, { partial = false } = {}) {
  const keys = objectFields(body, partial ? BRANCH_FIELDS : ['code', ...BRANCH_FIELDS]);
  if (!keys.length || (!partial && ['code', 'name'].some((key) => !keys.includes(key)))) throw invalid('Branch fields are missing.');
  const result = {};
  if (!partial) result.code = code(body.code, 20);
  if ('name' in body) result.name = text(body.name, 'name', 150);
  for (const [key, max] of [['phone', 20], ['email', 255], ['description', 1000]]) {
    if (key in body) result[key] = body[key] === null ? null : text(body[key], key, max);
    else if (!partial) result[key] = null;
  }
  if (result.phone !== null && result.phone !== undefined && !/^[+0-9(). -]+$/.test(result.phone)) throw invalid('phone must contain telephone characters.');
  if (result.email !== null && result.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) throw invalid('email is invalid.');
  if ('status' in body) {
    if (!BRANCH_STATUSES.includes(body.status)) throw invalid('status is invalid.');
    result.status = body.status;
  } else if (!partial) result.status = 'INACTIVE';
  return result;
}

function intId(value, key) {
  if (!Number.isInteger(value) || value < 1 || value > 2147483647) throw invalid(`${key} must be a positive INT.`);
  return value;
}

export function parseAuditoriumInput(body, { partial = false } = {}) {
  const keys = objectFields(body, partial ? AUDITORIUM_FIELDS : ['code', ...AUDITORIUM_FIELDS]);
  if (!keys.length || (!partial && ['code', 'name', 'roomTypeId', 'formatIds'].some((key) => !keys.includes(key)))) throw invalid('Auditorium fields are missing.');
  const result = {};
  if (!partial) result.code = code(body.code, 30);
  if ('name' in body) result.name = text(body.name, 'name', 100);
  if ('roomTypeId' in body) result.roomTypeId = intId(body.roomTypeId, 'roomTypeId');
  if ('formatIds' in body) {
    if (!Array.isArray(body.formatIds) || body.formatIds.length < 1 || body.formatIds.length > 100) throw invalid('formatIds must contain 1 to 100 IDs.');
    result.formatIds = body.formatIds.map((id) => intId(id, 'formatId'));
    if (new Set(result.formatIds).size !== result.formatIds.length) throw invalid('formatIds must not contain duplicates.');
    result.formatIds.sort((a, b) => a - b);
  }
  if ('description' in body) result.description = body.description === null ? null : text(body.description, 'description', 500);
  else if (!partial) result.description = null;
  for (const key of ['screenWidth', 'screenHeight']) {
    if (key in body) {
      const value = body[key];
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 999999.99 || Number(value.toFixed(2)) !== value)) throw invalid(`${key} must be null or a positive number up to 999999.99 with at most two decimal places.`);
      result[key] = value;
    } else if (!partial) result[key] = null;
  }
  if ('isActive' in body) {
    if (typeof body.isActive !== 'boolean') throw invalid('isActive must be a boolean.');
    result.isActive = body.isActive;
  } else if (!partial) result.isActive = true;
  return result;
}

function boundedInt(value, key, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw invalid(`${key} must be an integer between ${min} and ${max}.`);
  return value;
}

function seatRowLabel(value) {
  const parsed = text(value, 'rowLabel', 10);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(parsed)) throw invalid('rowLabel must contain ASCII letters, digits, underscores or hyphens.');
  return parsed.toUpperCase();
}

function seatIdList(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 400) throw invalid('seatIds must contain 1 to 400 IDs.');
  const ids = value.map(parseCinemaId);
  if (new Set(ids).size !== ids.length) throw invalid('seatIds must not contain duplicates.');
  return ids;
}

export function formatSeatCode(rowLabel, seatNumber) {
  const suffix = seatNumber < 10 ? `0${seatNumber}` : String(seatNumber);
  const candidate = `${rowLabel}${suffix}`;
  if (candidate.length > 20) throw invalid('Generated seatCode exceeds 20 characters.');
  return candidate;
}

export function parseSeatPatchInput(body) {
  const keys = objectFields(body, SEAT_PATCH_FIELDS);
  if (!keys.includes('seatIds')) throw invalid('seatIds is required.');
  const seatIds = seatIdList(body.seatIds);
  if (seatIds.length > 1 && SEAT_SINGLE_IDENTITY_FIELDS.some((field) => field in body)) {
    throw invalid('Seat identity and position fields require a single seat selection.');
  }
  const updates = {};
  if ('seatTypeId' in body) updates.seatTypeId = intId(body.seatTypeId, 'seatTypeId');
  if ('seatStatus' in body) {
    if (!SEAT_STATUSES.includes(body.seatStatus)) throw invalid('seatStatus is invalid.');
    updates.seatStatus = body.seatStatus;
  }
  if ('seatCode' in body) updates.seatCode = code(body.seatCode, 20);
  if ('rowLabel' in body) updates.rowLabel = seatRowLabel(body.rowLabel);
  if ('seatNumber' in body) updates.seatNumber = boundedInt(body.seatNumber, 'seatNumber', 1, 999);
  if ('rowPosition' in body) updates.rowPosition = boundedInt(body.rowPosition, 'rowPosition', 0, 999);
  if ('columnPosition' in body) updates.columnPosition = boundedInt(body.columnPosition, 'columnPosition', 0, 999);
  if (!Object.keys(updates).length) throw invalid('At least one seat field must be provided.');
  return { seatIds, updates };
}

export function parseSeatCreateInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Request body must be a JSON object.');
  const mode = body.mode;
  if (!SEAT_CREATE_MODES.includes(mode)) throw invalid('mode must be SINGLE, ROW, or GRID.');
  if (mode === 'SINGLE') {
    const keys = objectFields(body, ['mode', 'rowLabel', 'seatNumber', 'seatCode', 'seatTypeId', 'seatStatus', 'rowPosition', 'columnPosition']);
    if (['rowLabel', 'seatNumber', 'seatTypeId'].some((field) => !keys.includes(field))) throw invalid('SINGLE mode requires rowLabel, seatNumber, and seatTypeId.');
    const rowLabel = seatRowLabel(body.rowLabel);
    const seatNumber = boundedInt(body.seatNumber, 'seatNumber', 1, 999);
    const seatCode = 'seatCode' in body ? code(body.seatCode, 20) : formatSeatCode(rowLabel, seatNumber);
    const seatTypeId = intId(body.seatTypeId, 'seatTypeId');
    const seatStatus = 'seatStatus' in body ? body.seatStatus : 'ACTIVE';
    if (!SEAT_STATUSES.includes(seatStatus)) throw invalid('seatStatus is invalid.');
    const rowPosition = 'rowPosition' in body ? boundedInt(body.rowPosition, 'rowPosition', 0, 999) : null;
    const columnPosition = 'columnPosition' in body ? boundedInt(body.columnPosition, 'columnPosition', 0, 999) : null;
    return { mode, rowLabel, seatNumber, seatCode, seatTypeId, seatStatus, rowPosition, columnPosition };
  }
  if (mode === 'ROW') {
    const keys = objectFields(body, ['mode', 'rowLabel', 'startSeatNumber', 'count', 'seatTypeId', 'seatStatus', 'rowPosition', 'startColumnPosition']);
    if (['rowLabel', 'count', 'seatTypeId'].some((field) => !keys.includes(field))) throw invalid('ROW mode requires rowLabel, count, and seatTypeId.');
    const rowLabel = seatRowLabel(body.rowLabel);
    const startSeatNumber = 'startSeatNumber' in body ? boundedInt(body.startSeatNumber, 'startSeatNumber', 1, 999) : 1;
    const count = boundedInt(body.count, 'count', 1, 50);
    if (startSeatNumber + count - 1 > 999) throw invalid('Seat numbers must not exceed 999.');
    const seatTypeId = intId(body.seatTypeId, 'seatTypeId');
    const seatStatus = 'seatStatus' in body ? body.seatStatus : 'ACTIVE';
    if (!SEAT_STATUSES.includes(seatStatus)) throw invalid('seatStatus is invalid.');
    const rowPosition = 'rowPosition' in body ? boundedInt(body.rowPosition, 'rowPosition', 0, 999) : null;
    const startColumnPosition = 'startColumnPosition' in body ? boundedInt(body.startColumnPosition, 'startColumnPosition', 0, 999) : null;
    return { mode, rowLabel, startSeatNumber, count, seatTypeId, seatStatus, rowPosition, startColumnPosition };
  }
  const keys = objectFields(body, ['mode', 'rowStart', 'rowCount', 'seatsPerRow', 'startSeatNumber', 'seatTypeId']);
  if (['rowStart', 'rowCount', 'seatsPerRow', 'seatTypeId'].some((field) => !keys.includes(field))) {
    throw invalid('GRID mode requires rowStart, rowCount, seatsPerRow, and seatTypeId.');
  }
  const rowStart = seatRowLabel(body.rowStart);
  if (!/^[A-Z]$/.test(rowStart)) throw invalid('rowStart must be a single ASCII letter A-Z.');
  const rowCount = boundedInt(body.rowCount, 'rowCount', 1, 26);
  if (rowStart.charCodeAt(0) + rowCount - 1 > 90) throw invalid('Generated rows must stay within A-Z.');
  const seatsPerRow = boundedInt(body.seatsPerRow, 'seatsPerRow', 1, 40);
  if (rowCount * seatsPerRow > 400) throw invalid('GRID mode creates at most 400 seats per request.');
  const startSeatNumber = 'startSeatNumber' in body ? boundedInt(body.startSeatNumber, 'startSeatNumber', 1, 999) : 1;
  if (startSeatNumber + seatsPerRow - 1 > 999) throw invalid('Seat numbers must not exceed 999.');
  const seatTypeId = intId(body.seatTypeId, 'seatTypeId');
  return { mode, rowStart, rowCount, seatsPerRow, startSeatNumber, seatTypeId };
}

export function parseSeatDeleteInput(body) {
  const keys = objectFields(body, ['seatIds']);
  if (!keys.includes('seatIds')) throw invalid('seatIds is required.');
  return { seatIds: seatIdList(body.seatIds) };
}
