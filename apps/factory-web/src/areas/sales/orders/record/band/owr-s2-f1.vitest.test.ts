import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import type { ApiClient } from '../../../../../lib/api/client'
import { ORDER_FLOW_NS } from '../flow-words'
import { PeopleDoors } from '../view/overview/FlowParts'
import { BAND_TAG_ICON } from './view/BandParts'
import { giveToCustomersDesigner, requestBandSchema } from './api'
import { bandTagsOf, designWithHelpOf } from './model'

/**
 * owr-s2-f1 (finish audit OFFICE-ORDERS rows 1, 2, 3, 36; prototype rec.js:80-81 the band's flags, office.js:74 DESIGN_WORD `help`,
 * rec.js:104 + core.js:746 designHelp): the Draft / Sent band's flags; the 4th design state "The designer helps"; "Give the graphics to the
 * designer" in ONE press. Written, not run (the Owner's rule: the checks at the end).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))

describe('row 2: the design state HELP — "The designer helps" (pink)', () => {
  it('the approvals decide; with none, the customer\'s designer on the order is HELP; else no state', () => {
    expect(designWithHelpOf(null, true)).toBe('HELP')
    expect(designWithHelpOf(null, false)).toBeNull()
    expect(designWithHelpOf(null, undefined)).toBeNull()
    expect(designWithHelpOf('WAITS', true)).toBe('WAITS')
    expect(designWithHelpOf('APPROVED', true)).toBe('APPROVED')
  })
  it('the band\'s tag: the design\'s words and image icon, in the design\'s pink (a class on the DS Tag)', () => {
    expect(bandTagsOf({ life: 'CONFIRMED', design: 'HELP' })).toEqual([{ kind: 'DESIGN', tone: 'neutral', key: 'tag.DESIGN_HELP', className: 'fw-band-tag-pink' }])
    expect(bandTagsOf({ life: 'CONFIRMED', design: 'WAITS' })[0]).not.toHaveProperty('className')
    expect(BAND_TAG_ICON['tag.DESIGN_HELP']).toBeDefined()
    expect(read('./view/band.css')).toContain('.nds-tag.fw-band-tag-pink { color: var(--nds-grid-tone-pink-fg); background: var(--nds-grid-tone-pink-bg); }')
    expect(read('./view/BandParts.tsx')).toContain('{...(tag.className ? { className: tag.className } : {})}')
  })
  it('the confirmed order: the flow reads the order\'s withDesigner', () => {
    expect(read('./use-order-flow.ts')).toContain('state: designWithHelpOf(design.state, order?.withDesigner)')
    expect(read('../../api.ts')).toContain('withDesigner: z.boolean().optional(),')
  })
})

describe('row 1: the Draft / Sent band carries its flags', () => {
  it('Customer on hold (Draft / Sent only), the design (HELP), Restricted — in the design\'s order', () => {
    expect(bandTagsOf({ life: 'SENT', customerOnHold: true, design: 'HELP', restricted: true }).map((tag) => tag.key)).toEqual(['tag.CUSTOMER_ON_HOLD', 'tag.DESIGN_HELP', 'tag.RESTRICTED'])
    expect(bandTagsOf({ life: 'CONFIRMED', customerOnHold: true }).map((tag) => tag.key)).toEqual([])
  })
  it('the Draft page draws them in its band: the hold from the band read, HELP from withDesigner, Restricted from the office read', () => {
    const view = read('../../draft/view/OfficeDraftView.tsx')
    // owr-s1-r5-3: the design's own state now (its requests), else HELP from withDesigner as before.
    expect(view).toContain("const bandTags = bandTagsOf({ life: life.life, customerOnHold: model.band?.customerOnHold === true, design: model.design ? model.design.state : model.band?.withDesigner ? 'HELP' : null, restricted: !!model.restrict?.now")
    expect(view).toContain('...(bandTags.length > 0 ? { meta: <BandTags tags={bandTags} /> } : {})')
    expect(requestBandSchema.parse({ id: 'r', version: 1, number: null, subject: null, party: { id: 'p', code: 'C', name: 'N' }, life: 'SENT', picture: null, open: { count: 0, confirmHeld: false, lines: [] }, may: { confirm: true, picture: true }, customerOnHold: true }).customerOnHold).toBe(true)
  })
})

describe('row 3: Give the graphics to the designer — ONE press', () => {
  it('the call names no person: the server gives each record to its customer\'s Factory designer', async () => {
    const calls: { path: string; body: unknown }[] = []
    const api = { post: (path: string, options: { body: unknown }) => (calls.push({ path, body: options.body }), Promise.resolve({ added: 1 })) } as unknown as ApiClient
    await giveToCustomersDesigner(api, { kind: 'ORDER', id: 'o1' })
    await giveToCustomersDesigner(api, { kind: 'REQUEST', id: 'r1' })
    expect(calls).toEqual([
      { path: '/sales/orders/designer', body: { orderIds: ['o1'] } },
      { path: '/sales/orders/designer', body: { requestIds: ['r1'] } },
    ])
  })
  it('the button presses the give (never the Followers window); without a give it is not drawn; a refusal is said under the doors', () => {
    const noop = () => undefined
    expect(html(createElement(PeopleDoors, { onFollowers: noop, designer: true }))).not.toContain('Give the graphics to the designer')
    expect(html(createElement(PeopleDoors, { onFollowers: noop, designer: true, onGive: noop }))).toContain('Give the graphics to the designer')
    expect(html(createElement(PeopleDoors, { onFollowers: noop, designer: false, onGive: noop }))).not.toContain('Give the graphics to the designer')
    expect(html(createElement(PeopleDoors, { onFollowers: noop, designer: true, onGive: noop, give: { busy: false, problem: 'No designer yet.' } }))).toContain('No designer yet.')
    const parts = read('../view/overview/FlowParts.tsx')
    expect(parts).toContain('{designer && onGive ? (')
    expect(parts).toContain('heldReason={give?.busy ? f(\'people.giving\') : null} onClick={onGive}')
  })
  it('the confirmed page and the Draft page wire it; the button goes once the design work is on (HELP counts)', () => {
    expect(read('../view/overview/PeopleCard.tsx')).toContain('{...(actions?.flow?.onGiveDesigner ? { onGive: actions.flow.onGiveDesigner } : {})} give={model.flow.give ?? null}')
    expect(read('./use-order-flow.ts')).toContain("giveToCustomersDesigner(api, { kind: 'ORDER', id: orderId })")
    expect(read('../../draft/OfficeDraftPage.tsx')).toContain("giveToCustomersDesigner(api, { kind: 'REQUEST', id: current.request.id })")
    expect(read('../../draft/OfficeDraftPage.tsx')).toContain('designerGive: record && manages ? { busy: giveBusy.busy, problem: giveBusy.problem, onGive: giveDesigner } : null,')
  })
})

describe('every new word in English and Italian', () => {
  it('the tag, the state line, the give\'s held and refusal words; the bulk window says Draft, Sent and Confirmed', () => {
    for (const locale of LOCALES) {
      for (const key of ['tag.DESIGN_HELP', 'design.state.HELP', 'people.giving', 'people.giveFailed']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
    }
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['tag.DESIGN_HELP']).toBe('The designer helps')
    const sheet = JSON.stringify(JSON.parse(readFileSync(new URL('../../../../../../messages/en/orders-sheet.json', import.meta.url), 'utf8')))
    expect(sheet).not.toContain('not confirmed yet, or with the designer already')
    expect(sheet).toContain('pick Draft, Sent or Confirmed orders that are not with the designer yet')
  })
})
