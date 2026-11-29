import { HttpError } from './validation.js';

export const REPORT_WINDOWS = new Set(['day', 'week', 'month', 'year']);

const BIGINT_ID = /^[1-9][0-9]*$/;

export function parseReportWindow(value, name) {
  if (!REPORT_WINDOWS.has(value)) {
    throw new HttpError(400, 'INVALID_INPUT', `${name} must be one of day, week, month, year.`);
  }
  return value;
}

export function parseReportBranchId(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !BIGINT_ID.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new HttpError(400, 'INVALID_INPUT', 'branchId must be a positive integer identifier.');
  }
  return value;
}

export function parseReportSummaryQuery(query) {
  return {
    window: parseReportWindow(query.window, 'window'),
    branchId: parseReportBranchId(query.branchId),
  };
}

export function parseReportSalesQuery(query) {
  return {
    window: parseReportWindow(query.period, 'period'),
    branchId: parseReportBranchId(query.branchId),
  };
}

export function resolveReportWindow(window, at) {
  const instant = new Date(at);
  const saigon = new Date(instant.getTime() + 7 * 3600 * 1000);
  const startOfLocalDay = (date) => {
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    return new Date(start - 7 * 3600 * 1000);
  };
  const todayLocalMidnight = startOfLocalDay(saigon);
  const shiftLocalMonths = (months) => {
    const target = new Date(saigon.getTime());
    target.setUTCDate(1);
    target.setUTCMonth(target.getUTCMonth() + months);
    return target;
  };
  let from;
  let bucketKind;
  if (window === 'day') {
    from = todayLocalMidnight;
    bucketKind = 'hour';
  } else if (window === 'week') {
    from = new Date(todayLocalMidnight.getTime() - 6 * 24 * 3600 * 1000);
    bucketKind = 'day';
  } else if (window === 'month') {
    from = startOfLocalDay(shiftLocalMonths(0));
    bucketKind = 'day';
  } else {
    const january = shiftLocalMonths(0);
    from = new Date(Date.UTC(january.getUTCFullYear(), 0, 1) - 7 * 3600 * 1000);
    bucketKind = 'month';
  }
  const to = instant;
  return { from, to, bucketKind, todayLocalMidnight, saigon };
}

export function resolvePreviousReportWindow(window, at) {
  const { from } = resolveReportWindow(window, at);
  const to = new Date(from.getTime() - 1);
  let previousFrom;
  if (window === 'day') previousFrom = new Date(from.getTime() - 24 * 3600 * 1000);
  else if (window === 'week') previousFrom = new Date(from.getTime() - 7 * 24 * 3600 * 1000);
  else if (window === 'month') {
    const saigonFrom = new Date(from.getTime() + 7 * 3600 * 1000);
    const previous = new Date(saigonFrom.getTime());
    previous.setUTCDate(1);
    previous.setUTCMonth(previous.getUTCMonth() - 1);
    previousFrom = new Date(Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth(), 1) - 7 * 3600 * 1000);
  } else {
    const saigonFrom = new Date(from.getTime() + 7 * 3600 * 1000);
    previousFrom = new Date(Date.UTC(saigonFrom.getUTCFullYear() - 1, 0, 1) - 7 * 3600 * 1000);
  }
  return { from: previousFrom, to };
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function localParts(instant) {
  const local = new Date(instant.getTime() + 7 * 3600 * 1000);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
  };
}

export function buildReportBuckets(window, { from, to, bucketKind }) {
  const buckets = [];
  if (bucketKind === 'hour') {
    for (let hour = 0; hour < 24; hour += 1) {
      const startsAt = new Date(from.getTime() + hour * 3600 * 1000);
      buckets.push({ index: hour, label: `${pad(hour)}:00`, startsAt });
    }
    return buckets;
  }
  if (bucketKind === 'day') {
    const saigonFrom = new Date(from.getTime() + 7 * 3600 * 1000);
    const saigonTo = window === 'month'
      ? new Date(Date.UTC(saigonFrom.getUTCFullYear(), saigonFrom.getUTCMonth() + 1, 0))
      : new Date(to.getTime() + 7 * 3600 * 1000);
    let cursor = new Date(Date.UTC(saigonFrom.getUTCFullYear(), saigonFrom.getUTCMonth(), saigonFrom.getUTCDate()));
    const endLocal = Date.UTC(saigonTo.getUTCFullYear(), saigonTo.getUTCMonth(), saigonTo.getUTCDate());
    let index = 0;
    while (Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate()) <= endLocal) {
      const startsAt = new Date(cursor.getTime() - 7 * 3600 * 1000);
      buckets.push({
        index,
        label: `${pad(cursor.getUTCDate())}/${pad(cursor.getUTCMonth() + 1)}`,
        startsAt,
      });
      cursor = new Date(cursor.getTime() + 24 * 3600 * 1000);
      index += 1;
    }
    return buckets;
  }
  const saigonFrom = new Date(from.getTime() + 7 * 3600 * 1000);
  for (let month = 0; month < 12; month += 1) {
    const startsAt = new Date(Date.UTC(saigonFrom.getUTCFullYear(), month, 1) - 7 * 3600 * 1000);
    buckets.push({ index: month, label: `T${month + 1}`, startsAt });
  }
  return buckets;
}
