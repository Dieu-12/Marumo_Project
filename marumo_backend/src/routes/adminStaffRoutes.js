import express from 'express';
import { HttpError } from '../utils/validation.js';
import { createSessionMiddleware, createWriteProof } from '../middlewares/session.js';
import { createAdminStaffController } from '../controllers/adminStaffController.js';

export function createAdminStaffRouter(repository, { now = Date.now, allowedOrigins = [], sessionTokens } = {}) {
  const router = express.Router();
  const requireWriteProof = createWriteProof(allowedOrigins);
  router.use(createSessionMiddleware(repository, sessionTokens, now));
  const controller = createAdminStaffController(repository, { now });

  function requireStaffPermissions(...permissions) {
    return async (req, _res, next) => {
      try {
        const at = now();
        for (const permission of permissions) {
          if (!await repository.hasStaffPermission(req.session.userId, permission, at)) {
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

  router.get('/options', requireStaffPermissions('staff.view'), controller.options);
  router.get('/assignments', requireStaffPermissions('staff.view'), controller.list);
  router.get('/assignments/:assignmentId', requireStaffPermissions('staff.view'), controller.detail);
  router.post('/assignments', requireGlobalPermissions('staff.view', 'staff.create'), requireWriteProof, controller.create);
  router.patch('/assignments/:assignmentId', requireGlobalPermissions('staff.view', 'staff.update'), requireWriteProof, controller.update);
  return router;
}
