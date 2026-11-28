import { HttpError } from './validation.js';
import { objectFields } from './catalogValidation.js';
import { MAX_BIGINT_ID } from '../constants/ids.js';

export const ADMIN_USER_STATUSES = ['PENDING', 'ACTIVE', 'DISABLED'];

function invalid(message) {
  return new HttpError(400, 'INVALID_INPUT', message);
}

export function parseUserId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > MAX_BIGINT_ID) {
    throw invalid('User ID must be a positive decimal BIGINT string.');
  }
  return value;
}

export function parseAdminUserQuery(query) {
  objectFields(query, ['limit', 'after', 'status', 'q']);
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) {
    throw invalid('limit must be an integer from 1 to 100.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('limit must be an integer from 1 to 100.');
  const result = { limit };
  if (query.after !== undefined) result.after = parseUserId(query.after);
  if (query.status !== undefined) {
    if (!ADMIN_USER_STATUSES.includes(query.status)) throw invalid('status is invalid.');
    result.status = query.status;
  }
  if (query.q !== undefined) {
    if (typeof query.q !== 'string' || query.q.trim().length < 1 || query.q.trim().length > 120) {
      throw invalid('q must contain 1 to 120 characters after trimming.');
    }
    result.q = query.q.trim();
  }
  return result;
}

export function parseUserStatusUpdate(body) {
  objectFields(body, ['status']);
  if (!ADMIN_USER_STATUSES.includes(body.status)) throw invalid('status is invalid.');
  if (body.status === 'PENDING') throw invalid('status must be ACTIVE or DISABLED.');
  return { status: body.status };
}
