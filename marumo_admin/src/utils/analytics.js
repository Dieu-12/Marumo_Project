export function sortRecords(records, sortKey, sortDirection = 'asc') {
  if (!sortKey || !Array.isArray(records)) return records || [];
  const dir = sortDirection === 'desc' ? -1 : 1;
  return [...records].sort((a, b) => {
    const valA = a?.[sortKey];
    const valB = b?.[sortKey];
    if (valA == null && valB == null) return 0;
    if (valA == null) return 1;
    if (valB == null) return -1;
    if (typeof valA === 'number' && typeof valB === 'number') {
      return (valA - valB) * dir;
    }
    return String(valA).localeCompare(String(valB), undefined, { numeric: true }) * dir;
  });
}

export function paginateRecords(records, page = 1, pageSize = 8) {
  const list = Array.isArray(records) ? records : [];
  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: list.slice(start, start + pageSize),
    page: safePage,
    pageSize,
    totalItems,
    totalPages,
    startIndex: totalItems === 0 ? 0 : start + 1,
    endIndex: Math.min(start + pageSize, totalItems),
  };
}
