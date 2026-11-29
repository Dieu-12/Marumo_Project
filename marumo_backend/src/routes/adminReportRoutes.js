import express from 'express';
import { HttpError } from '../utils/validation.js';
import { createSessionMiddleware } from '../middlewares/session.js';
import { createAdminReportController } from '../controllers/adminReportController.js';

export function createAdminReportRouter(repository, { now = Date.now, sessionTokens } = {}) {
  const router = express.Router();
  router.use(createSessionMiddleware(repository, sessionTokens, now));
  const controller = createAdminReportController(repository, { now });

  async function requireReportView(req, _res, next) {
    try {
      if (!await repository.hasReportPermission(req.session.userId, now())) {
        throw new HttpError(403, 'PERMISSION_DENIED', 'You do not have permission for this action.');
      }
      next();
    } catch (error) {
      next(error);
    }
  }

  router.get('/options', requireReportView, controller.options);
  router.get('/summary', requireReportView, controller.summary);
  router.get('/sales', requireReportView, controller.sales);
  return router;
}
