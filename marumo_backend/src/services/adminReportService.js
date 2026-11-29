import { buildReportBuckets, resolveReportWindow, resolvePreviousReportWindow } from '../utils/reportValidation.js';

export function createAdminReportService(repository, { now = Date.now } = {}) {
  function prepare(window) {
    const at = now();
    const resolved = resolveReportWindow(window, at);
    const list = buildReportBuckets(window, resolved);
    return {
      at,
      buckets: { from: resolved.from, to: resolved.to, bucketKind: resolved.bucketKind, list },
    };
  }

  return {
    async options(actorUserId) {
      return repository.listReportBranches(actorUserId, now());
    },
    async summary(actorUserId, { window, branchId }) {
      const { at, buckets } = prepare(window);
      return repository.readReportSummary({ userId: actorUserId, window, branchId, buckets }, at);
    },
    async sales(actorUserId, { window, branchId }) {
      const { at, buckets } = prepare(window);
      const previous = resolvePreviousReportWindow(window, at);
      return repository.readReportSales({ userId: actorUserId, window, branchId, buckets, previous }, at);
    },
  };
}
