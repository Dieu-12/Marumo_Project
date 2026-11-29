import express from 'express';
import { HttpError } from '../utils/validation.js';
import { createSessionMiddleware, createWriteProof } from '../middlewares/session.js';
import { createAdminSettingsController } from '../controllers/adminSettingsController.js';

export function createAdminSettingsRouter(repository, { now = Date.now, allowedOrigins = [], sessionTokens } = {}) {
  const router = express.Router();
  const requireWriteProof = createWriteProof(allowedOrigins);
  router.use(createSessionMiddleware(repository, sessionTokens, now));
  const controller = createAdminSettingsController(repository, { now });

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

  router.get('/options', requireGlobalPermissions('setting.view'), controller.options);
  router.get('/', requireGlobalPermissions('setting.view'), controller.list);
  router.patch('/', requireGlobalPermissions('setting.view', 'setting.update'), requireWriteProof, controller.update);
  return router;
}
