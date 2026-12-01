import express from 'express';
import { HttpError } from '../utils/validation.js';
import { createSessionMiddleware, createWriteProof } from '../middlewares/session.js';
import { createAdminPricingController } from '../controllers/adminPricingController.js';

export function createAdminPricingRouter(repository, { now = Date.now, allowedOrigins = [], sessionTokens } = {}) {
  const router = express.Router();
  const requireWriteProof = createWriteProof(allowedOrigins);
  router.use(createSessionMiddleware(repository, sessionTokens, now));
  const controller = createAdminPricingController(repository, { now });
  const permit = (...permissions) => async (req, _res, next) => {
    try {
      if (!await repository.hasPricingPermission(req.session.userId, permissions, now())) throw new HttpError(403, 'PERMISSION_DENIED', 'You do not have permission for this action.');
      next();
    } catch (error) {
      next(error);
    }
  };
  const view = permit('showtime.view', 'showtime.create', 'showtime.update');
  const create = permit('showtime.create');
  const update = permit('showtime.update', 'showtime.create');
  router.get('/options', view, controller.options);
  for (const [path, kind] of [['rules', 'base'], ['surcharges', 'surcharge']]) {
    const handlers = controller.rules(kind);
    router.get(`/${path}`, view, handlers.list);
    router.get(`/${path}/:ruleId`, view, handlers.detail);
    router.post(`/${path}`, create, requireWriteProof, handlers.create);
    router.patch(`/${path}/:ruleId`, update, requireWriteProof, handlers.update);
    router.delete(`/${path}/:ruleId`, update, requireWriteProof, handlers.disable);
  }
  router.get('/showtimes/:showtimeId/seats', view, controller.seats);
  router.post('/preview', view, requireWriteProof, controller.preview);
  router.get('/history', view, controller.history);
  router.get('/showtimes/:showtimeId/overrides', view, controller.overrides);
  router.post('/showtimes/:showtimeId/overrides', create, requireWriteProof, controller.createOverride);
  router.patch('/showtimes/:showtimeId/overrides/:ruleId', update, requireWriteProof, controller.updateOverride);
  router.get('/promotions/:promotionId/policy', permit('promotion.view', 'promotion.create', 'promotion.update'), controller.promotionPolicy);
  router.patch('/promotions/:promotionId/policy', permit('promotion.create', 'promotion.update'), requireWriteProof, controller.updatePromotionPolicy);
  return router;
}
