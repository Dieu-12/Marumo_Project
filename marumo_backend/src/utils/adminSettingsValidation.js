import { MAX_HOLD_MINUTES } from '../constants/booking.js';
import { MAX_BIGINT_ID } from '../constants/ids.js';
import { HttpError } from './validation.js';

export const ADMIN_SETTING_DEFINITIONS = Object.freeze({
  BOOKING_HOLD_MINUTES: Object.freeze({
    valueType: 'INTEGER',
    scopes: Object.freeze(['SYSTEM', 'BRANCH']),
    minimum: 1,
    maximum: MAX_HOLD_MINUTES,
    label: 'Seat hold duration',
  }),
  LOYALTY_EARN_VND_PER_POINT: Object.freeze({
    valueType: 'INTEGER',
    scopes: Object.freeze(['SYSTEM']),
    minimum: 1,
    maximum: 2147483647,
    label: 'VND earned per Marumo Point',
  }),
  LOYALTY_REDEEM_VND_PER_POINT: Object.freeze({
    valueType: 'INTEGER',
    scopes: Object.freeze(['SYSTEM']),
    minimum: 1,
    maximum: 2147483647,
    label: 'VND paid per Marumo Point',
  }),
});

function invalid(message) {
  return new HttpError(400, 'INVALID_INPUT', message);
}

function object(value, allowedFields, requiredFields) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('Request data must be an object.');
  }
  const keys = Object.keys(value);
  if (keys.some((key) => !allowedFields.includes(key)) || requiredFields.some((key) => !keys.includes(key))) {
    throw invalid('Request fields are invalid.');
  }
}

function parseBranchId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > MAX_BIGINT_ID) {
    throw invalid('branchId must be a positive BIGINT string.');
  }
  return value;
}

function parseSettings(settings, branchId) {
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw invalid('settings must be an object.');
  }
  const entries = Object.entries(settings);
  if (entries.length === 0) throw invalid('settings must not be empty.');
  const parsed = {};
  for (const [key, value] of entries) {
    if (!Object.hasOwn(ADMIN_SETTING_DEFINITIONS, key)) throw invalid(`Setting ${key} is not allowed in this scope.`);
    const definition = ADMIN_SETTING_DEFINITIONS[key];
    const scope = branchId === null ? 'SYSTEM' : 'BRANCH';
    if (!definition.scopes.includes(scope)) throw invalid(`Setting ${key} is not allowed in this scope.`);
    if (scope === 'BRANCH' && value === null && key === 'BOOKING_HOLD_MINUTES') {
      parsed[key] = null;
      continue;
    }
    if (!Number.isSafeInteger(value) || value < definition.minimum || value > definition.maximum) {
      throw invalid(`${key} must be an integer between ${definition.minimum} and ${definition.maximum}.`);
    }
    parsed[key] = value;
  }
  return parsed;
}

export function parseAdminSettingsQuery(query) {
  object(query, ['branchId'], []);
  return { branchId: query.branchId === undefined ? null : parseBranchId(query.branchId) };
}

export function parseAdminSettingsUpdate(body) {
  object(body, ['branchId', 'settings'], ['settings']);
  const branchId = body.branchId === undefined || body.branchId === null ? null : parseBranchId(body.branchId);
  return { branchId, settings: parseSettings(body.settings, branchId) };
}
