import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { rightRef } from '../../../lib/i18n/rights'
import { overrideOf, overrideWarningsOf, reasonReady } from '../../../lib/window-shell/override'
import { getRecutOptions, makeRecutTicket } from './api'
import { canAs, RECUT_OPTIONS, ROWS } from './demo/fixtures'
import { designScreen } from './fixtures'
import { addressOf, END_BITS, recutAnywayWords, recutBody, recutChoices, recutFirstSource, recutHeld, recutOpenHeld, recutRefusalWords, recutRequestOf, writeProblem } from './model'
import type { ScrapModel } from './view/ScrapView'

/**
 * owr-s5-ns-recut-w (no-stops S1b; C56; design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/plan-S5.md § S1b) — Make the recut
 * ticket on the office Scrap page: no screen made a recut ticket, although the server makes one from an OPEN recut request (POST
 * /production/recut-tickets) and its options name the material's other lots (S1a, `otherLots`). The row's detail offers the button on an
 * open recut request (held without production.recuts, without a bundle, while busy); the window shows the bundle, colour and size, part
 * and sets read only and From in order (the bundle's own lots, the other lots of its shade, end bits, then another shade, marked); Make
 * the ticket sends the request's part, sets and reason with the lot or end bits. A lot of another shade: the override kit's 409
 * `override/LOT_NOT_SAME_SHADE` opens "Do it anyway…" (the page's words) and the SAME body goes again with `override`; `check/` (no right
 * to pass it) and the rules' `refusal/` stay in the window in the server's words. Made-up data.
 */

// The DS Modal and DetailModal draw into a portal once hydrated (nothing in a server render): here an open window draws its title,
// body and foot in place.
vi.mock('../../../lib/i18n/ds-parts', async (original) => {
  const inPlace = ({ open, title, children, footer }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode; readonly footer?: ReactNode }) =>
    open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children, footer ?? null) : null
  return { ...(await original<typeof import('../../../lib/i18n/ds-parts')>()), Modal: inPlace, DetailModal: inPlace }
})

function render(model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'lists', 'records', 'scrap']) }, createElement(View, { model })))
}

describe('owr-s5-ns-recut-w — Make the recut ticket', () => {
  const words = (locale: (typeof LOCALES)[number]) => createTranslator(locale, messagesFor(locale, ['scrap']).scrap ?? {})
  const request = RECUT_OPTIONS.replacements[0]!
  const [own, same, other] = [RECUT_OPTIONS.shadeLots[0]!, RECUT_OPTIONS.otherLots[0]!, RECUT_OPTIONS.otherLots[1]!]
  const draft = { options: RECUT_OPTIONS, replacementId: request.id, source: own.id }
  const ID = '0190f0e2-9999-7000-8000-000000000001'
  const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
  const stop = (path: string, message: string) => new ApiError('conflict', 409, 'conflict', message, null, [{ path, message }])

  /** A made-up office: it records each request (method, path, query, body, key) and answers it in turn (an Error is thrown). */
  function office(answers: readonly unknown[]) {
    const calls: { method: HttpMethod; path: string; query: unknown; body: unknown; key: string | undefined }[] = []
    let next = 0
    const send = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
      calls.push({ method, path, query: options.query, body: options.body, key: options.idempotencyKey })
      const value = answers[next++]
      if (value instanceof Error) throw value
      return (options.schema ? options.schema.parse(value) : value) as T
    }
    const api: ApiClient = { request: send, get: (path, options) => send('GET', path, options), post: (path, options) => send('POST', path, options), bytes: async () => { throw new Error('no files here') } }
    return { api, calls }
  }

  const caseOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model as unknown as { readonly role: string; readonly model: ScrapModel }
  /** The production manager's page with this row's detail open. */
  const openedAt = (rowId: string) => ({ ...caseOf('item'), model: { ...caseOf('item').model, address: addressOf(new URLSearchParams(`open=${rowId}`)) } })

  /** The opening tag of the Make the recut ticket button in a rendered case. */
  const recutButton = (html: string, label: string) => {
    const at = html.indexOf(label)
    return at < 0 ? null : html.slice(html.lastIndexOf('<button', at), at)
  }

  it('is shown on an OPEN recut request only, held with words: no production.recuts, no bundle, busy', () => {
    const manager = canAs('manager')
    expect(manager.recuts).toBe(true)
    expect(recutOpenHeld(ROWS[0]!, manager, false)).toBeNull()
    expect(recutOpenHeld(ROWS[0]!, canAs('inspector'), false)).toEqual({ key: 'held.permission', params: { right: rightRef('production.recuts') } })
    expect(recutOpenHeld({ ...ROWS[0]!, bundle: null }, manager, false)).toEqual({ key: 'recut.held.noBundle' })
    expect(recutOpenHeld(ROWS[0]!, manager, true)).toEqual({ key: 'held.busy' })
    const label = words('en')('recut.open')
    // Row 1 has an open recut request: the button, not held, for the production manager; held with the right's words for the inspector.
    expect(recutButton(render(caseOf('item'), 'en'), label)).not.toBeNull()
    expect(recutButton(render(caseOf('item'), 'en'), label)).not.toContain('aria-description')
    expect(recutButton(render(caseOf('item-recut-held'), 'en'), label)).toContain('aria-description')
    // A done recut (row 4) and an open lower quantity (row 2) offer none.
    for (const index of [3, 1]) expect(recutButton(render(openedAt(ROWS[index]!.id), 'en'), label), `row ${index + 1}`).toBeNull()
  })

  // owr-s5-ns-recut-link (look finding 1): a request that has its ticket shows the ticket's number (a link to the work order's Cutting &
  // bundles tab, for who may open it), never the button that would open a held window.
  it('names the ticket of a request that has one — a link with workorders.view, the number alone without — and offers no button', () => {
    const base = caseOf('item')
    const row = ROWS[0]!
    const recut = row.replacements.find((replacement) => replacement.kind === 'RECUT' && replacement.status === 'OPEN')!
    const withTicket = { ...row, replacements: row.replacements.map((replacement) => (replacement.id === recut.id ? { ...replacement, ticket: { id: ID, number: 'CTA-2026-00042' } } : replacement)) }
    const items = (base.model.rows.items ?? []).map((item) => (item.id === row.id ? withTicket : item))
    const at = (workOrders: boolean) => ({ ...base, model: { ...base.model, rows: { ...base.model.rows, items }, can: { ...base.model.can, workOrders } } })
    const linked = render(at(true), 'en')
    expect(recutButton(linked, words('en')('recut.open'))).toBeNull()
    expect(linked).toContain(`href="${base.model.prefix}/production/work-orders/${row.workOrder.id}?tab=cutting"`)
    expect(linked).toContain('Recut ticket CTA-2026-00042')
    const plain = render(at(false), 'en')
    expect(plain).toContain('Recut ticket CTA-2026-00042')
    expect(plain).not.toContain('?tab=cutting')
    expect(render(at(true), 'it')).toContain('Buono di ritaglio CTA-2026-00042')
  })

  it('offers From in order: the bundle’s own lots, the other lots of its shade, end bits, then another shade (marked)', () => {
    expect(recutChoices(RECUT_OPTIONS).map((choice) => [choice.kind, choice.lot?.code ?? null])).toEqual([
      ['own', own.code],
      ['same', same.code],
      ['endBits', null],
      ['other', other.code],
    ])
    // The server's order of other lots does not matter: another shade always comes last, after end bits.
    const mixed = { ...RECUT_OPTIONS, otherLots: [other, same] }
    expect(recutChoices(mixed).map((choice) => choice.id)).toEqual([own.id, same.id, END_BITS, other.id])
    // Picked when it opens: the bundle's own lot; without one, a lot of its shade; without either, end bits — never another shade.
    expect(recutFirstSource(RECUT_OPTIONS)).toBe(own.id)
    expect(recutFirstSource({ ...RECUT_OPTIONS, shadeLots: [] })).toBe(same.id)
    expect(recutFirstSource({ ...RECUT_OPTIONS, shadeLots: [], otherLots: [other] })).toBe(END_BITS)
    const html = render(caseOf('recut'), 'en')
    const order = [own.code, same.code, words('en')('recut.endBits'), other.code].map((text) => html.indexOf(text))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).toContain(words('en')('recut.other'))
    expect(render(caseOf('recut'), 'it')).toContain('Altra tonalità')
  })

  it('holds Make the ticket with why: no right, not read yet, the bundle refused now, a ticket already, no From, busy', () => {
    const manager = canAs('manager')
    expect(recutHeld(draft, manager, false)).toBeNull()
    expect(recutHeld(draft, canAs('planner'), false)).toEqual({ key: 'held.permission', params: { right: rightRef('production.recuts') } })
    expect(recutHeld({ ...draft, options: null }, manager, false)).toEqual({ key: 'held.loading' })
    expect(recutHeld({ ...draft, options: { ...RECUT_OPTIONS, refusal: { code: 'BUNDLE_NOT_ACTIVE', message: 'Bundle DEMO-BN-0001 is voided.' } } }, manager, false)).toEqual({ key: 'recut.held.refused' })
    expect(recutHeld({ ...draft, options: { ...RECUT_OPTIONS, replacements: [] } }, manager, false)).toEqual({ key: 'recut.held.hasTicket' })
    expect(recutRequestOf(RECUT_OPTIONS, ID)).toBeNull()
    expect(recutHeld({ ...draft, source: '' }, manager, false)).toEqual({ key: 'recut.held.from' })
    expect(recutHeld(draft, manager, true)).toEqual({ key: 'held.busy' })
  })

  it('sends the request’s part, sets and reason with the row’s bundle and the lot, or end bits; the reason as the server takes it', () => {
    expect(recutBody(ROWS[0]!, request, own.id)).toEqual({ replacementId: request.id, bundleId: ROWS[0]!.bundle!.id, part: null, quantity: 1, reason: request.reason, lotId: own.id })
    expect(recutBody(ROWS[0]!, request, END_BITS)).toEqual({ replacementId: request.id, bundleId: ROWS[0]!.bundle!.id, part: null, quantity: 1, reason: request.reason, endBits: true })
    expect(recutBody(ROWS[0]!, { ...request, part: 'sleeve', quantity: 2, reason: `  ${'x'.repeat(400)}  ` }, other.id)).toMatchObject({ part: 'sleeve', quantity: 2, reason: 'x'.repeat(300), lotId: other.id })
  })

  it('reads the options of the row’s bundle (otherLots too), then makes the ticket under its key', async () => {
    const desk = office([RECUT_OPTIONS, { ticket: { id: ID, number: 'DEMO-CT-0042', code: 'DEMO-CT-0042' }, warnings: [], replayed: false }])
    const options = await getRecutOptions(desk.api, ROWS[0]!.bundle!.id)
    expect(desk.calls[0]).toMatchObject({ method: 'GET', path: '/production/recut-tickets/options', query: { bundleId: ROWS[0]!.bundle!.id } })
    expect(options.otherLots.map((lot) => lot.sameShade)).toEqual([true, false])
    const made = await makeRecutTicket(desk.api, recutBody(ROWS[0]!, request, own.id), 'key-1')
    expect(made.ticket.number).toBe('DEMO-CT-0042')
    expect(desk.calls[1]).toMatchObject({ method: 'POST', path: '/production/recut-tickets', key: 'key-1', body: { replacementId: request.id, lotId: own.id, reason: request.reason } })
    expect(words('en')('recut.made', { number: made.ticket.number })).toBe('Recut ticket DEMO-CT-0042 made: the cutting table lists it.')
  })

  it('another shade, for who may pass it: "Do it anyway…" in the page’s words, then the SAME body again with the typed reason', async () => {
    const desk = office([passable(['LOT_NOT_SAME_SHADE']), { ticket: { id: ID, number: 'DEMO-CT-0043', code: 'DEMO-CT-0043' }, warnings: [], replayed: false }])
    const body = recutBody(ROWS[0]!, request, other.id)
    const caught = await makeRecutTicket(desk.api, body, 'key-1').catch((error: unknown) => error)
    const warnings = overrideWarningsOf(caught)!
    expect(warnings.map((warning) => warning.code)).toEqual(['LOT_NOT_SAME_SHADE'])
    expect(recutRefusalWords(passable(['LOT_NOT_SAME_SHADE']))).toBe("The API's words for LOT_NOT_SAME_SHADE.")
    for (const locale of LOCALES) {
      const lines = recutAnywayWords(warnings, words(locale), other.code)
      expect(lines[0]!.words, locale).toBe(words(locale)('recut.anyway.LOT_NOT_SAME_SHADE', { lot: other.code }))
      expect(lines[0]!.words, locale).toContain(other.code)
    }
    // A code the page has no words for keeps the API's.
    expect(recutAnywayWords([{ code: 'NEW_WARNING', words: 'The API words' }], words('en'), other.code)).toEqual([{ code: 'NEW_WARNING', words: 'The API words' }])
    // The window: typed first (held under 3 characters), then its act — Make the ticket — sends the same body with `override`.
    expect(reasonReady('ok')).toBe(false)
    const typed = '  The customer takes the darker panel on the back.  '
    await makeRecutTicket(desk.api, recutBody(ROWS[0]!, request, other.id, overrideOf(warnings, typed)), 'key-2')
    expect(desk.calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['POST', '/production/recut-tickets', body],
      ['POST', '/production/recut-tickets', { ...body, override: { reason: 'The customer takes the darker panel on the back.', codes: ['LOT_NOT_SAME_SHADE'] } }],
    ])
    expect(render(caseOf('recut-anyway'), 'en')).toContain('DEMO-LOT-0115 is another shade')
  })

  it('without inventory.shade.override (check/), and the rules (refusal/): no window, the server’s words in the Banner; anything else in ours', () => {
    const shade = 'Lot DEMO-LOT-0115 is not the shade of the bundle (DEMO-LOT-0101): cut from the same shade lot or from end bits.'
    expect(overrideWarningsOf(stop('check/LOT_NOT_SAME_SHADE', shade))).toBeNull()
    expect(recutRefusalWords(stop('check/LOT_NOT_SAME_SHADE', shade))).toBe(shade)
    for (const code of ['REPLACEMENT_HAS_TICKET', 'MORE_THAN_BUNDLE', 'BUNDLE_NOT_ACTIVE']) {
      expect(overrideWarningsOf(stop(`refusal/${code}`, `Words of ${code}.`)), code).toBeNull()
      expect(recutRefusalWords(stop(`refusal/${code}`, `Words of ${code}.`)), code).toBe(`Words of ${code}.`)
    }
    // A hard stop beside a warning: no window; both said.
    const mixed = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'override/LOT_NOT_SAME_SHADE', message: 'Another shade.' }, { path: 'refusal/MORE_THAN_BUNDLE', message: 'Too many sets.' }])
    expect(overrideWarningsOf(mixed)).toBeNull()
    expect(recutRefusalWords(mixed)).toBe('Another shade. Too many sets.')
    const forbidden = new ApiError('forbidden', 403, 'forbidden', 'No.')
    expect(recutRefusalWords(forbidden)).toBeNull()
    expect(writeProblem(forbidden)).toEqual({ key: 'problem.forbidden' })
    expect(render(caseOf('recut-refused'), 'it')).toContain(shade)
  })

  it('draws its window and the detail in both languages, open in place, with no key or placeholder left', () => {
    const left = /\b(?:recut|held|item|common|replace|replacement|notice|problem|override)\.[a-zA-Z_]+(?:\.[a-zA-Z_]+)*\b/
    for (const id of ['item', 'item-recut-held', 'recut', 'recut-other', 'recut-anyway', 'recut-loading', 'recut-has-ticket', 'recut-refused', 'recut-notice']) {
      for (const locale of LOCALES) {
        const html = render(caseOf(id), locale).replace(/\b(?:production\.[a-z.]+|workorders\.[a-z.]+|money\.cost)\b/g, '')
        expect(html.match(left)?.[0] ?? null, `${id} (${locale})`).toBeNull()
        expect(html.match(/\{[a-zA-Z]+\}/)?.[0] ?? null, `${id} (${locale}) placeholder`).toBeNull()
      }
    }
    // Read only: the bundle, colour and size, part (whole garments) and sets; no money, no person.
    const html = render(caseOf('recut'), 'en')
    for (const text of ['DEMO-BN-0001', 'NER 50', words('en')('recut.whole'), words('en')('recut.sets')]) expect(html).toContain(text)
    expect(html).not.toMatch(/€|EUR|Carlo Prova|Bea Esempio/)
    expect(render(caseOf('recut-loading'), 'en')).toContain(words('en')('held.loading'))
    expect(render(caseOf('recut-has-ticket'), 'it')).toContain(words('it')('recut.held.hasTicket'))
  })

  it('has its words in both languages, the recut ticket said as the cutting table says it', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      for (const key of ['open', 'from', 'own', 'same', 'other', 'endBits', 'go', 'cell', 'part', 'whole', 'sets', 'readFailed', 'held.noBundle', 'held.hasTicket', 'held.refused', 'held.from']) expect(t(`recut.${key}`), `${locale}: ${key}`).not.toBe(`recut.${key}`)
      expect(t('recut.made', { number: 'N' })).not.toContain('{')
      expect(t('recut.madeCheck', { number: 'N', words: 'W' })).toContain('W')
    }
    const floor = createTranslator('it', messagesFor('it', ['floor-fabriccut'])['floor-fabriccut'] ?? {})
    expect(words('it')('recut.open').toLowerCase()).toContain(floor('recut.type').toLowerCase())
    expect(words('it')('recut.open')).toBe('Crea il buono di ritaglio')
  })
})
