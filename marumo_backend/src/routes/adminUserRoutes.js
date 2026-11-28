import express from 'express';
import { HttpError } from '../utils/validation.js';
import { createSessionMiddleware, createWriteProof } from '../middlewares/session.js';
import { createAdminUserController } from '../controllers/adminUserController.js';

export function createAdminUserRouter(repository, { now = Date.now, allowedOrigins = [], sessionTokens } = {}) {
  const router = express.Router();
  const requireWriteProof = createWriteProof(allowedOrigins);
  router.use(createSessionMiddleware(repository, sessionTokens, now));
  const controller = createAdminUserController(repository, { now });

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

  router.get('/', requireGlobalPermissions('user.view'), controller.list);
  router.get('/:userId', requireGlobalPermissions('user.view'), controller.detail);
  router.patch('/:userId', requireGlobalPermissions('user.view', 'user.update'), requireWriteProof, controller.update);
  return router;
}
