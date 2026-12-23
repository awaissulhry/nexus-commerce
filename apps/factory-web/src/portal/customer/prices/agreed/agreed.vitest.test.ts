import { readFileSync } from 'node:fs'
import { pricesBandOf } from '../band'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { catalogueFor, createTranslator } from '../../../../lib/i18n/messages'
import { NS, cellChipsOf, offersOf, stepWordsOf, toastOf } from '../../../../lib/agreed-grid/model'
import type { AgreedCell, AgreedSheet } from '../../../../lib/agreed-grid/schema'
import { PORTAL_READ, PORTAL_READ_ONLY, SEED_SHEET } from '../../../../lib/agreed-grid/fixtures'
import { ApiError } from '../../../../lib/api/errors'
import { readPortalAgreed, runPortalAct, yesKeys } from './api'
import { AGREED_EVENT, asksIn, portalDoorOf, portalMayOf, shownSheet } from './model'

/**
 * owr-s4-3 step 3.3 — the customer's Orders › Agreed prices: Bianca (Buyer: price grain + the answer right) says yes and asks; Fiona
 * (Finance: price grain, no answer right) reads only; Dario (Designer: no prices) gets the shut page and nothing is read. The customer
 * never sets a price: no portal route writes one. Look rows A8–A11.
 */

const en = createTranslator('en', catalogueFor('en', NS, 'outside'))
const it_ = createTranslator('it', catalogueFor('it', NS, 'outside'))

function recording(answer: unknown): { api: ApiClient; calls: Array<{ method: string; path: string; body: unknown }> } {
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const request = async (method: string, path: string, options?: { body?: unknown }) => {
    calls.push({ method, path, body: options?.body })
    return answer
  }
  const api = { request, get: (path: string, options?: { body?: unknown }) => request('GET', path, options), post: (path: string, options?: { body?: unknown }) => request('POST', path, options) } as unknown as ApiClient
  return { api, calls }
}

const BIANCA = ['portal.salesOrders.view', 'portal.salesOrders.ask']
const FIONA = ['portal.salesOrders.view', 'portal.payments.view']
const DARIO = ['portal.salesOrders.view', 'portal.samples.view']

describe('owr-s4-3 3.3 — who opens Orders › Agreed prices', () => {
  it('a role that sees prices opens it; one that does not gets the shut page (A11 Dario); no orders right: shut', () => {
    expect(portalDoorOf(BIANCA, true)).toBe('open')
    expect(portalDoorOf(FIONA, true)).toBe('open')
    expect(portalDoorOf(DARIO, false)).toBe('shut')
    expect(portalDoorOf(['portal.documents.view'], true)).toBe('shut')
  })

  it('until My access is read the page waits and reads nothing (fails closed, as the menu)', () => {
    expect(portalDoorOf(BIANCA, null)).toBe('wait')
    const source = readFileSync(new URL('./AgreedPricesPage.tsx', import.meta.url), 'utf8')
    const door = source.slice(source.indexOf('function Door()'), source.indexOf('function Shut()'))
    expect(door).toContain("if (door === 'shut') return <Shut />")
    expect(door).toContain("if (door === 'wait') return <Waiting />")
    expect(source.slice(source.indexOf('function Shut()'), source.indexOf('function Open()'))).not.toContain('readPortalAgreed(')
  })

  it('Bianca says yes and asks; Fiona without the answer right reads only; nobody on the portal types a price', () => {
    expect(portalMayOf(PORTAL_READ)).toEqual({ price: false, yes: true, ask: true })
    expect(portalMayOf(PORTAL_READ_ONLY)).toEqual({ price: false, yes: false, ask: false })
  })
})

describe('owr-s4-3 3.3 — each act through its portal route (server A Shape)', () => {
  const ref = { styleId: 'st-jacket', materialValueId: 'mv-cowhide' }

  it('Yes (one, ticked, all): POST /portal/pricing/agreed/yes with each offer’s version; its count = agreed', async () => {
    const { api, calls } = recording({ agreed: 1, sheet: SEED_SHEET })
    const answer = await runPortalAct(api, 2027, { kind: 'yes', cells: [{ ref, stepId: 'c1-s1', version: 1 }], scope: 'one' })
    expect(answer.count).toBe(1)
    expect(calls).toEqual([{ method: 'POST', path: '/portal/pricing/agreed/yes', body: { year: 2027, cells: [{ ref, stepId: 'c1-s1', version: 1 }] } }])
  })

  it('Ask (a wish or none) and Ask for a better price: POST …/asks; its count = asked', async () => {
    const { api, calls } = recording({ asked: 2, sheet: SEED_SHEET })
    const answer = await runPortalAct(api, 2027, { kind: 'ask', cells: [{ ref, stepId: 'c1-s2' }, { ref, stepId: 'c1-s3' }], wish: null, bulk: true })
    expect(answer.count).toBe(2)
    expect(calls[0]).toEqual({ method: 'POST', path: '/portal/pricing/agreed/asks', body: { year: 2027, cells: [{ ref, stepId: 'c1-s2' }, { ref, stepId: 'c1-s3' }], wish: null } })
  })

  it('Ask the factory for a price (a new row) and Quantity step: POST …/rows, …/steps (owr-s4-9: the step the screen draws next)', async () => {
    const { api, calls } = recording({ sheet: SEED_SHEET })
    await runPortalAct(api, 2027, { kind: 'rowAdd', ref })
    await runPortalAct(api, 2027, { kind: 'stepAdd' }, SEED_SHEET)
    await runPortalAct(api, 2027, { kind: 'stepAdd' })
    expect(calls).toEqual([
      { method: 'POST', path: '/portal/pricing/agreed/rows', body: { year: 2027, ref } },
      // 1 · 51 · 101 on the screen: the next step starts at 201 (+100 from 101 pieces on, core.js plAddTier).
      { method: 'POST', path: '/portal/pricing/agreed/steps', body: { year: 2027, fromQty: 201 } },
      { method: 'POST', path: '/portal/pricing/agreed/steps', body: { year: 2027 } },
    ])
  })

  it('owr-s4-9 walk 17 — the Quantity step press adds the column, every cell of it "price asked" (no price), toast "A new quantity step."', async () => {
    const next = { id: 'c1-s4', from: 201, upTo: null, version: 1 }
    const after: AgreedSheet = {
      ...SEED_SHEET,
      steps: [...SEED_SHEET.steps.slice(0, 2), { ...SEED_SHEET.steps[2]!, upTo: 200 }, next],
      rows: SEED_SHEET.rows.map((row, index) => ({ ...row, cells: [...row.cells, { stepId: next.id, priceId: null, price: null, state: null, ask: { id: `ask-new-${index}`, wish: null, at: '2026-11-30T09:00:00Z' }, version: null }] })),
      counts: { ...SEED_SHEET.counts, asks: SEED_SHEET.counts.asks + SEED_SHEET.rows.length },
    }
    const { api } = recording({ sheet: after })
    const answer = await runPortalAct(api, 2027, { kind: 'stepAdd' }, SEED_SHEET)
    expect(answer.count).toBe(1)
    expect(answer.sheet.steps).toHaveLength(SEED_SHEET.steps.length + 1)
    const words = stepWordsOf(answer.sheet.steps.at(-1)!)
    expect(en(words.key, words.params)).toBe('201 and more')
    for (const row of answer.sheet.rows) {
      const cell = row.cells.at(-1)!
      expect(cell.stepId).toBe(next.id)
      expect(cell.price).toBeNull()
      expect(cellChipsOf(cell, 'portal').map((chip) => chip.id)).toEqual(['ask'])
      expect(en(cellChipsOf(cell, 'portal')[0]!.key)).toBe('price asked')
      expect(it_(cellChipsOf(cell, 'portal')[0]!.key)).toBe('prezzo chiesto')
    }
    const toast = toastOf({ kind: 'stepAdd' }, { ok: true, count: answer.count }, 'portal')
    expect(en(toast.key)).toBe('A new quantity step.')
    expect(toast.tone).toBe('success')
  })

  it('money wall: the customer never sets a price, a step’s end or a percent, and never agrees to its own ask (no call made)', async () => {
    const { api, calls } = recording({ sheet: SEED_SHEET })
    await expect(runPortalAct(api, 2027, { kind: 'price', ref, stepId: 'c1-s1', price: '1.00', version: 1 })).rejects.toThrow()
    await expect(runPortalAct(api, 2027, { kind: 'percent', refs: [ref], pct: '-50' })).rejects.toThrow()
    await expect(runPortalAct(api, 2027, { kind: 'accept', askIds: ['ask-1'], bulk: false })).rejects.toThrow()
    await expect(runPortalAct(api, 2027, { kind: 'stepUpTo', stepId: 'c1-s1', upTo: 10, version: 1 })).rejects.toThrow()
    expect(calls).toEqual([])
    const source = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
    expect(source).not.toContain("'PUT'")
    expect(source).not.toContain('/cells')
  })
})

describe('a new price: the old one beside it, the yes that waits, an ask taken back', () => {
  const cell = (over: Partial<AgreedCell> = {}): AgreedCell => ({ stepId: 's', priceId: 'p', price: '420', state: 'OFFER', ask: null, version: 1, standing: '400', ...over })
  it('a yes that waits is said on its cell and is asked for no more', () => {
    expect(cellChipsOf(cell(), 'portal').map((chip) => chip.key)).toEqual(['cell.offer.portal'])
    expect(cellChipsOf(cell({ yesWaits: true }), 'portal').map((chip) => chip.key)).toEqual(['cell.yesWaits'])
    const row = { styleId: 'a', materialValueId: 'b', product: { code: '', name: '', picture: null }, material: null, cells: [cell(), cell({ stepId: 't', yesWaits: true })], linesUsing: 0 }
    expect(offersOf([row]).map((pick) => pick.stepId)).toEqual(['s'])
  })
  it('no answer came: the same yes goes once more with the same key; a no of the server goes once', async () => {
    const act = { kind: 'yes', cells: [{ ref: { styleId: 'a', materialValueId: 'b' }, stepId: 's', version: 1 }], scope: 'one' } as const
    const keys: string[] = []
    const answering = (first: unknown): ApiClient => ({ post: async (_path: string, options: { idempotencyKey: string }) => { keys.push(options.idempotencyKey); if (keys.length === 1) throw first; return { agreed: 1, undoSeconds: 6, sheet: SEED_SHEET } } }) as unknown as ApiClient
    const keyOf = yesKeys()
    expect(await runPortalAct(answering(new ApiError('unavailable', 0, 'network', 'No connection.')), 2027, act, undefined, keyOf)).toMatchObject({ count: 1, undoSeconds: 6 })
    expect(keys).toHaveLength(2)
    expect(keys[1]).toBe(keys[0])
    // Pressed again by hand it is still the same; another version of the price is another yes.
    expect(keyOf({ year: 2027, cells: act.cells })).toBe(keys[0])
    expect(keyOf({ year: 2027, cells: [{ ...act.cells[0], version: 2 }] })).not.toBe(keys[0])
    keys.length = 0
    await expect(runPortalAct(answering(new ApiError('conflict', 409, 'conflict', 'A yes waits already.')), 2027, act, undefined, keyOf)).rejects.toThrow('A yes waits already.')
    expect(keys).toHaveLength(1)
  })
  it('what was just asked is what was not asked before', () => {
    const sheet = (ids: readonly string[]) => ({ rows: [{ styleId: 'a', materialValueId: 'b', product: { code: '', name: '', picture: null }, material: null, linesUsing: 0, cells: ids.map((id) => cell({ ask: { id, wish: null, at: '' } })) }] })
    expect([...asksIn(sheet(['1', '2']))]).toEqual(['1', '2'])
  })
  it('the words of the message and its Undo are in both languages', () => {
    for (const words of [en, it_]) for (const key of ['said.yesOne', 'said.asked', 'said.undone', 'cell.yesWaitsTip', 'cell.askBack', 'toast.askBack']) expect(words(key), key).not.toBe(key)
  })
})

describe('owr-s4-3 3.3 — the portal’s words (voi in Italian) and the page', () => {
  it('the card says "Your agreed prices", the portal’s chips, the note; the other side is a tab', () => {
    expect(en('bar.yours')).toBe('Your agreed prices')
    // owr-gh-c-visual-p3 (V13-P11#4): one new price is said in the singular.
    expect(en('bar.yesAll', { count: 1 })).toBe('Yes to the new price')
    expect(en('bar.yesAll', { count: 3 })).toBe('Yes to all 3 new prices')
    expect(en('note.body.portal')).toBe('Your order takes the price of its quantity by itself. Ask for a price here: for a new product, for a bigger quantity, or a better price.')
    const band = pricesBandOf(en, 'agreed', '/p/SEED', 2027)
    expect([band.title, band.tabs?.items.map((item) => [item.label, item.href])]).toEqual(['Prices 2027', [['Agreed prices', '/p/SEED/agreed-prices'], ['On my orders', '/p/SEED/prices']]])
    expect(en('foot.lock.portal')).toBe('You ask; the factory answers. You say yes to a new price. You cannot change a factory price.')
    expect(it_('bar.yours')).toBe('I vostri prezzi concordati')
    expect(it_('shut.title.portal')).toBe('Non potete aprire i prezzi.')
  })

  it('the portal’s Italian words never say "tu"', () => {
    const TU = /\b(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|sei|vuoi|devi)\b/i
    for (const key of ['bar.yours', 'bar.offers.portal', 'bar.asks.portal', 'cell.ask', 'cell.wishLabel', 'add.button.portal', 'add.line.portal', 'bulk.yes', 'bulk.ask', 'foot.lock.portal', 'note.body.portal', 'shut.title.portal', 'shut.body.portal', 'page.retry.portal', 'refused.forbidden.portal', 'toast.rowAdded.portal']) {
      expect(it_(key), key).not.toMatch(TU)
    }
  })

  it('a customer’s page only; reads again on agreed_price.changed; one card (the session’s own party)', () => {
    const route = readFileSync(new URL('../../../../app/(portal)/p/[party]/agreed-prices/page.tsx', import.meta.url), 'utf8')
    expect(route).toContain("kinds.includes('CUSTOMER')")
    expect(route).toContain('<NotInAccessHere />')
    const source = readFileSync(new URL('./AgreedPricesPage.tsx', import.meta.url), 'utf8')
    expect(AGREED_EVENT).toBe('agreed_price.changed')
    expect(source).toContain('change.type === AGREED_EVENT && later()')
    expect(source.match(/<AgreedGrid /g)).toHaveLength(1)
    expect(source).toContain('<AgreedGrid door="portal"')
  })
})

describe('N33 F1 — the customer’s Agreed prices filter bar', () => {
  function reading(answer: unknown): { api: ApiClient; queries: unknown[] } {
    const queries: unknown[] = []
    const api = { get: async (_path: string, options?: { query?: unknown }) => (queries.push(options?.query), answer) } as unknown as ApiClient
    return { api, queries }
  }

  it('the read carries the bar’s term; none: no `f` (the year stays the page’s own); the other callers read the whole sheet', async () => {
    const { api, queries } = reading(PORTAL_READ)
    await readPortalAgreed(api, undefined, undefined, 'asked:yes')
    await readPortalAgreed(api)
    expect(queries).toEqual([{ year: undefined, f: 'asked:yes' }, { year: undefined, f: undefined }])
  })

  // The bar takes ids (uuids): the seed sheet with its made-up ids put to uuids.
  const UUID: Readonly<Record<string, string>> = Object.fromEntries(['st-suit', 'st-jacket', 'st-gloves', 'st-hoodie', 'mv-kangaroo', 'mv-cowhide'].map((key, index) => [key, `11111111-1111-4111-8111-00000000000${index + 1}`]))
  const id = (key: string | null): string | null => (key === null ? null : UUID[key]!)
  const SHEET: AgreedSheet = {
    ...SEED_SHEET,
    rows: SEED_SHEET.rows.map((row) => ({ ...row, styleId: id(row.styleId)!, materialValueId: id(row.materialValueId) })),
    choices: SEED_SHEET.choices.map((choice) => ({ ...choice, styleId: id(choice.styleId)!, materialValueId: id(choice.materialValueId) })),
  }
  const styles = (sheet: AgreedSheet) => sheet.rows.map((row) => row.styleId)

  it('an act’s whole answer is kept under the bar: the rows, the counts and the new row’s choices follow it', () => {
    expect(shownSheet(SHEET, '')).toBe(SHEET)
    const gloves = shownSheet(SHEET, `product:${UUID['st-gloves']}`)
    expect(styles(gloves)).toEqual([UUID['st-gloves']])
    expect(gloves.counts).toEqual({ agreed: 3, offers: 0, asks: 1 })
    expect(gloves.choices.map((choice) => choice.styleId)).toEqual([UUID['st-gloves']])
    expect(styles(shownSheet(SHEET, 'asked:yes'))).toEqual([UUID['st-gloves']])
    expect(shownSheet(SHEET, 'asked:no').rows).toHaveLength(3)
    // A row the customer adds asks the factory for each price: under "asked: no" none can be added there.
    expect(shownSheet(SHEET, 'asked:no').choices).toEqual([])
    expect(shownSheet(SHEET, 'asked:yes').choices).toEqual(SHEET.choices)
    expect(shownSheet(SHEET, `material:${UUID['mv-cowhide']}`).rows.map((row) => [row.styleId, row.materialValueId])).toEqual([
      [UUID['st-suit'], UUID['mv-cowhide']],
      [UUID['st-jacket'], UUID['mv-cowhide']],
    ])
    expect(shownSheet(SHEET, 'material:NONE').rows).toEqual([])
    expect(shownSheet(SHEET, 'material:NONE').choices.map((choice) => choice.styleId)).toEqual([UUID['st-hoodie']])
  })

  it('the page draws the bar above the note, reads with the address’s term, keeps an act’s answer under it, says "No rows with these filters"', () => {
    const source = readFileSync(new URL('./AgreedPricesPage.tsx', import.meta.url), 'utf8')
    const open = source.slice(source.indexOf('function Open()'))
    expect(open.indexOf('<ListFilterBar filter={bar} />')).toBeGreaterThan(-1)
    expect(open.indexOf('<ListFilterBar filter={bar} />')).toBeLessThan(open.indexOf('<AgreedNote'))
    expect(open).toContain('readPortalAgreed(api, undefined, abort.signal, f)')
    expect(open).toContain('sheet: shownSheet(sheet, f)')
    expect(open).toContain('<NoRowsWithFilters filter={bar} />')
    expect(source).not.toMatch(/SavedViews|listKey=\{(?!null)/)
  })
})
