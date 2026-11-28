import { createAdminUserService } from '../services/adminUserService.js';
import { parseAdminUserQuery, parseUserId, parseUserStatusUpdate } from '../utils/adminUserValidation.js';

export function createAdminUserController(repository, { now = Date.now } = {}) {
  const service = createAdminUserService(repository, { now });
  return {
    async list(req, res) {
      const query = parseAdminUserQuery(req.query);
      const rows = await service.list(query);
      const users = rows.slice(0, query.limit);
      res.json({ users, nextAfter: rows.length > query.limit ? users.at(-1).id : null });
    },
    async detail(req, res) {
      res.json({ user: await service.detail(parseUserId(req.params.userId)) });
    },
    async update(req, res) {
      res.json({ user: await service.update(req.session.userId, parseUserId(req.params.userId), parseUserStatusUpdate(req.body)) });
    },
  };
}
