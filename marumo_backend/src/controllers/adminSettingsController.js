import { createAdminSettingsService } from '../services/adminSettingsService.js';
import { parseAdminSettingsQuery, parseAdminSettingsUpdate } from '../utils/adminSettingsValidation.js';

export function createAdminSettingsController(repository, { now = Date.now } = {}) {
  const service = createAdminSettingsService(repository, { now });
  return {
    async options(_req, res) {
      res.json({ branches: await service.listBranches() });
    },
    async list(req, res) {
      const { branchId } = parseAdminSettingsQuery(req.query);
      res.json(await service.list(branchId));
    },
    async update(req, res) {
      const input = parseAdminSettingsUpdate(req.body);
      res.json(await service.update(req.session.userId, input));
    },
  };
}
