/**
 * Bulk operations › History (HIST-1) — the page's words and rules (historyModel.ts), against the boards
 * History-runs, History-run-detail and History-scheduled.
 */
import { describe, expect, it } from 'vitest'
import {
  cadenceWords, cancelAction, chipOf, dayAndTime, durationWords, itemChanges, itemMessageKind, reachWords, retryHeld, retryLabel, rollbackHeld,
  rollbackResultWords, rollbackWords, runFlag, runMeta, runStatus, runSub, runTook, runsPagerWords, runsUrl, scheduleBulk, scheduleKind,
  scheduleNext, tabOf, valueNoun, agoWords, sourceWords, fieldsWords, saveResult, sheetFieldWords, sheetSavesUrl, type RollbackPreview, type RunRow, type ScheduleRow, jobTitle
} from './historyModel'

const NOW = new Date('2026-12-08T15:00:00')
const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'r1', jobName: 'Winter jackets −10 €', actionType: 'PRICING_UPDATE', channel: null, status: 'COMPLETED', totalItems: 51,
  processedItems: 48, failedItems: 3, skippedItems: 0, progressPercent: 100, lastError: null, createdAt: '2026-12-08T11:40:00',
  startedAt: '2026-12-08T11:40:00', completedAt: '2026-12-08T11:41:52', isRollbackable: true, rollbackJobId: null, createdByName: 'Luca M.', ...over,
})
const schedule = (over: Partial<ScheduleRow> = {}): ScheduleRow => ({
  id: 's1', name: 'Round IT prices to .90', description: null, actionType: 'PRICING_UPDATE', channel: 'AMAZON', scheduledFor: null,
  cronExpression: '0 7 * * *', timezone: 'Europe/Rome', nextRunAt: '2026-12-09T06:00:00Z', enabled: true, lastRunAt: null, lastJobId: null,
  lastStatus: null, runCount: 0, ...over,
})

describe('tabs and the address', () => {
  it('reads the tab and the status chip from the address', () => {
    expect([tabOf(null), tabOf('edits'), tabOf('scheduled'), tabOf('nonsense')]).toEqual(['runs', 'edits', 'scheduled', 'runs'])
    expect([chipOf('running'), chipOf('partial'), chipOf('x'), chipOf(null)]).toEqual(['running', 'partial', 'all', 'all'])
  })

  it('🔴 asks the server for the newest 100 runs: chip, types, start window, who and the search (HIST-2: all on the server)', () => {
    const url = new URL(runsUrl('http://api', { chip: 'running', types: ['PRICING_UPDATE'], started: '7', who: [], q: '' }, NOW.getTime()))
    expect(url.pathname).toBe('/api/bulk-operations/history')
    expect(url.searchParams.get('limit')).toBe('100')
    expect(url.searchParams.get('status')).toBe('active')
    expect(url.searchParams.get('actionType')).toBe('PRICING_UPDATE')
    expect(new Date(url.searchParams.get('since')!).getTime()).toBe(NOW.getTime() - 7 * 86_400_000)
    const any = new URL(runsUrl('http://api', { chip: 'all', types: ['A', 'B'], started: 'all', who: ['u1', 'schedule:s1'], q: ' XR-JKT ' }))
    expect([any.searchParams.get('status'), any.searchParams.get('actionType'), any.searchParams.get('since')]).toEqual([null, 'A,B', null])
    expect([any.searchParams.get('createdBy'), any.searchParams.get('q')]).toEqual(['u1,schedule:s1', 'XR-JKT'])
  })
})

describe('a run in the list', () => {
  it('status words and tones (board: Running info, Partial warning, Failed danger, Cancelled neutral)', () => {
    expect(runStatus('IN_PROGRESS')).toEqual({ words: 'Running', tone: 'info' })
    expect(runStatus('PARTIALLY_COMPLETED')).toEqual({ words: 'Partial', tone: 'warning' })
    expect(runStatus('FAILED')).toEqual({ words: 'Failed', tone: 'danger' })
    expect(runStatus('CANCELLED')).toEqual({ words: 'Cancelled', tone: 'neutral' })
  })

  it('where it acted, which run a roll back puts back, and the tag under the status', () => {
    expect(runSub(run())).toBe('Shared product')
    expect(runSub(run({ actionType: 'LISTING_BULK_ACTION' }))).toBe('Listings on the channels')
    expect(runSub(run({ channel: 'AMAZON', filters: { marketplace: 'IT' } }))).toBe('Amazon IT')
    expect(runSub(run({ actionType: 'STATUS_UPDATE' }))).toBe('Nexus status only')
    const back = run({ actionPayload: { __rollback: true, originalJobName: 'Gloves +2 €' }, isRollbackable: false })
    expect(runSub(back)).toBe('Roll back of “Gloves +2 €”')
    expect(runFlag(back)).toEqual({ words: 'Roll back', tone: 'neutral' })
    expect(runFlag(run({ rollbackJobId: 'r9' }))).toEqual({ words: 'Rolled back', tone: 'warning' })
    expect(runFlag(run())).toBeNull()
  })

  it('days, times and durations as the board writes them', () => {
    expect(dayAndTime('2026-12-08T14:02:00', NOW)).toEqual({ day: 'Today', time: '14:02' })
    expect(dayAndTime('2026-12-07T17:15:00', NOW)).toEqual({ day: 'Yesterday', time: '17:15' })
    expect(dayAndTime('2026-12-06T16:48:00', NOW).day).toBe('6 Dec')
    expect([durationWords(38_000), durationWords(112_000), durationWords(130_000)]).toEqual(['38 s', '1 min 52 s', '2 min 10 s'])
    expect(runTook(run())).toBe('Took 1 min 52 s')
    expect(runTook(run({ status: 'CANCELLED', totalItems: 140, processedItems: 20, failedItems: 0 }))).toBe('Stopped at 20 of 140')
  })

  it('the pager says what is shown and the start window', () => {
    expect(runsPagerWords(9, '30')).toBe('Showing 1–9 of 9 · started in the last 30 days')
    expect(runsPagerWords(0, '30')).toBe('Nothing to show')
    expect(runsPagerWords(3, 'all')).toBe('Showing 1–3 of 3')
  })

  it('🔴 Cancel in the bulk bar: partial reach, held when none is running', () => {
    expect(cancelAction([run({ status: 'IN_PROGRESS' }), run({ id: 'r2' })])).toEqual({ label: 'Cancel 1 of 2', ids: ['r1'] })
    expect(cancelAction([run({ status: 'QUEUED' })])).toEqual({ label: 'Cancel', ids: ['r1'] })
    expect(cancelAction([run()])).toEqual({ label: 'Cancel', heldReason: 'None of the selected runs is running', ids: [] })
    expect(cancelAction([run({ status: 'CANCELLING' })]).heldReason).toBe('None of the selected runs is running')
  })
})

describe('the run window', () => {
  it('the subtitle line and who started it', () => {
    expect(runMeta(run(), NOW)).toBe('Started by Luca M. today 11:40 · took 1 min 52 s')
    expect(runMeta(run({ status: 'IN_PROGRESS', completedAt: null }), NOW)).toBe('Started by Luca M. today 11:40')
  })

  it('🔴 Roll back is held with the server\'s own reasons; a stock run: "Stock moved since — count it instead"', () => {
    expect(rollbackHeld(run())).toBeUndefined()
    expect(rollbackHeld(run({ status: 'IN_PROGRESS' }))).toBe('Wait for the run to finish')
    expect(rollbackHeld(run({ actionType: 'INVENTORY_UPDATE' }))).toBe('Stock moved since — count it instead')
    expect(rollbackHeld(run({ rollbackJobId: 'r9' }))).toBe('This run was already rolled back.')
    expect(rollbackHeld(run({ isRollbackable: false }))).toBe('A roll back cannot itself be rolled back.')
    expect(rollbackHeld(run({ actionType: 'LISTING_SYNC' }))).toBe('This kind of run cannot be rolled back.')
    expect(rollbackHeld(run({ status: 'FAILED' }))).toBe('Only a finished run can be rolled back.')
  })

  it('Retry failed: "Retry 3 failed", held while running or when nothing failed', () => {
    expect([retryLabel(run()), retryHeld(run())]).toEqual(['Retry 3 failed', undefined])
    expect(retryHeld(run({ failedItems: 0 }))).toBe('Nothing failed in this run')
    expect([retryLabel(run({ status: 'IN_PROGRESS' })), retryHeld(run({ status: 'IN_PROGRESS' }))]).toEqual(['Retry failed', 'Wait for the run to finish'])
  })

  it('🔴 the roll back preview\'s words come from the server\'s counts; the reach is the cascade\'s own count', () => {
    const p = { actionType: 'PRICING_UPDATE', counts: { items: 48, putBack: 41, leftAsIs: 7 } } as RollbackPreview
    expect(rollbackWords(p)).toEqual({
      go: 'Put back 41 prices',
      sentence: 'Put back 41 of 48 prices. 7 changed since this run or kept no record, and stay as they are.',
      stay: '7 stay as they are — changed since this run',
    })
    expect(reachWords({ queued: 160, held: 0, refused: 0, refusedBy: { currency: 0, productBounds: 0, amazonBounds: 0 }, listings: 160, markets: 6 }))
      .toEqual({ reach: 'Reaches 160 live listings', sub: 'on 6 markets' })
    expect(reachWords({ queued: 9, held: 2, refused: 1, refusedBy: { currency: 0, productBounds: 0, amazonBounds: 1 }, listings: 9, markets: 1 }).sub)
      .toBe('on 1 market · 2 held · 1 refused')
    expect(rollbackResultWords({ succeeded: 41, failed: 0, skipped: 7, sends: { listings: 160 } as never }, 'PRICING_UPDATE'))
      .toEqual({ words: 'Put back 41 prices · 7 left as they are · sent to 160 live listings.', tone: 'success' })
    expect([valueNoun('STATUS_UPDATE', 2), valueNoun('ATTRIBUTE_UPDATE', 1)]).toEqual(['statuses', 'value'])
  })

  it('an item\'s before → after: changed fields only, an attribute under its own name', () => {
    expect(itemChanges({ beforeState: { basePrice: 189 }, afterState: { basePrice: 179 } })).toEqual([{ field: 'Price', from: 189, to: 179 }])
    expect(itemChanges({ beforeState: { attributeName: 'brand', value: 'Old' }, afterState: { attributeName: 'brand', value: 'New' } }))
      .toEqual([{ field: 'brand', from: 'Old', to: 'New' }])
    expect(itemChanges({ beforeState: { price: 10, quantity: 5 }, afterState: { price: 12, quantity: 5 } })).toEqual([{ field: 'Price', from: 10, to: 12 }])
    expect(itemMessageKind('SKIPPED')).toBe('reason')
    expect(itemMessageKind('FAILED')).toBe('error')
  })
})

describe('schedules', () => {
  it('cadence in words for the common shapes; any other cron shown as written', () => {
    expect(cadenceWords(schedule({ cronExpression: '0 7 * * *' }))).toBe('Every day at 07:00')
    expect(cadenceWords(schedule({ cronExpression: '0 6 1 * *' }))).toBe('1st of each month at 06:00')
    expect(cadenceWords(schedule({ cronExpression: '30 2 * * 1' }))).toBe('Every Monday at 02:30')
    expect(cadenceWords(schedule({ cronExpression: '*/5 * * * *' }))).toBe('Cron: */5 * * * *')
    expect(cadenceWords(schedule({ cronExpression: null, scheduledFor: '2026-12-02T00:00:00+01:00' }), NOW)).toBe('Once on 2 Dec at 00:00')
    expect(cadenceWords(schedule({ cronExpression: null, scheduledFor: '2027-03-01T08:00:00+01:00' }), NOW)).toBe('Once on 1 Mar 2027 at 08:00')
  })

  it('kind, next run, and a one-time schedule that ran (held: it cannot run again)', () => {
    expect(scheduleKind(schedule())).toEqual({ words: 'Recurring', tone: 'info' })
    expect(scheduleKind(schedule({ enabled: false }))).toEqual({ words: 'Paused', tone: 'warning' })
    const once = schedule({ cronExpression: null, nextRunAt: null, runCount: 1 })
    expect(scheduleKind(once)).toEqual({ words: 'Ran once', tone: 'neutral' })
    expect(scheduleNext(once)).toBe('—')
    expect(scheduleNext(schedule({ enabled: false }))).toBe('Paused')
  })

  it('🔴 Pause / Resume: partial reach in the label, held with the reason, a one-time schedule left out', () => {
    const on = schedule({ id: 'a' })
    const off = schedule({ id: 'b', enabled: false })
    const once = schedule({ id: 'c', cronExpression: null, nextRunAt: null, runCount: 1, enabled: true })
    expect(scheduleBulk([on, off])).toEqual({ pause: { label: 'Pause 1 of 2', ids: ['a'] }, resume: { label: 'Resume 1 of 2', ids: ['b'] }, leftOut: null })
    expect(scheduleBulk([on]).resume).toEqual({ label: 'Resume', heldReason: 'None of the selected schedules is paused', ids: [] })
    expect(scheduleBulk([once]).resume.heldReason).toBe('Ran once — a one-time schedule cannot run again')
    expect(scheduleBulk([once]).pause.heldReason).toBe('None of the selected schedules is on')
    expect(scheduleBulk([on, once]).leftOut).toBe('1 ran once and is left out of Resume')
  })
})

describe('edits (HIST-2)', () => {
  it('asks the server for one page: who, the time window and the cursor', () => {
    const url = new URL(sheetSavesUrl('http://api', { who: ['u1'], when: '7' }, 'c1', NOW.getTime()))
    expect(url.pathname).toBe('/api/bulk-operations/sheet-saves')
    expect([url.searchParams.get('limit'), url.searchParams.get('userId'), url.searchParams.get('cursor')]).toEqual(['50', 'u1', 'c1'])
    expect(new Date(url.searchParams.get('since')!).getTime()).toBe(NOW.getTime() - 7 * 86_400_000)
    expect(new URL(sheetSavesUrl('http://api', { who: [], when: 'all' }, null)).searchParams.get('since')).toBeNull()
  })

  it('HIST-2b — From: the page that made the save, "—" when it did not say', () => {
    expect([sourceWords('studio'), sourceWords('bulk-operations'), sourceWords(null), sourceWords('api')]).toEqual(['Studio', 'Bulk operations', '—', '—'])
  })

  it('field keys in words, the fields of a save, and the result with its first reason', () => {
    expect(['basePrice', 'costPrice', 'amazon_title', 'title_it', 'ebay_price'].map(sheetFieldWords)).toEqual(['Price', 'Cost', 'Title', 'Title IT', 'Price'])
    expect(fieldsWords(['basePrice', 'ebay_price', 'brand'])).toBe('Price · Brand')
    expect(saveResult({ saved: 6, refused: 0, firstRefusal: null })).toEqual({ words: 'Saved', tone: 'success', note: null })
    expect(saveResult({ saved: 152, refused: 8, firstRefusal: 'Too long for Amazon DE' })).toEqual({ words: '152 saved · 8 refused', tone: 'warning', note: 'Too long for Amazon DE' })
    expect(saveResult({ saved: 0, refused: 9, firstRefusal: 'Above the maximum price' })).toEqual({ words: 'Refused', tone: 'danger', note: 'Above the maximum price' })
    expect([agoWords(new Date(NOW.getTime() - 6 * 60_000).toISOString(), NOW.getTime()), agoWords(new Date(NOW.getTime() - 3 * 3_600_000).toISOString(), NOW.getTime())]).toEqual(['6 min ago', '3 h ago'])
  })
})

describe('the name of a run', () => {
  it('a press on Listings in words, every other name as a person typed it', () => {
    expect(jobTitle('Listings: set-price (6)')).toBe('Set price, 6 listings')
    expect(jobTitle('Listings: follow-master (1)')).toBe('Follow the master price, 1 listing')
    expect(jobTitle('Listings: some-new-press (1200)')).toBe('some new press, 1,200 listings')
    expect(jobTitle('Winter jackets')).toBe('Winter jackets')
  })
})
