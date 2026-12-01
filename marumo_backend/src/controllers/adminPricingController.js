import { HttpError } from '../utils/validation.js';
import { parsePricingId, parsePricingQuery, parsePricingRule, parsePricingOverride, parsePricingPreview, parsePromotionPricingPolicy } from '../utils/pricingValidation.js';

export function createAdminPricingController(repository, { now = Date.now } = {}) {
  const page = (rows, limit, key) => ({ [key]: rows.slice(0, limit), nextAfter: rows.length > limit ? rows[limit - 1].id : null });
  return {
    async options(req, res) {
      res.json(await repository.pricingOptions({ userId: req.session.userId }, now()));
    },
    rules(kind) {
      return {
        async list(req, res) {
          const query = parsePricingQuery(req.query);
          const rows = await repository.listPricingRules({ userId: req.session.userId, kind, ...query, limit: query.limit + 1 }, now());
          res.json(page(rows, query.limit, 'rules'));
        },
        async detail(req, res) {
          const rule = await repository.findPricingRule({ userId: req.session.userId, kind, id: parsePricingId(req.params.ruleId) }, now());
          if (!rule) throw new HttpError(404, 'PRICING_RULE_NOT_FOUND', 'Pricing rule not found.');
          res.json({ rule });
        },
        async create(req, res) {
          const rule = await repository.savePricingRule({ userId: req.session.userId, kind, input: parsePricingRule(req.body, kind) }, now());
          res.status(201).json({ rule });
        },
        async update(req, res) {
          const rule = await repository.savePricingRule({ userId: req.session.userId, kind, id: parsePricingId(req.params.ruleId), input: parsePricingRule(req.body, kind, true) }, now());
          res.json({ rule });
        },
        async disable(req, res) {
          const rule = await repository.savePricingRule({ userId: req.session.userId, kind, id: parsePricingId(req.params.ruleId), input: { isActive: false } }, now());
          res.json({ rule });
        },
      };
    },
    async overrides(req, res) {
      const overrides = await repository.listPricingOverrides({ userId: req.session.userId, showtimeId: parsePricingId(req.params.showtimeId) }, now());
      res.json({ overrides });
    },
    async createOverride(req, res) {
      const override = await repository.savePricingOverride({ userId: req.session.userId, showtimeId: parsePricingId(req.params.showtimeId), input: parsePricingOverride(req.body) }, now());
      res.status(201).json({ override });
    },
    async updateOverride(req, res) {
      const override = await repository.savePricingOverride({ userId: req.session.userId, showtimeId: parsePricingId(req.params.showtimeId), id: parsePricingId(req.params.ruleId), input: parsePricingOverride(req.body, true) }, now());
      res.json({ override });
    },
    async seats(req, res) {
      const seats = await repository.listPricingShowtimeSeats({ userId: req.session.userId, showtimeId: parsePricingId(req.params.showtimeId) }, now());
      res.json({ seats });
    },
    async preview(req, res) {
      const input = parsePricingPreview(req.body);
      const quote = await repository.quoteTicketPricing({ ...input, preview: true }, now());
      res.json({ quote });
    },
    async history(req, res) {
      const query = parsePricingQuery(req.query);
      const rows = await repository.listPricingHistory({ userId: req.session.userId, ...query, limit: query.limit + 1 }, now());
      res.json(page(rows, query.limit, 'history'));
    },
    async promotionPolicy(req, res) {
      const policy = await repository.findPromotionPricingPolicy({ userId: req.session.userId, id: parsePricingId(req.params.promotionId) }, now());
      res.json({ policy });
    },
    async updatePromotionPolicy(req, res) {
      const policy = await repository.updatePromotionPricingPolicy({ userId: req.session.userId, id: parsePricingId(req.params.promotionId), input: parsePromotionPricingPolicy(req.body) }, now());
      res.json({ policy });
    },
  };
}
