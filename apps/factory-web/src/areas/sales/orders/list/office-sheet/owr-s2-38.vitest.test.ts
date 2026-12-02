import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { createTranslator, catalogueFor } from '../../../../../lib/i18n/messages'
import { DESIGNER_ORDERS_MAX } from './api'
import { designerReceiptOf, designerStepOf, runGiveDesigner } from './give-designer'

/**
 * owr-s2-38 step 2 — look round 6 W-14c "Give n orders to the designer" (prototype sheet.js:152 `bulkDesign` → app.js:214 toast: the
 * design gives at once, no window). The S2 lead's call: ONE designer in the company → the orders go to that person at once (today's
 * `POST /sales/orders/designer`) and ONE line says it; several → the pick window stays (kept beside the design, why: several designers
 * need a pick), 520 wide; none → the line "Nobody has the designer role yet.". Written, not run (Owner rule).
 */

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const BEA = { id: 'user-2', name: 'Bea Example', me: false }
const CARLO = { id: 'user-3', name: 'Carlo Example', me: false }
const refusal = () => 'refused'

/** A made-up API: the designers it lists, and every call it got. */
function fakeApi(people: readonly { id: string; name: string; me: boolean }[] | Error, added = 2) {
  const calls: Array<{ method: 'get' | 'post'; path: string; body?: unknown }> = []
  const api = {
    get: async (path: string, options: { schema: { parse: (value: unknown) => unknown } }) => {
      calls.push({ method: 'get', path })
      if (people instanceof Error) throw people
      return options.schema.parse({ people })
    },
    post: async (path: string, options?: { body?: unknown }) => (calls.push({ method: 'post', path, body: options?.body }), { added }),
  } as unknown as ApiClient
  return { api, calls }
}

describe('owr-s2-38 step 2 — the step: ONE designer gives at once, several pick, none says so', () => {
  it('designerStepOf', () => {
    expect(designerStepOf([BEA])).toEqual({ kind: 'give', person: BEA })
    expect(designerStepOf([BEA, CARLO])).toEqual({ kind: 'pick' })
    expect(designerStepOf([])).toEqual({ kind: 'none' })
  })

  it('the receipt line is the window\'s own words: "<name> is on n orders now", then the skipped ones', () => {
    expect(designerReceiptOf(t, 2, 'Bea Example', 0)).toBe('Bea Example is on 2 orders now')
    expect(designerReceiptOf(t, 1, 'Bea Example', 3)).toBe('Bea Example is on 1 order now · 3 skipped')
  })
})

describe('owr-s2-38 step 2 — the run over the plan\'s orders', () => {
  it('ONE designer: the designers are read, then ONE give with every order id and that person — no window', async () => {
    const { api, calls } = fakeApi([BEA])
    const run = await runGiveDesigner(api, [{ id: 'order-1', kind: 'ORDER' }, { id: 'order-3', kind: 'ORDER' }], 1, t, refusal)
    expect(run).toEqual({ kind: 'said', tone: 'success', words: 'Bea Example is on 2 orders now · 1 skipped', gave: true })
    expect(calls).toEqual([
      { method: 'get', path: '/sales/orders/designer/people' },
      { method: 'post', path: '/sales/orders/designer', body: { orderIds: ['order-1', 'order-3'], requestIds: [], userId: 'user-2' } }, // owr-s2-fl2: + requestIds
    ])
  })

  it('several designers: the pick window, nothing given', async () => {
    const { api, calls } = fakeApi([BEA, CARLO])
    expect(await runGiveDesigner(api, [{ id: 'order-1', kind: 'ORDER' }], 0, t, refusal)).toEqual({ kind: 'pick' })
    expect(calls.filter((call) => call.method === 'post')).toEqual([])
  })

  it('no designer: the line says so, nothing given', async () => {
    const { api, calls } = fakeApi([])
    expect(await runGiveDesigner(api, [{ id: 'order-1', kind: 'ORDER' }], 0, t, refusal)).toEqual({ kind: 'said', tone: 'warning', words: 'Nobody has the designer role yet.', gave: false })
    expect(calls.filter((call) => call.method === 'post')).toEqual([])
  })

  it('nothing to give or too many: said before any read', async () => {
    const none = fakeApi([BEA])
    expect(await runGiveDesigner(none.api, [], 2, t, refusal)).toMatchObject({ kind: 'said', tone: 'warning', gave: false })
    expect(none.calls).toEqual([])
    const many = fakeApi([BEA])
    const rows = Array.from({ length: DESIGNER_ORDERS_MAX + 1 }, (_, index) => ({ id: `order-${index}`, kind: 'ORDER' as const }))
    expect(await runGiveDesigner(many.api, rows, 0, t, refusal)).toEqual({ kind: 'said', tone: 'warning', words: `At most ${DESIGNER_ORDERS_MAX} orders at once.`, gave: false })
    expect(many.calls).toEqual([])
  })

  it('a refused read: the sheet\'s refusal words, nothing given; a give that joins none: a warning, the sheet reads again', async () => {
    const failed = fakeApi(new Error('no'))
    expect(await runGiveDesigner(failed.api, [{ id: 'order-1', kind: 'ORDER' }], 0, t, refusal)).toEqual({ kind: 'said', tone: 'warning', words: 'refused', gave: false })
    const zero = fakeApi([BEA], 0)
    expect(await runGiveDesigner(zero.api, [{ id: 'order-1', kind: 'ORDER' }], 0, t, refusal)).toMatchObject({ kind: 'said', tone: 'warning', gave: true })
  })
})

describe('owr-s2-38 step 2 — the sheet and the window', () => {
  it('the bulk act runs the give (the window only on "pick"); one run at a time', () => {
    const hook = read('./use-office-sheet.ts')
    expect(hook).toContain("import { runGiveDesigner } from './give-designer'")
    expect(hook).toContain('void runGiveDesigner(api, plan.go, skipped, t, (error) => refusalWordsOf(error, t))')
    expect(hook).toContain("if (run.kind === 'pick') return setShown({ kind: 'designer', rows: plan.go, skipped })")
    expect(hook).toContain('if (designerRunning.current) return')
    // the act stays in the bulk bar with its count (owr-s2-15)
    expect(hook).toContain("{ id: 'designer', words: t('office.bulk.designer'), icon: 'image', run: openDesigner,")
  })

  it('the window (several designers) is 520 and says the ONE receipt line', () => {
    const view = read('./windows/GiveDesignerWindow.tsx')
    expect(view).toMatch(/size="md"\n\s+width=\{520\}/)
    expect(view).toContain('onDone(designerReceiptOf(t, answer.added, name, skipped))')
  })
})

describe('owr-s2-38 step 3 — W-14e Review and save: "<number> · <subject> · N changes" (prototype rec.js:394), no customer', () => {
  // owr-s2-42 item 4 (pins moved): the sheet hosts the order page's ONE window (record/view/lines/ReviewSave.tsx); the subtitle is that
  // window's, through the ONE title rule and its own count (the table's rows) — owr-s2-42.vitest.test.ts draws it in en and it.
  it('the ONE title rule, then the count of changes; no subject: "New order" — in the ONE window', () => {
    const review = read('../../record/view/lines/ReviewSave.tsx')
    expect(review).toContain("const named = orderTitleWith(order.number, subject, f('owr.band.newOrder'))")
    expect(review).toContain("const subtitle = rows.length > 0 ? `${named} · ${t('review.changes', { count: rows.length })}` : named")
    expect(review).not.toContain('legalName')
  })

  it('the sheet hands it the row\'s subject and no customer; the window is 760', () => {
    const view = read('./windows/ReviewChangeWindow.tsx')
    expect(view).toContain('subject={row.subject ?? null}')
    expect(view).not.toContain('row.party.name')
    expect(read('../../record/view/lines/ReviewSave.tsx')).toMatch(/\n\s+width=\{760\}/)
  })

  it('the words in en AND it', () => {
    for (const locale of ['en', 'it'] as const) {
      const review = (JSON.parse(read(`../../../../../../messages/${locale}/orders.json`)) as { review: Record<string, string> }).review
      for (const key of ['changes_one', 'changes_other', 'heading']) expect(review[key], `${locale} ${key}`).toBeTruthy()
      const sheet = (JSON.parse(read(`../../../../../../messages/${locale}/orders-sheet.json`)) as { office: { review: Record<string, string> } }).office.review
      for (const key of ['newOrder', 'saved']) expect(sheet[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})
