import { describe, expect, it } from 'vitest'
import {
  EMAIL_NOTE, bulkReach, cadenceWords, countWords, deleteQuestion, deliveryFields, deliveryOf, kindOf, lastRunWords, lastStatusOf,
  newScheduleDraft, nextRunWords, notSentBanners, ordinal, resultWords, saveErrorWords, scheduleStepHeld, scheduleSummary,
  whatSummary, whenFields, type ScheduleRow,
} from './scheduledModel'

const NOW = new Date('2026-12-08T14:30:00')

const row = (over: Partial<ScheduleRow> = {}): ScheduleRow => ({
  id: 'y1', name: 'Nightly ERP feed', format: 'json', targetEntity: 'product',
  columns: Array.from({ length: 14 }, (_, i) => ({ id: `c${i}`, label: `C${i}` })), filters: null,
  delivery: 'webhook', deliveryTarget: 'https://erp.example.test/in', cronExpression: '0 2 * * *', scheduledFor: null,
  timezone: 'Europe/Rome', nextRunAt: '2026-12-09T02:00:00', enabled: true, lastRunAt: '2026-12-08T02:00:00', lastJobId: 'j1',
  lastStatus: 'SENT', lastError: null, runCount: 3, personName: 'Pat Doe', needsPerson: false, webhookRefusal: null, ...over,
})

describe('the list', () => {
  it('says the cadence in words, and Custom for anything else', () => {
    expect(cadenceWords(row())).toBe('Every day at 02:00')
    expect(cadenceWords(row({ cronExpression: '0 7 * * 1' }))).toBe('Every Monday at 07:00')
    expect(cadenceWords(row({ cronExpression: '30 6 1 * *' }))).toBe('1st of each month, 06:30')
    expect(cadenceWords(row({ cronExpression: '0 2 * * 1-5' }))).toBe('Custom: 0 2 * * 1-5')
    expect(cadenceWords(row({ cronExpression: null, scheduledFor: '2026-12-12T06:00:00' }))).toBe('Once, 12 Dec 06:00')
    expect(ordinal(2)).toBe('2nd')
    expect(ordinal(11)).toBe('11th')
    expect(ordinal(23)).toBe('23rd')
  })

  it('the tag, the next run and the last run', () => {
    expect(kindOf(row())).toEqual({ words: 'Recurring', tone: 'info' })
    expect(kindOf(row({ enabled: false }))).toEqual({ words: 'Paused', tone: 'warning' })
    expect(kindOf(row({ cronExpression: null }))).toEqual({ words: 'Once', tone: 'info' })
    expect(nextRunWords(row(), NOW)).toBe('Tomorrow 02:00')
    expect(nextRunWords(row({ nextRunAt: '2026-12-14T07:00:00' }), NOW)).toBe('Mon 14 Dec 07:00')
    expect(nextRunWords(row({ nextRunAt: '2027-01-01T06:00:00' }), NOW)).toBe('1 Jan 2027 06:00')
    expect(nextRunWords(row({ enabled: false }), NOW)).toBe('Paused')
    expect(lastRunWords(row(), NOW)).toBe('Today 02:00')
    expect(lastRunWords(row({ lastRunAt: null }), NOW)).toBe('Not run yet')
  })

  it('what happened to the last file, in words (an old run only said the file was made)', () => {
    expect(lastStatusOf('SENT')).toEqual({ words: 'Sent', tone: 'success' })
    expect(lastStatusOf('NOTIFICATION_SAVED')).toEqual({ words: 'Notification saved', tone: 'neutral' })
    expect(lastStatusOf('NOT_SENT')).toEqual({ words: 'Not sent', tone: 'danger' })
    expect(lastStatusOf('COMPLETED')).toEqual({ words: 'File made', tone: 'neutral' })
    expect(lastStatusOf(null)).toBeNull()
  })

  it('what goes in the file', () => {
    expect(whatSummary(row())).toBe('Products · JSON · 14 columns')
    expect(whatSummary(row({ targetEntity: 'inventory', format: 'csv', columns: [{ id: 'sku', label: 'SKU' }] }))).toBe('Stock · CSV · 1 column')
    expect(whatSummary(row({ targetEntity: 'catalog', format: 'workbook' }))).toBe('Catalogue workbook · XLSX')
  })

  it('the delivery line says honestly what happens to the file', () => {
    expect(deliveryOf(row())).toMatchObject({ kind: 'Webhook', target: 'erp.example.test', note: 'On the allowed list', tone: 'ok' })
    expect(deliveryOf(row({ webhookRefusal: 'x.test is not on the allowed list of webhook hosts.' })))
      .toMatchObject({ note: 'Not sent: x.test is not on the allowed list of webhook hosts.', tone: 'danger' })
    expect(deliveryOf(row({ lastStatus: 'NOT_SENT', lastError: 'The webhook answered HTTP 500.' })).note).toBe('Not sent: The webhook answered HTTP 500.')
    expect(deliveryOf(row({ delivery: 'email', deliveryTarget: null }))).toMatchObject({ kind: 'E-mail', target: 'No address', note: EMAIL_NOTE, tone: 'warning' })
  })

  it('a banner for each schedule that is on and whose last file was not sent', () => {
    const banners = notSentBanners([
      row({ id: 'a', name: 'Dealer price list', lastStatus: 'NOT_SENT', lastError: 'It points to a private network address.', lastRunAt: '2026-12-01T06:00:00', webhookRefusal: 'x' }),
      row({ id: 'b', lastStatus: 'NOT_SENT', enabled: false }),
      row({ id: 'c' }),
    ], NOW)
    expect(banners).toEqual([{
      id: 'a', title: '“Dealer price list” was not sent on 1 Dec.',
      description: 'It points to a private network address. Every run of it will fail until this changes.',
    }])
  })

  it('Pause / Resume count their reach and are held with the reason when none can', () => {
    const on = row({ id: 'a' })
    const off = row({ id: 'b', enabled: false })
    expect(bulkReach([on, off], 'Pause')).toEqual({ ids: ['a'], label: 'Pause 1 of 2' })
    expect(bulkReach([on], 'Pause')).toEqual({ ids: ['a'], label: 'Pause' })
    expect(bulkReach([on], 'Resume')).toEqual({ ids: [], label: 'Resume', held: 'None of the selected exports is paused' })
    expect(countWords([on, off])).toEqual({ total: 2, on: 1 })
    expect(deleteQuestion([on]).title).toBe('Delete the scheduled export “Nightly ERP feed”?')
    expect(deleteQuestion([on, off]).confirmLabel).toBe('Delete 2 schedules')
    expect(resultWords('Paused', 2, 0)).toEqual({ words: 'Paused 2 scheduled exports.', tone: 'success' })
    expect(resultWords('Deleted', 0, 1).tone).toBe('danger')
  })
})

describe('New scheduled export: when and how', () => {
  it('a recurring cadence is a cron; Once is an instant', () => {
    const d = newScheduleDraft()
    expect(whenFields(d)).toEqual({ cronExpression: '0 2 * * *', scheduledFor: null })
    expect(whenFields({ ...d, cadence: 'weekly', weekday: 5, hour: 18, minute: 0 })).toEqual({ cronExpression: '0 18 * * 5', scheduledFor: null })
    expect(whenFields({ ...d, cadence: 'monthly', monthDay: 1, hour: 6, minute: 30 })).toEqual({ cronExpression: '30 6 1 * *', scheduledFor: null })
    expect(whenFields({ ...d, cadence: 'once', onceAt: '2026-12-12T05:00:00.000Z' })).toEqual({ cronExpression: null, scheduledFor: '2026-12-12T05:00:00.000Z' })
    expect(scheduleSummary({ ...d, cadence: 'weekly', weekday: 1, hour: 7 }).when).toBe('Every Monday at 07:00')
  })

  it('holds When without a moment for Once, and Delivery without an https address or with a bad e-mail', () => {
    const d = newScheduleDraft()
    expect(scheduleStepHeld('when', { ...d, cadence: 'once' })).toBe('Pick the day and time')
    expect(scheduleStepHeld('when', d)).toBeUndefined()
    expect(scheduleStepHeld('delivery', { ...d, webhook: 'http://erp.example.test' })).toBe('Give an https:// address')
    expect(scheduleStepHeld('delivery', { ...d, webhook: 'https://erp.example.test/in' })).toBeUndefined()
    expect(scheduleStepHeld('delivery', { ...d, delivery: 'email', email: 'nope' })).toMatch(/valid e-mail/)
    expect(scheduleStepHeld('delivery', { ...d, delivery: 'email', email: '' })).toBeUndefined()
    expect(deliveryFields({ ...d, delivery: 'email', email: ' ' })).toEqual({ delivery: 'email', deliveryTarget: null })
  })

  it('shows the server\'s refusal without its prefix', () => {
    expect(saveErrorWords('webhook delivery refused: It points to a private network address.')).toBe('It points to a private network address.')
  })
})
