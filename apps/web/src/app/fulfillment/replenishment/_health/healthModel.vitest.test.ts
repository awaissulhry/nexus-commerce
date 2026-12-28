import { describe, expect, it } from 'vitest'
import {
  accuracyOverallWords, accuracyRows, backfillRange, backtestWords, biasRows, countWords, cronWords, didWords, dryRunWords, everyWords, failedSkusOf, failedSkusWords,
  filterJobs, filterWords, firstRunWords, gateWords, healthFrom, healthLateCount, jobAction, jobState, lastRunWords,
  lostSalesWords, methodsFrom, needsLook, noRunYet, pinText, pinnedWords, pipelineWords, rebuildBody, scheduledWords, seasonalityRows,
  signedPercent, testView, whenWords, type BiasAnswer, type HealthJob, type KindRow, type MethodTest,
} from './healthModel'

// 14 Dec 2026 10:42 Rome (winter, UTC+1).
const NOW = new Date('2026-12-14T09:42:00Z')

function job(over: Partial<HealthJob> & { key: string }): HealthJob {
  return {
    label: over.key, area: 'replenishment', jobName: over.key,
    gate: { name: 'NEXUS_ENABLE_X_CRON', rule: 'on_unless_0', raw: null, enabled: true },
    scheduled: true,
    schedule: { expression: '45 2 * * *', source: 'default', overrideEnv: null, timezone: 'UTC' },
    nextRunAt: '2026-12-15T02:45:00Z',
    lastRun: { startedAt: '2026-12-14T02:45:00Z', finishedAt: '2026-12-14T02:45:41Z', outcome: 'ok', ok: true, summary: 'Last 35 days rebuilt', triggeredBy: 'cron' },
    lastSuccessAt: '2026-12-14T02:45:41Z',
    lastError: null,
    ...over,
  }
}

describe('cron words (UTC with Rome in grey)', () => {
  it('a daily job: UTC and Rome (winter +1 h, summer +2 h)', () => {
    expect(cronWords('45 2 * * *', NOW)).toMatchObject({ utc: '02:45 UTC', rome: '03:45 Rome', every: { kind: 'day' } })
    expect(cronWords('45 2 * * *', new Date('2026-07-01T09:00:00Z')).rome).toBe('04:45 Rome')
  })
  it('a weekly job and an interval', () => {
    expect(cronWords('0 4 * * 1', NOW)).toMatchObject({ utc: 'Mon 04:00 UTC', rome: 'Mon 05:00 Rome' })
    expect(cronWords('*/15 * * * *', NOW)).toMatchObject({ utc: 'every 15 min', rome: null, every: { kind: 'minutes', n: 15 } })
  })
  it('an expression it cannot read is shown as it is', () => {
    expect(cronWords('0 4 1 * *', NOW).utc).toBe('0 4 1 * *')
  })
  it('the Outbound job says only "Outbound"', () => {
    expect(whenWords(job({ key: 'fbaAutomation', area: 'outbound' }), NOW)).toEqual({ main: 'Outbound', sub: null })
  })
})

describe('a job’s state, late and the menu count', () => {
  it('ok, partly, failed, running from the last run', () => {
    expect(jobState(job({ key: 'a' }), NOW)).toBe('ok')
    expect(jobState(job({ key: 'a', lastRun: { ...job({ key: 'a' }).lastRun!, outcome: 'partial' } }), NOW)).toBe('partial')
    expect(jobState(job({ key: 'a', lastRun: { ...job({ key: 'a' }).lastRun!, outcome: 'failed' } }), NOW)).toBe('failed')
    expect(jobState(job({ key: 'a', lastRun: { ...job({ key: 'a' }).lastRun!, outcome: 'running', finishedAt: null } }), NOW)).toBe('running')
  })
  it('late: a daily job whose last success is over 26 h old; never run; off; not known', () => {
    expect(jobState(job({ key: 'a', lastSuccessAt: '2026-12-13T02:45:00Z' }), NOW)).toBe('late')
    expect(jobState(job({ key: 'a', lastRun: null, lastSuccessAt: null }), NOW)).toBe('never')
    expect(jobState(job({ key: 'a', gate: { name: 'X', rule: 'on_unless_0', raw: '0', enabled: false } }), NOW)).toBe('off')
    expect(jobState(job({ key: 'a', gate: { name: 'X', rule: 'on_unless_0', raw: null, enabled: null } }), NOW)).toBe('unknown')
  })
  it('a weekly job is not late after 3 days', () => {
    expect(jobState(job({ key: 'abc', schedule: { expression: '0 4 * * 1', source: 'default', overrideEnv: null, timezone: 'UTC' }, lastSuccessAt: '2026-12-11T04:00:00Z' }), NOW)).toBe('ok')
  })
  it('needs a look = failed + partly + late; the badge is that count, null when not read', () => {
    const jobs = [
      job({ key: 'a' }),
      job({ key: 'b', lastRun: { ...job({ key: 'b' }).lastRun!, outcome: 'partial', summary: '3 failed' } }),
      job({ key: 'c', lastSuccessAt: '2026-12-12T02:45:00Z' }),
      job({ key: 'd', gate: { name: 'X', rule: 'on_unless_0', raw: '0', enabled: false }, lastSuccessAt: null }),
    ]
    expect(needsLook(jobs, NOW).map(j => j.key)).toEqual(['b', 'c'])
    expect(healthLateCount({ readAt: '', jobs, counts: { total: 4, on: 3, off: 1, unknown: 0 } }, NOW)).toBe(2)
    expect(healthLateCount(null, NOW)).toBeNull()
  })
})

describe('"Show the SKUs"', () => {
  const partly = (key: string, failedSkus: { skus: string[]; more: number } | null) => job({ key, label: key, lastRun: { ...job({ key }).lastRun!, outcome: 'partial', failedSkus } })
  it('the SKUs of every job that needs a look; auto-PO opens the supplier, a forecast the forecast', () => {
    const list = failedSkusOf([partly('forecast', { skus: ['A', 'B'], more: 0 }), partly('autoPo', { skus: ['C'], more: 0 }), partly('fbaRestock', null), job({ key: 'ok' })], NOW)
    expect(list.map(f => [f.key, f.skus, f.tab])).toEqual([['forecast', ['A', 'B'], 'forecast'], ['autoPo', ['C'], 'supplier']])
    expect(failedSkusWords(list[0])).toBe('2 SKUs · forecast')
    expect(failedSkusWords({ ...list[1], label: 'Auto-PO' })).toBe('1 SKU · Auto-PO')
    expect(failedSkusWords({ ...list[0], label: 'Forecast', more: 12 })).toBe('14 SKUs · Forecast, the first 2 are shown')
  })
  it('a run that named none, and an answer of an older server: nothing to show', () => {
    expect(failedSkusOf([partly('forecast', null), partly('x', { skus: [], more: 0 }), job({ key: 'late', lastSuccessAt: '2026-12-12T02:45:00Z' })], NOW)).toEqual([])
  })
})

describe('the cells', () => {
  it('scheduled: On / Off / Outbound / Not known / Not registered', () => {
    expect(scheduledWords(job({ key: 'a' })).word).toBe('On')
    expect(scheduledWords(job({ key: 'a', gate: { name: 'X', rule: 'only_when_1', raw: null, enabled: false } })).word).toBe('Off')
    expect(scheduledWords(job({ key: 'a', area: 'outbound' })).word).toBe('Outbound')
    expect(scheduledWords(job({ key: 'a', gate: { name: 'X', rule: 'on_unless_0', raw: null, enabled: null } })).word).toBe('Not known')
    expect(scheduledWords(job({ key: 'a', scheduled: false })).word).toBe('Not registered')
  })
  it('last run on the Rome clock with its duration; off jobs say since when', () => {
    expect(lastRunWords(job({ key: 'a' }), NOW)).toEqual({ pill: { word: 'OK', tone: 'info' }, text: 'Today 03:45 · 41 s' })
    const off = job({ key: 'autoPo', gate: { name: 'NEXUS_ENABLE_AUTO_PO_CRON', rule: 'on_unless_0', raw: '0', enabled: false }, lastRun: { ...job({ key: 'a' }).lastRun!, startedAt: '2026-12-09T04:00:00Z' } })
    expect(lastRunWords(off, NOW).text).toBe('Not run since 9 Dec')
    const byHand = job({ key: 'r', gate: { name: 'X', rule: 'only_when_1', raw: null, enabled: false }, lastRun: { ...job({ key: 'a' }).lastRun!, startedAt: '2026-12-13T10:02:00Z', triggeredBy: 'manual' } })
    expect(lastRunWords(byHand, NOW).text).toBe('Run now yesterday 11:02')
  })
  it('what it did: the server’s summary; fixed words for the jobs held off; the error of a failed run', () => {
    expect(didWords(job({ key: 'a' }))).toBe('Last 35 days rebuilt')
    expect(didWords(job({ key: 'autoPo', gate: { name: 'X', rule: 'on_unless_0', raw: '0', enabled: false } }))).toMatch(/^Held until a production dry run/)
    expect(didWords(job({ key: 'a', lastRun: { ...job({ key: 'a' }).lastRun!, outcome: 'failed' }, lastError: { at: '', status: 'FAILED', message: 'Database timeout after 120 s' } }))).toBe('Database timeout after 120 s')
    expect(didWords(job({ key: 'f', area: 'outbound' }))).toBe('Owned by Outbound › FBA')
  })
  it('the env line', () => {
    expect(gateWords(job({ key: 'a', gate: { name: 'NEXUS_ENABLE_FORECAST_CRON', rule: 'only_when_1', raw: '1', enabled: true } }))).toBe('NEXUS_ENABLE_FORECAST_CRON=1')
    expect(gateWords(job({ key: 'a', gate: { name: 'NEXUS_ENABLE_ABC_CRON', rule: 'on_unless_0', raw: null, enabled: true } }))).toBe('…_ABC_CRON')
    expect(gateWords(job({ key: 'a', gate: { name: 'NEXUS_ENABLE_AUTOMATION_RULE_CRON', rule: 'only_when_1', raw: null, enabled: false } }))).toBe('NEXUS_ENABLE_AUTOMATION_RULE_CRON not 1')
  })
  it('the row action: Run now; auto-PO only a dry run; the Outbound job a link', () => {
    expect(jobAction(job({ key: 'forecast' }))).toEqual({ kind: 'run' })
    expect(jobAction(job({ key: 'autoPo' }))).toEqual({ kind: 'dry-run' })
    expect(jobAction(job({ key: 'fbaAutomation', area: 'outbound' }))).toEqual({ kind: 'open', href: '/fulfillment/outbound/fba' })
  })
})

describe('the list', () => {
  const jobs = [
    job({ key: 'a', label: 'Sales refresh' }),
    job({ key: 'b', label: 'Auto-PO', gate: { name: 'NEXUS_ENABLE_AUTO_PO_CRON', rule: 'on_unless_0', raw: '0', enabled: false } }),
    job({ key: 'c', label: 'Forecast', lastRun: { ...job({ key: 'c' }).lastRun!, outcome: 'failed' } }),
    job({ key: 'f', label: 'FBA send automation', area: 'outbound' }),
  ]
  it('count words', () => {
    expect(countWords(jobs)).toBe('4 jobs · 2 on · 1 off · 1 Outbound')
  })
  it('search, Scheduled and Last run filters; the filtered-empty words', () => {
    expect(filterJobs(jobs, { q: 'auto_po', scheduled: [], lastRun: [] }, NOW).map(j => j.key)).toEqual(['b'])
    expect(filterJobs(jobs, { q: '', scheduled: ['off'], lastRun: [] }, NOW).map(j => j.key)).toEqual(['b'])
    expect(filterJobs(jobs, { q: '', scheduled: [], lastRun: ['failed'] }, NOW).map(j => j.key)).toEqual(['c'])
    expect(filterWords({ q: '', scheduled: ['off'], lastRun: ['failed'] })).toBe('Scheduled: Off · Last run: Failed.')
  })
  it('no run yet (a new business) and the first run of the night', () => {
    const fresh = jobs.map(j => ({ ...j, lastRun: null, lastSuccessAt: null }))
    expect(noRunYet(fresh)).toBe(true)
    expect(noRunYet(jobs)).toBe(false)
    expect(firstRunWords(fresh, NOW)).toBe('02:45 UTC')
  })
  it('a broken answer is a failed read, never "no job"', () => {
    expect(healthFrom({ error: 'x' })).toBeNull()
    expect(healthFrom({ jobs: [] })).not.toBeNull()
  })
})

describe('rebuild and repair', () => {
  it('backfill ends yesterday on the Rome calendar', () => {
    expect(backfillRange(90, NOW)).toEqual({ fromDay: '2026-09-15', toDay: '2026-12-13' })
  })
  it('rebuild: a day range, at most 365 days', () => {
    expect(rebuildBody(new Date('2026-10-01T10:00:00Z'), new Date('2026-12-14T10:00:00Z'))).toEqual({ from: '2026-10-01', to: '2026-12-14' })
    expect(rebuildBody(new Date('2025-01-01T10:00:00Z'), new Date('2026-12-14T10:00:00Z'))).toHaveProperty('error')
  })
  it('the pipeline answer and the dry run in one line', () => {
    expect(pipelineWords({ ok: true, totalDurationMs: 180_000, steps: [{ step: 'forecast', ok: true }, { step: 'abc', ok: true }] }))
      .toEqual({ ok: true, text: '2 of 2 steps done in 3 min.' })
    expect(pipelineWords({ ok: false, steps: [{ step: 'forecast', ok: false, error: 'boom' }] }).text).toBe('0 of 1 steps done. forecast failed: boom.')
    expect(dryRunWords({ eligibleCount: 9, posCreated: 2, totalUnitsCreated: 212 })).toBe('Dry run: 2 POs would be made (212 units) from 9 eligible SKUs. Nothing was created.')
  })
  it('lost sales: an estimate in full euros, or "Not measured yet"', () => {
    expect(lostSalesWords({ openCount: 4, eventsInWindow: 6, totalLostRevenueCents: 124_000, totalLostUnits: 30 })).toBe('≈ €1,240 (estimate)')
    expect(lostSalesWords({ openCount: 0, eventsInWindow: 0, totalLostRevenueCents: 0, totalLostUnits: 0 })).toBe('Not measured yet')
  })
})

describe('forecast quality, as the server gives it', () => {
  const bias: BiasAnswer = {
    params: { windowDays: 30, minSamples: 5, limit: 20 },
    totals: { skusEvaluated: 3, overforecast: 1, underforecast: 1, calibrated: 1 },
    skus: [
      { sku: 'A', samples: 9, biasPercent: 18.2, mapePercent: 22, withinBandRate: 0.5, direction: 'OVERFORECAST', lastEvaluatedDay: null },
      { sku: 'B', samples: 9, biasPercent: -24, mapePercent: 31, withinBandRate: 0.5, direction: 'UNDERFORECAST', lastEvaluatedDay: null },
      { sku: 'C', samples: 9, biasPercent: 2, mapePercent: 18, withinBandRate: 0.5, direction: 'CALIBRATED', lastEvaluatedDay: null },
    ],
  }
  it('Too low / Too high / Both from the server’s direction', () => {
    expect(biasRows(bias, 'low').map(s => s.sku)).toEqual(['B'])
    expect(biasRows(bias, 'high').map(s => s.sku)).toEqual(['A'])
    expect(biasRows(bias, 'both')).toHaveLength(3)
    expect(signedPercent(-24)).toBe('−24 %')
    expect(signedPercent(18.2)).toBe('+18 %')
  })
  it('accuracy per regime; a group with no MAPE is "Not measured yet"', () => {
    const rows = accuracyRows({ windowDays: 30, overall: { sampleCount: 10, mape: 24, mae: 1, bandCalibration: 81 }, groups: [
      { key: 'CROSTON', sampleCount: 8, mape: 14, mae: 1, bandCalibration: 80 },
      { key: 'COLD_START', sampleCount: 2, mape: null, mae: 1, bandCalibration: 50 },
    ] })
    expect(rows.map(r => [r.label, r.value, r.valueText])).toEqual([['Croston', 14, undefined], ['New, only a few days', null, 'Not measured yet']])
    expect(accuracyOverallWords({ windowDays: 30, overall: { sampleCount: 10, mape: 24, mae: 1, bandCalibration: 81 }, groups: [] })).toBe('Overall 24 % over 30 days · 81 % inside the forecast band.')
    expect(accuracyOverallWords({ windowDays: 30, overall: { sampleCount: 0, mape: null, mae: null, bandCalibration: null }, groups: [] })).toMatch(/^Not measured yet/)
  })
  it('🔴 the method of a kind: who chose it, and what a pin changes, asked before it', () => {
    const k: KindRow = { kind: 'NOW_AND_THEN', skus: 412, method: 'CROSTON', automatic: 'CROSTON', pin: null, errorPercent: 40, samples: 900 }
    expect([pinnedWords(k), pinnedWords({ pin: { by: 'Anna', at: '2026-12-28T09:00:00Z' } }), pinnedWords({ pin: { by: null, at: '2026-12-28T09:00:00Z' } })]).toEqual(['Nexus picks it', 'pinned by Anna, 28 Dec', 'pinned on 28 Dec'])
    expect(pinText(k, 'SBA')).toEqual({ title: 'Pin Croston, corrected (SBA)?', button: 'Pin it', text: 'At the next forecast run 412 SKUs of this kind are forecast with Croston, corrected (SBA), not with Croston. What Nexus suggests to order changes after it.' })
    expect(pinText(k, 'CROSTON').text).toBe('The method stays Croston. With the pin it also stays when Nexus would pick another one.')
    expect(pinText({ ...k, method: 'SBA', pin: { by: null, at: '2026-12-28T09:00:00Z' }, skus: 1 }, null)).toMatchObject({ title: 'Let Nexus pick again?', text: 'At the next forecast run 1 SKU of this kind is forecast with Croston, not with Croston, corrected (SBA). What Nexus suggests to order changes after it.' })
    expect([methodsFrom(null), methodsFrom({ kinds: [] }), methodsFrom({ error: 'x' })]).toEqual([null, null, null])
  })
  it('🔴 a test says who was closer, by how much, and on what; nothing sold is no verdict', () => {
    const t: MethodTest = { kind: 'UNEVEN', method: 'CROSTON', now: 'SBA', from: '2026-11-28', to: '2026-12-27', series: 120, more: false, sold: 5400, errorNow: 41.2, errorTested: 36.1, biasNow: -12, biasTested: 4, better: 70, worse: 40 }
    const v = testView(t)
    expect([v.tone, v.verdict]).toEqual(['success', 'Croston was closer: 5 % of the pieces'])
    expect(v.rows.map(r => [r.now, r.tested])).toEqual([['41 %', '36 %'], ['−12 %', '+4 %']])
    expect(v.note).toBe('120 SKUs × markets of this kind: 5,400 pieces from 28 Nov to 27 Dec. Closer for 70, further off for 40. Compared without season and events. Nothing was saved.')
    expect(testView({ ...t, errorTested: 60 })).toMatchObject({ tone: 'warning', verdict: 'Croston was further off: 19 % of the pieces' })
    expect(testView({ ...t, errorTested: 41.5 }).verdict).toBe('No real difference')
    expect(testView({ ...t, series: 0, errorNow: null, errorTested: null })).toMatchObject({ verdict: 'Nothing to compare', rows: [] })
  })
  it('seasonality bars "×1.6"; backtest bias as a ratio from 1', () => {
    const rows = seasonalityRows({ months: ['Jan', 'Feb'], indices: [{ productType: 'JACKET', applied: true, totalUnits: 10, monthsWithData: 12, monthly: [0.7, 1.6] }] }, 'JACKET')
    expect(rows.map(r => r.valueText)).toEqual(['×0.7', '×1.6'])
    const words = backtestWords({ holdout: 30, skusEvaluated: 288, skusWithSales: 200, constrained: { overallBias: 0.99 }, unconstrained: { overallBias: 1.03, mape: 0.234 } })
    expect(words?.find(w => w.label === 'Error (MAPE)')?.value).toBe('23 %')
    expect(words?.find(w => w.label === 'Bias, base forecast')?.value).toBe('+3 %')
  })
})

describe('the live note interval', () => {
  it('seconds stay seconds; whole minutes and hours say so', () => {
    expect(everyWords(30)).toBe('30 s')
    expect(everyWords(600)).toBe('10 min')
    expect(everyWords(90)).toBe('90 s')
    expect(everyWords(3600)).toBe('1 h')
  })
})
