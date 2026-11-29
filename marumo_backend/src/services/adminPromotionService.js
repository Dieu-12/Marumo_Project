import { HttpError } from '../utils/validation.js';

export function createAdminPromotionService(repository, { now = Date.now } = {}) {
  return {
    list(actorUserId, query) {
      return repository.listPromotions({ userId: actorUserId, ...query, limit: query.limit + 1 }, now());
    },
    async detail(actorUserId, promoCodeId) {
      const promotion = await repository.findPromotionById({ userId: actorUserId, promoCodeId }, now());
      if (!promotion) throw new HttpError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
      return promotion;
    },
    create(actorUserId, input) {
      return repository.createPromotion({ userId: actorUserId, input }, now());
    },
    update(actorUserId, promoCodeId, fields) {
      return repository.updatePromotion({ userId: actorUserId, promoCodeId, fields }, now());
    },
  };
}
