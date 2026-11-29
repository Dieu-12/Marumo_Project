import { createAdminReportService } from '../services/adminReportService.js';
import { parseReportSummaryQuery, parseReportSalesQuery } from '../utils/reportValidation.js';

export function createAdminReportController(repository, { now = Date.now } = {}) {
  const service = createAdminReportService(repository, { now });
  return {
    async options(req, res) {
      res.json({ branches: await service.options(req.session.userId) });
    },
    async summary(req, res) {
      res.json(await service.summary(req.session.userId, parseReportSummaryQuery(req.query)));
    },
    async sales(req, res) {
      res.json(await service.sales(req.session.userId, parseReportSalesQuery(req.query)));
    },
  };
}
