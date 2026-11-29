import { createAdminPromotionService } from '../services/adminPromotionService.js';
import { parseAdminPromotionQuery, parsePromotionId, parsePromotionCreate, parsePromotionUpdate } from '../utils/promotionValidation.js';

export function createAdminPromotionController(repository, { now = Date.now } = {}) {
  const service = createAdminPromotionService(repository, { now });
  return {
    async list(req, res) {
      const query = parseAdminPromotionQuery(req.query);
      const rows = await service.list(req.session.userId, query);
      const promotions = rows.slice(0, query.limit);
      res.json({ promotions, nextAfter: rows.length > query.limit ? promotions.at(-1).id : null });
    },
    async detail(req, res) {
      res.json({ promotion: await service.detail(req.session.userId, parsePromotionId(req.params.promoCodeId)) });
    },
    async create(req, res) {
      res.status(201).json({ promotion: await service.create(req.session.userId, parsePromotionCreate(req.body)) });
    },
    async update(req, res) {
      res.json({ promotion: await service.update(req.session.userId, parsePromotionId(req.params.promoCodeId), parsePromotionUpdate(req.body)) });
    },
  };
}
