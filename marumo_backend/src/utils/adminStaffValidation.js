import { HttpError, normalizeEmail } from './validation.js';
import { objectFields } from './catalogValidation.js';
import { MAX_BIGINT_ID } from '../constants/ids.js';

export const STAFF_ROLE_CODES = ['MANAGER', 'STAFF'];
export const STAFF_ASSIGNMENT_STATUSES = ['ACTIVE', 'SUSPENDED', 'REVOKED'];

function invalid(message) {
  return new HttpError(400, 'INVALID_INPUT', message);
}

export function parseStaffAssignmentId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > MAX_BIGINT_ID) {
    throw invalid('Assignment ID must be a positive decimal BIGINT string.');
  }
  return value;
}

export function parseStaffAssignmentsQuery(query) {
  objectFields(query, ['limit', 'after', 'branchId', 'status', 'roleCode', 'q']);
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) {
    throw invalid('limit must be an integer from 1 to 100.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('limit must be an integer from 1 to 100.');
  const result = { limit };
  if (query.after !== undefined) result.after = parseStaffAssignmentId(query.after);
  if (query.branchId !== undefined) result.branchId = parseStaffAssignmentId(query.branchId);
  if (query.status !== undefined) {
    if (!STAFF_ASSIGNMENT_STATUSES.includes(query.status)) throw invalid('status is invalid.');
    result.status = query.status;
  }
  if (query.roleCode !== undefined) {
    if (!STAFF_ROLE_CODES.includes(query.roleCode)) throw invalid('roleCode is invalid.');
    result.roleCode = query.roleCode;
  }
  if (query.q !== undefined) {
    if (typeof query.q !== 'string' || query.q.trim().length < 1 || query.q.trim().length > 120) {
      throw invalid('q must contain 1 to 120 characters after trimming.');
    }
    result.q = query.q.trim();
  }
  return result;
}

function timestamp(value, key) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?(Z|[+-][0-9]{2}:[0-9]{2})$/.test(value)) {
    throw invalid(`${key} must be an ISO 8601 datetime with a UTC offset.`);
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw invalid(`${key} is not a real datetime.`);
  parsed.setUTCMilliseconds(0);
  return parsed.toISOString();
}

export function parseStaffAssignmentCreate(body) {
  objectFields(body, ['email', 'branchId', 'roleCode', 'startsAt', 'endsAt']);
  const assignment = {
    email: normalizeEmail(body.email),
    branchId: parseStaffAssignmentId(body.branchId),
    roleCode: body.roleCode,
    startsAt: body.startsAt === undefined || body.startsAt === null ? null : timestamp(body.startsAt, 'startsAt'),
    endsAt: body.endsAt === undefined || body.endsAt === null ? null : timestamp(body.endsAt, 'endsAt'),
  };
  if (!STAFF_ROLE_CODES.includes(assignment.roleCode)) throw invalid('roleCode must be MANAGER or STAFF.');
  if (assignment.startsAt !== null && assignment.endsAt !== null && assignment.endsAt <= assignment.startsAt) {
    throw invalid('endsAt must be after startsAt.');
  }
  return assignment;
}

export function parseStaffAssignmentStatusUpdate(body) {
  objectFields(body, ['status']);
  if (!STAFF_ASSIGNMENT_STATUSES.includes(body.status)) throw invalid('status is invalid.');
  return { status: body.status };
}
