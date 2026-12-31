/**
 * BM.B3 — Budget Manager enforcement cron. Every 30 min, evaluate every
 * autoPacing / stopOverSpend plan and (dry-run by default) compute the budget
 * + suppression moves. Applies only when NEXUS_BUDGET_ENFORCE_APPLY=1 — and
 * even then the ads-mutation layer short-circuits outside live mode, so this
 * is safe to schedule alongside the other AD-series crons.
 * Gated by NEXUS_ENABLE_AMAZON_ADS_CRON=1 (registered in index.ts).
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { BUDGET_ENFORCE_DIAL_WORDS, applyBudgetEnforcement, budgetEnforceGate, type EnforcementResult } from '../services/advertising/ads-budget-enforce.service.js'
import { engineGuardNote } from '../services/advertising/ads-engine-guard.js'
import { leverHeldNote } from '../services/advertising/brain/engine-skips.js'

let task: ReturnType<typeof cron.schedule> | null = null
let running = false

export async function runBudgetEnforceOnce(): Promise<string> {
  // 1e — one run per business at a time: the tick and a Run now share the engine lock (ads-engine-lock.ts).
  const { withEngineLock, currentWorkspaceId } = await import('../services/advertising/ads-engine-lock.js')
  // All bids first, then the percents of the places of the same campaigns (stop-places.ts).
  const { placesAfter } = await import('../services/advertising/stop-places.js')
  const run = await withEngineLock(currentWorkspaceId(), 'budget-enforce', () => placesAfter(budgetEnforceTick))
  return run.ran ? run.value : `skipped: ${run.reason}`
}

const joined = (...parts: string[]) => parts.filter(Boolean).join('; ')
/** What the guard paused at a month limit is looked at on every run, also while the guard is off or only watches: its way back never waits for the guard. */
async function limitLook(known?: EnforcementResult): Promise<string> {
  const { limitPauseLine, lookAtLimitPauses } = await import('../services/advertising/limit-pause.service.js')
  return lookAtLimitPauses(new Date(), known).then(limitPauseLine, (error: unknown) => {
    logger.error('[ad-budget-enforce] what is paused at a month limit could not be looked at — the next run looks again', { error: error instanceof Error ? error.message : String(error) })
    return 'limit pauses: not looked at'
  })
}

async function budgetEnforceTick(): Promise<string> {
  // R16 — the lower of the env (apply only with exactly '1') and this business's switch: OFF stands down, OBSERVE
  // computes and never applies. AM-8 — ONE gate: the Budget Manager reads the same `budgetEnforceGate` to say what
  // this engine does, so the screen cannot call a live engine "dry-run" again.
  const gate = await budgetEnforceGate()
  if (gate.mode === 'OFF') return joined(`skipped: ${gate.note}`, await limitLook())
  const apply = gate.mode === 'AUTO'
  // 1d — a live run honours the account dial and this engine's caps; the note says what they held back.
  const r = await applyBudgetEnforcement({ dryRun: !apply, actor: 'automation:budget-manager-cron' }).catch(async (error: unknown) => { await limitLook(); throw error })
  // W1-6b — ad groups a category or product cap floored or gave back, only when there were any (a normal line is unchanged).
  const groups = r.adGroupsSuppressed || r.adGroupsRestored ? ` adGroupFloors=${r.adGroupsSuppressed} adGroupRestores=${r.adGroupsRestored}` : ''
  const line = `plans=${r.result.totals.plans} budgetChanges=${r.result.totals.budgetChanges} applied=${r.budgetApplied} suppress=${r.suppressed} restore=${r.restored} failed=${r.failed}${r.paused ? ` paused=${r.paused}` : ''}${r.notStopped ? ` not-stopped=${r.notStopped} (Brands and Display: very low bids do not stop them)` : ''} ${r.dryRun ? '(dry-run)' : '(LIVE)'}${groups}${engineGuardNote(r.guard, BUDGET_ENFORCE_DIAL_WORDS)}${leverHeldNote(r.leverHeld, r.leverHoldsUnread)}`
  return joined(line, await limitLook(r.result))
}

export async function runBudgetEnforceCron(): Promise<void> {
  try { await recordCronRun('ad-budget-enforce', runBudgetEnforceOnce) }
  catch (err) { logger.error('ad-budget-enforce cron failure', { error: err instanceof Error ? err.message : String(err) }) }
}

export function startBudgetEnforceCron(): void {
  if (task) return
  const schedule = process.env.NEXUS_BUDGET_ENFORCE_SCHEDULE ?? '*/30 * * * *'
  if (!cron.validate(schedule)) { logger.error('ad-budget-enforce cron: invalid schedule', { schedule }); return }
  task = cron.schedule(schedule, async () => {
    if (running) { await logger.warn('[ad-budget-enforce] previous tick still in flight — skipping'); return }
    running = true
    await runBudgetEnforceCron().finally(() => { running = false })
  })
  logger.info('ad-budget-enforce cron scheduled', { schedule, apply: process.env.NEXUS_BUDGET_ENFORCE_APPLY === '1' })
}
