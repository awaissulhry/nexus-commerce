/**
 * The eight replenishment automation rule templates (W4.4) as plain data: no prisma, no env, no db.js, so a local seed
 * script can build its rules from them (ISR v2, LEAD 754: scripts/isr2/seed-replenishment.mts) without loading the root
 * .env. The seeder (`automation-rule-templates.service.ts`) re-exports them.
 */

export interface AutomationRuleTemplate {
  name: string
  description: string
  domain: string
  trigger: string
  conditions: object[]
  actions: object[]
  maxExecutionsPerDay: number | null
  maxValueCentsEur: number | null
}

export const TEMPLATES: AutomationRuleTemplate[] = [
  {
    name: 'Auto-approve small orders',
    description:
      'Recommendation under €500 from a trusted supplier (>1y, >95% on-time) and SKU has >180d order history. Replaces R.6 env-var ceilings with operator-tunable rule.',
    domain: 'replenishment',
    trigger: 'recommendation_generated',
    conditions: [
      { field: 'recommendation.totalCents', op: 'lt', value: 50000 },
      { field: 'supplier.onTimeRate', op: 'gte', value: 0.95 },
      { field: 'supplier.relationshipMonths', op: 'gte', value: 12 },
      { field: 'product.daysOfHistory', op: 'gte', value: 180 },
    ],
    actions: [
      { type: 'auto_approve_recommendation' },
      { type: 'notify', target: 'operator', message: 'Auto-approved small recommendation' },
    ],
    maxExecutionsPerDay: 50,
    maxValueCentsEur: 100000, // €1,000/day cap as a safety net
  },
  {
    name: 'Auto-generate PO from auto-approved recommendations',
    description:
      'After a recommendation has been auto-approved (status=ACTED via rule 1) and the supplier has autoTriggerEnabled, create a one-line DRAFT PO. Lands in /fulfillment/purchase-orders for R.7 review/approve/submit. Standalone PO per rule firing — no batch grouping with other recs.',
    domain: 'replenishment',
    trigger: 'recommendation_generated',
    conditions: [
      { field: 'recommendation.totalCents', op: 'lt', value: 50000 },
      { field: 'supplier.autoTriggerEnabled', op: 'eq', value: true },
      { field: 'product.abcClass', op: 'in', value: ['A', 'B'] },
    ],
    actions: [
      { type: 'create_po_from_recommendation' },
      {
        type: 'notify',
        target: 'operator',
        message: 'Auto-generated DRAFT PO from rule trigger',
      },
    ],
    maxExecutionsPerDay: 100,
    maxValueCentsEur: 2000000, // €20K/day matches R.6 default ceiling
  },
  {
    name: 'Stockout emergency response',
    description:
      'A-class SKU stockout imminent (<3d cover) with a backup supplier available. Premium price acceptable to keep revenue flowing.',
    domain: 'replenishment',
    trigger: 'stockout_imminent',
    conditions: [
      { field: 'recommendation.urgency', op: 'in', value: ['CRITICAL'] },
      { field: 'product.abcClass', op: 'eq', value: 'A' },
      { field: 'product.daysOfStockLeft', op: 'lt', value: 3 },
      { field: 'supplier.backupAvailable', op: 'eq', value: true },
    ],
    actions: [
      { type: 'create_po', supplierStrategy: 'fastest' },
      { type: 'notify', target: 'operator', message: 'Emergency PO triggered for A-class stockout risk' },
    ],
    maxExecutionsPerDay: 20,
    maxValueCentsEur: 500000, // €5K/day per emergency
  },
  {
    name: 'Demand spike detection',
    description:
      '7-day velocity >2x trailing baseline with confidence interval excluding baseline. Alert only — operator decides whether to adjust the forecast or stock up.',
    domain: 'replenishment',
    trigger: 'demand_spike_detected',
    conditions: [
      { field: 'spike.velocityRatio', op: 'gte', value: 2.0 },
      { field: 'spike.confidenceExcludesBaseline', op: 'eq', value: true },
    ],
    actions: [
      {
        type: 'notify',
        target: 'operator',
        message: 'Demand spike detected — review forecast for adjustment',
      },
    ],
    maxExecutionsPerDay: 50,
    maxValueCentsEur: null,
  },
  {
    name: 'Overstock protection',
    description:
      'Days of inventory >180 with declining trend pauses auto-reorder for that SKU and suggests review. Prevents working capital from getting trapped on slow movers.',
    domain: 'replenishment',
    trigger: 'recommendation_generated',
    conditions: [
      { field: 'product.daysOfStockLeft', op: 'gt', value: 180 },
      { field: 'product.velocityTrend', op: 'lt', value: 0 },
    ],
    actions: [
      // RP-5c — really holds: ReplenishmentRule.autoTriggerEnabled = false for the SKU, audited (was log_only).
      { type: 'hold_auto_reorder', tag: 'OVERSTOCK_PAUSE' },
      { type: 'notify', target: 'operator', message: 'Overstock detected — auto-reorder paused' },
    ],
    maxExecutionsPerDay: 100,
    maxValueCentsEur: null,
  },
  {
    name: 'Auto-rebalance across locations',
    description:
      'Stock imbalance >50% across active locations triggers a transfer recommendation. Avoids stockout in one warehouse while another has surplus.',
    domain: 'replenishment',
    trigger: 'imbalance_detected',
    conditions: [
      { field: 'imbalance.ratio', op: 'gte', value: 0.5 },
      { field: 'imbalance.surplusLocation', op: 'exists' },
      { field: 'imbalance.shortageLocation', op: 'exists' },
    ],
    actions: [
      { type: 'log_only', tag: 'TRANSFER_SUGGESTED' },
      { type: 'notify', target: 'operator', message: 'Cross-location transfer recommended' },
    ],
    maxExecutionsPerDay: 30,
    maxValueCentsEur: null,
  },
  {
    name: 'Auto-markdown slow movers',
    description:
      'Days of inventory >120 with declining velocity suggests a 10% markdown to /pricing. Hand-off only; pricing rules engine decides whether to apply.',
    domain: 'replenishment',
    trigger: 'cron_tick',
    conditions: [
      { field: 'product.daysOfStockLeft', op: 'gt', value: 120 },
      { field: 'product.velocityTrend', op: 'lt', value: 0 },
      { field: 'product.abcClass', op: 'in', value: ['B', 'C'] },
    ],
    actions: [
      { type: 'log_only', tag: 'MARKDOWN_SUGGESTED', percentDiscount: 10 },
      { type: 'notify', target: 'operator', message: 'Slow-mover markdown suggested (10%)' },
    ],
    maxExecutionsPerDay: 50,
    maxValueCentsEur: null,
  },
  {
    name: 'Auto-disposal dead stock',
    description:
      'ABC class D (no sales in the ABC window) and no stock movement in 365 days suggests a write-off. Surfaces to /reports → tax/inventory write-off workflow. Never executes — operator confirms.',
    domain: 'replenishment',
    trigger: 'cron_tick',
    // RP-5d — the two facts the evaluator knows for every product: Product.abcClass (the weekly ABC job writes D for
    // zero sales) and the last StockMovement. The former "forecastedDemand90d = 0" check never matched a dead SKU:
    // dead SKUs have no forecast rows, and no row is unknown, not zero.
    conditions: [
      { field: 'product.abcClass', op: 'eq', value: 'D' },
      { field: 'product.daysSinceLastMovement', op: 'gte', value: 365 },
    ],
    actions: [
      { type: 'log_only', tag: 'DISPOSAL_CANDIDATE' },
      { type: 'notify', target: 'operator', message: 'Dead-stock disposal candidate' },
    ],
    maxExecutionsPerDay: 20,
    maxValueCentsEur: null,
  },
]
