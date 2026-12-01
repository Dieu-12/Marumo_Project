export const EMPTY_BRANCH_FORM = {
  code: '',
  name: '',
  phone: '',
  email: '',
  description: '',
  status: 'INACTIVE',
};

export const EMPTY_AUDITORIUM_FORM = {
  code: '',
  name: '',
  roomTypeId: '',
  formatIds: [],
  description: '',
  screenWidth: '',
  screenHeight: '',
  isActive: true,
};

export const EMPTY_OPTIONS = { roomTypes: [], formats: [] };
export const READY_WRITE = { phase: 'ready', snapshot: null };

export function sameField(left, right) {
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value) => right.includes(value));
  }
  return left === right;
}

export function changedFields(payload, original) {
  return Object.fromEntries(Object.entries(payload).filter(([key, value]) => !sameField(value, original[key])));
}

export function matchesPayload(record, payload) {
  return Object.entries(payload).every(([key, value]) => sameField(record[key], key === 'code' ? value.toUpperCase() : value));
}

export function startRequest(requests, key) {
  requests.current[key]?.abort();
  const controller = new AbortController();
  requests.current[key] = controller;
  return controller;
}

export function sortById(rows) {
  return [...rows].sort((left, right) => {
    const leftId = BigInt(left.id);
    const rightId = BigInt(right.id);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
}

export function formatBranchPayload(values, create) {
  const branch = {
    name: values.name.trim(),
    phone: values.phone.trim() || null,
    email: values.email.trim() || null,
    description: values.description.trim() || null,
    status: values.status,
  };
  if (create) branch.code = values.code.trim();
  return branch;
}

export function formatAuditoriumPayload(values, create) {
  const auditorium = {
    name: values.name.trim(),
    roomTypeId: Number(values.roomTypeId),
    formatIds: values.formatIds.map(Number),
    description: values.description.trim() || null,
    screenWidth: values.screenWidth === '' ? null : Number(values.screenWidth),
    screenHeight: values.screenHeight === '' ? null : Number(values.screenHeight),
    isActive: values.isActive,
  };
  if (create) auditorium.code = values.code.trim();
  return auditorium;
}
