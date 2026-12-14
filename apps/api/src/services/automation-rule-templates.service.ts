/**
 * W4.4 — Pre-built automation rule templates.
 *
 * Eight rules covering the most-requested replenishment automations.
 * All seed as enabled=false + dryRun=true so the operator reviews
 * each one in the rule builder before activating. Idempotent — keyed
 * on (name, domain) so re-running the seeder is safe.
 *
 * Categories:
 *   1. AUTO-APPROVE small orders                — replaces R.6's env vars
 *   2. AUTO-GENERATE PO from approved           — frees R.7 transition
 *   3. STOCKOUT EMERGENCY RESPONSE              — speed > cost when empty
 *   4. DEMAND SPIKE DETECTION                   — flag for human review
 *   5. OVERSTOCK PROTECTION                     — pause auto-reorder
 *   6. AUTO-REBALANCE across locations          — cross-warehouse hint
 *   7. AUTO-MARKDOWN slow movers                — handoff to /pricing
 *   8. AUTO-DISPOSAL dead stock                 — write-off candidate
 *
 * The conditions DSL references trigger-payload fields the evaluator
 * populates (automation-rule-evaluator.job.ts builds every trigger's
 * context, the detector triggers included), so every template can match.
 * The seeder never rewrites a rule already seeded: a business that seeded
 * before RP-5 keeps the old conditions/actions until it re-adds the template.
 */

import prisma from '../db.js'
import { TEMPLATES } from './automation-rule-templates.data.js'

export { TEMPLATES, type AutomationRuleTemplate } from './automation-rule-templates.data.js'

export interface SeedTemplatesResult {
  created: string[]
  skippedExisting: string[]
}

/**
 * Idempotent seeder. For each template, looks up by (name, domain)
 * and creates if missing. Existing rules are NEVER modified — the
 * operator may have customised them, and the seeder shouldn't
 * trample local edits. Use the explicit 'reset to template' button
 * (W4.5) to re-apply a template's defaults.
 */
export async function seedAutomationRuleTemplates(): Promise<SeedTemplatesResult> {
  const created: string[] = []
  const skippedExisting: string[] = []

  for (const tmpl of TEMPLATES) {
    const existing = await prisma.automationRule.findFirst({
      where: { name: tmpl.name, domain: tmpl.domain },
      select: { id: true },
    })
    if (existing) {
      skippedExisting.push(tmpl.name)
      continue
    }
    await prisma.automationRule.create({
      data: {
        name: tmpl.name,
        description: tmpl.description,
        domain: tmpl.domain,
        trigger: tmpl.trigger,
        conditions: tmpl.conditions as object,
        actions: tmpl.actions as object,
        enabled: false, // operator must opt in
        dryRun: true, // opt in to side effects
        maxExecutionsPerDay: tmpl.maxExecutionsPerDay,
        maxValueCentsEur: tmpl.maxValueCentsEur,
        createdBy: 'template-seeder',
      },
    })
    created.push(tmpl.name)
  }

  return { created, skippedExisting }
}
