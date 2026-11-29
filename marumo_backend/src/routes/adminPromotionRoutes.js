import express from 'express';
import { HttpError } from '../utils/validation.js';
import { createSessionMiddleware, createWriteProof } from '../middlewares/session.js';
import { createAdminPromotionController } from '../controllers/adminPromotionController.js';

export function createAdminPromotionRouter(repository, { now = Date.now, allowedOrigins = [], sessionTokens } = {}) {
  const router = express.Router();
  const requireWriteProof = createWriteProof(allowedOrigins);
  router.use(createSessionMiddleware(repository, sessionTokens, now));
  const controller = createAdminPromotionController(repository, { now });

  function requirePromotionView(...permissions) {
    return async (req, _res, next) => {
      try {
        const at = now();
        for (const permission of permissions) {
          if (!await repository.hasPromotionPermission(req.session.userId, permission, at)) {
            throw new HttpError(403, 'PERMISSION_DENIED', 'You do not have permission for this action.');
          }
        }
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  function requireGlobalPermissions(...permissions) {
    return async (req, _res, next) => {
      try {
        for (const permission of permissions) {
          if (!await repository.hasGlobalPermission(req.session.userId, permission)) {
            throw new HttpError(403, 'PERMISSION_DENIED', 'You do not have permission for this action.');
          }
        }
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  router.get('/', requirePromotionView('promotion.view'), controller.list);
  router.get('/:promoCodeId', requirePromotionView('promotion.view'), controller.detail);
  router.post('/', requireGlobalPermissions('promotion.view', 'promotion.create'), requireWriteProof, controller.create);
  router.patch('/:promoCodeId', requireGlobalPermissions('promotion.view', 'promotion.update'), requireWriteProof, controller.update);
  return router;
}
