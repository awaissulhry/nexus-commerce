import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { IMPACT_CODES } from './api'
import { cancelledNoticeOf, impactWords } from './daily-model'

// gh-s1-cancel-words (glitch hunt 12-07, lane S1): the cancel says what follows (F6), names made work orders (F7) and the customer's
// open change requests (F8), reads its check again after a refusal (F9), lists drafts that go with the order as a change (F10), points a
// shipped order to Close remaining lines (F11) and says the system releases the reservations (F12).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (language: 'en' | 'it') => read(`../../../../messages/${language}/orders.json`)

describe('F6: the cancel notice says the work orders that followed and those that wait', () => {
  it('changed, waiting, both, or the plain words', () => {
    const wo = (number: string) => ({ number })
    expect(cancelledNoticeOf({ applied: [wo('WO-1')], waiting: [] })).toEqual({ key: 'notice.cancelledChanged', params: { changed: 'WO-1' } })
    expect(cancelledNoticeOf({ applied: [], waiting: [wo('WO-2'), wo('WO-3')] })).toEqual({ key: 'notice.cancelledWaits', params: { waits: 'WO-2, WO-3' } })
    expect(cancelledNoticeOf({ applied: [wo('WO-1')], waiting: [wo('WO-2')] })).toEqual({ key: 'notice.cancelledBoth', params: { changed: 'WO-1', waits: 'WO-2' } })
    expect(cancelledNoticeOf({ applied: [], waiting: [] })).toEqual({ key: 'notice.cancelled' })
    expect(read('./record/use-lines-acts.ts')).toContain("setNotice({ tone: 'success', words: cancelledNoticeOf(answer.workOrders) })")
  })
})

describe('F7 · F8 · F12: the new impact codes and words', () => {
  it('the web knows both codes; each has words in en and it', () => {
    expect(IMPACT_CODES).toEqual(expect.arrayContaining(['WORK_ORDERS_MADE', 'CHANGE_REQUESTS_OPEN']))
    const made = impactWords({ code: 'WORK_ORDERS_MADE', message: '', refs: [{ type: 'WorkOrder', id: 'w', number: 'WO-2' }], amount: null }, null)
    expect(made).toEqual({ key: 'impact.WORK_ORDERS_MADE', params: { refs: 'WO-2', count: 1 } })
    expect(impactWords({ code: 'CHANGE_REQUESTS_OPEN', message: '', refs: [{ type: 'OrderChangeRequest', id: 'c', number: null }], amount: null }, null)).toEqual({ key: 'impact.CHANGE_REQUESTS_OPEN', params: { count: 1 } })
    for (const language of ['en', 'it'] as const) {
      const all = words(language)
      for (const key of ['"WORK_ORDERS_MADE": "', '"CHANGE_REQUESTS_OPEN_one": "', '"CHANGE_REQUESTS_OPEN_other": "', '"DRAFT_WORK_ORDERS_withOrder": "', '"cancelledBoth": "']) expect(all, `${language} ${key}`).toContain(key)
    }
    expect(words('en')).toContain('"STOCK_RESERVED_other": "{count} reservations of stock are released by the system: tonight, or when their work order is cancelled."')
  })
})

describe('F9 · F10 · F11: the Cancel window', () => {
  it('F9: a refusal that read the order again reads the check again', () => {
    expect(read('./record/use-lines-acts.ts')).toContain('if (writeProblem(error).reload) readCancelCheck()')
  })
  it('F10: drafts only — listed under what the cancellation changes, no "Stops it"', () => {
    const dialogs = read('./record/view/DailyDialogs.tsx')
    expect(dialogs).toContain("items={cancelDraftsOnly(check) ? [] : check.impact.blocks}")
    expect(dialogs).toContain("items={cancelDraftsOnly(check) ? [...check.impact.blocks, ...check.impact.touches] : check.impact.touches}")
    expect(dialogs).toContain("draftsGo && item.code === 'DRAFT_WORK_ORDERS' ? { ...base, key: 'impact.DRAFT_WORK_ORDERS_withOrder' } : base")
  })
  it('F11: a shipped order is pointed to Close remaining lines (the held Cancel and the check’s words)', () => {
    expect(words('en')).toContain('"cancelState": "Goods left, so it is not cancelled: close the remaining lines instead (a return takes back what shipped)",')
    expect(words('en')).toContain('To stop the rest, use Close remaining lines… instead;')
    expect(words('it')).toContain('Per fermare il resto, usa invece Chiudi le righe rimaste…;')
  })
})
