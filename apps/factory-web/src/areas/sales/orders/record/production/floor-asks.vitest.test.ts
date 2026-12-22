import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { FloorAskRows } from '../view/production/FloorAsks'
import { ANSWER_MAX, FLOOR_ASK_TONE, answerProblemOf, floorAskDoorOf, floorAskSchema, floorAsksSchema, withAsk, withoutAsk, type FloorAsk, type FloorAsksModel } from './floor-asks'
import { askFloorCustomer, giveFloorAnswer, listFloorAsks } from './use-floor-asks'

/**
 * owr-s2-9w G1 (walk 88; prototype fplus.js:176-180 askCustBtns + fansModal, rec.js:463) — a worker's question passed to the customer
 * on the office order page's Production › Problems & holds. Against the server's WRITTEN contract
 * (apps/factory-api/src/modules/sales/orders/walk-gaps-contract.ts, #2313). Written, not run (the Owner's rule).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: {} }, node))
const flow = (locale: 'en' | 'it', key: string) => CATALOGUE[locale]['order-record-flow']?.[key]

const ASK: FloorAsk = {
  callId: '00000000-0000-4000-8000-000000000001',
  typeCode: 'ASK_LOGO',
  to: 'DESIGNER',
  since: '2026-11-30T09:20:00.000Z',
  state: 'ASKED',
  basketCode: 'B-0405',
  about: 'SEED-SUIT-01 Seed race suit · Red/Black · 52',
  customerAskedAt: null,
  may: { askCustomer: true, giveAnswer: false },
}
const WITH_CUSTOMER: FloorAsk = { ...ASK, callId: '00000000-0000-4000-8000-000000000002', state: 'WITH_CUSTOMER', customerAskedAt: '2026-11-30T09:40:00.000Z', may: { askCustomer: false, giveAnswer: true } }
const modelOf = (asks: readonly FloorAsk[]): FloorAsksModel => ({ asks: { value: asks, problem: null }, busy: null, answering: null })

describe('G1: the row\'s ONE door is the server\'s `may`', () => {
  it('an open ask: Ask the customer · with the customer: Give the answer to the floor… · no right: no door', () => {
    expect(floorAskDoorOf(ASK)).toBe('ask')
    expect(floorAskDoorOf({ ...ASK, state: 'TAKEN' })).toBe('ask')
    expect(floorAskDoorOf(WITH_CUSTOMER)).toBe('answer')
    expect(floorAskDoorOf({ ...ASK, may: { askCustomer: false, giveAnswer: false } })).toBeNull()
    // a stale may never offers the wrong door: with the customer, "Ask the customer" is gone even if the flag said so
    expect(floorAskDoorOf({ ...WITH_CUSTOMER, may: { askCustomer: true, giveAnswer: false } })).toBeNull()
  })
  it('the chips are the design\'s tones: Asked yellow, Works on it blue, With the customer violet', () => {
    expect(FLOOR_ASK_TONE).toEqual({ ASKED: 'yellow', TAKEN: 'blue', WITH_CUSTOMER: 'violet' })
  })
})

describe('G1: the answer to the floor', () => {
  it('empty or only spaces waits; at most the call\'s own resolution note', () => {
    expect(answerProblemOf('')).toBe('empty')
    expect(answerProblemOf('   ')).toBe('empty')
    expect(answerProblemOf('Use the logo of the 2026 file.')).toBeNull()
    expect(ANSWER_MAX).toBe(500)
    expect(answerProblemOf('x'.repeat(ANSWER_MAX))).toBeNull()
    expect(answerProblemOf('x'.repeat(ANSWER_MAX + 1))).toBe('long')
  })
  it('Ask the customer swaps the row for the server\'s answer; the answer takes the ask out (the call is done)', () => {
    const turned = { ...ASK, state: 'WITH_CUSTOMER' as const, customerAskedAt: '2026-11-30T09:41:00.000Z', may: { askCustomer: false, giveAnswer: true } }
    expect(withAsk([ASK, WITH_CUSTOMER], turned)).toEqual([turned, WITH_CUSTOMER])
    expect(withoutAsk([ASK, WITH_CUSTOMER], WITH_CUSTOMER.callId)).toEqual([ASK])
  })
})

describe('G1: the contract mirror and its walls', () => {
  it('reads the contract\'s answer; a later field missing reads calm (no door), never a crash', () => {
    expect(floorAsksSchema.parse({ asks: [ASK] }).asks[0]).toEqual(ASK)
    const { may: _may, about: _about, customerAskedAt: _at, ...older } = ASK
    expect(floorAskSchema.parse(older)).toMatchObject({ may: { askCustomer: false, giveAnswer: false }, about: null, customerAskedAt: null })
  })
  it('WALL: the row reads no person — no worker, no asker, no name (only the basket code, the office\'s own)', () => {
    const keys = Object.keys(floorAskSchema.shape)
    // owr-s2-16 (pin moved): + the piece's picture (owr-s2-9c) — a file and its preview address, never a person.
    // owr-s3-asks (pin moved): + what the customer replied in the chat (the words, when and which message; never who).
    // `noDesigner`: whom of the office's designers one may put on the order; never who asked.
    expect([...keys].sort()).toEqual(['about', 'basketCode', 'callId', 'customerAskedAt', 'customerReply', 'may', 'noDesigner', 'picture', 'since', 'state', 'to', 'typeCode'])
    expect(Object.keys(floorAskSchema.parse({ ...WITH_CUSTOMER, customerReply: { messageId: 'm', text: 'Yes', at: '2026-12-17T10:00:00Z', authorId: 'u' } }).customerReply!)).toEqual(['messageId', 'text', 'at'])
    for (const key of keys) expect(key).not.toMatch(/worker|askedBy|by$|name|person|price|amount/i)
  })
  it('WALL: "Ask the customer" sends no words of the office (the server writes the ONE factory message); the answer sends only the answer', async () => {
    const calls: { path: string; body: unknown; key: string | undefined }[] = []
    const api = {
      get: async (path: string) => (calls.push({ path, body: null, key: undefined }), { asks: [] }),
      post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => {
        calls.push({ path, body: options.body, key: options.idempotencyKey })
        return path.endsWith('/ask-customer') ? { ask: WITH_CUSTOMER, messageId: 'm-1' } : { callId: WITH_CUSTOMER.callId, done: true }
      },
    } as unknown as ApiClient
    await listFloorAsks(api, 'o 1')
    await askFloorCustomer(api, 'o 1', ASK.callId)
    await giveFloorAnswer(api, 'o 1', WITH_CUSTOMER.callId, 'Use the logo of the 2026 file.')
    expect(calls[0]!.path).toBe('/sales/orders/o%201/floor-asks')
    expect(calls[1]).toMatchObject({ path: `/sales/orders/o%201/floor-asks/${ASK.callId}/ask-customer`, body: {} })
    expect(calls[2]).toMatchObject({ path: `/sales/orders/o%201/floor-asks/${WITH_CUSTOMER.callId}/customer-answer`, body: { answer: 'Use the logo of the 2026 file.' } })
    expect(calls[1]!.key).toBeTruthy()
    expect(calls[2]!.key).toBeTruthy()
  })
})

describe('G1: the rows as the design draws them (rec.js:463)', () => {
  it('"B-0405 asks the designer: Logo missing" · Asked · Ask the customer; with the customer: Give the answer to the floor…', () => {
    const drawn = html(createElement(FloorAskRows, { model: modelOf([ASK, WITH_CUSTOMER]) }))
    expect(drawn).toContain('B-0405')
    expect(drawn).toContain('asks the designer: Logo missing')
    expect(drawn).toContain('>Asked<')
    expect(drawn).toContain('>With the customer<')
    expect(drawn).toContain('Ask the customer')
    expect(drawn).toContain('Give the answer to the floor…')
    expect(drawn).toContain('fw-dept-tone-yellow')
    expect(drawn).toContain('fw-dept-tone-violet')
  })
  it('no right: the row without a door; an ask on a work order says "The floor asks the team leader: …"', () => {
    const drawn = html(createElement(FloorAskRows, { model: modelOf([{ ...ASK, typeCode: 'ASK_TO_PATCH', to: 'TEAM_LEADER', basketCode: null, may: { askCustomer: false, giveAnswer: false } }]) }))
    expect(drawn).toContain('The floor asks the team leader: Send it to the patch team')
    expect(drawn).not.toContain('Ask the customer')
    expect(drawn).not.toContain('Give the answer to the floor')
  })
  it('Italian: "chiede al designer: Manca il logo" · Chiedi al cliente · Dai la risposta al reparto…', () => {
    const drawn = html(createElement(FloorAskRows, { model: modelOf([ASK, WITH_CUSTOMER]) }), 'it')
    expect(drawn).toContain('chiede al designer: Manca il logo')
    expect(drawn).toContain('Chiedi al cliente')
    expect(drawn).toContain('Dai la risposta al reparto…')
    expect(drawn).toContain('>Dal cliente<')
  })
  it('nothing asked: no list at all (the section\'s own "No question waits for an answer")', () => {
    expect(html(createElement(FloorAskRows, { model: modelOf([]) }))).toBe('')
  })
})

describe('G1: the window "The customer\'s answer" (fansModal) — words and frame', () => {
  it('the design\'s words, en + it', () => {
    expect(flow('en', 'owr.floorAsk.window')).toBe('The customer’s answer')
    expect(flow('en', 'owr.floorAsk.field')).toBe('What did the customer answer?')
    expect(flow('en', 'owr.floorAsk.placeholder')).toBe('For example: Use the logo of the 2026 file.')
    expect(flow('en', 'owr.floorAsk.note')).toBe('The worker sees the answer on the basket, and can hear it. The customer never sees who asked.')
    expect(flow('en', 'owr.floorAsk.send')).toBe('Give the answer to the floor')
    expect(flow('it', 'owr.floorAsk.window')).toBe('La risposta del cliente')
    expect(CATALOGUE.en.orders?.['productionTab.floorAsks.asked']).toBe('The customer is asked in the chat of the order.')
    expect(CATALOGUE.en.orders?.['productionTab.floorAsks.answered']).toBe('The worker sees the answer on the basket.')
  })
  it('BASE\'s frame: the ds-parts Modal, the design\'s default size (md = 560 px), the swap tile in blue, Cancel · the primary act', () => {
    const view = read('../view/production/FloorAsks.tsx')
    expect(view).toContain("import { Modal } from '../../../../../../lib/i18n/ds-parts'")
    expect(view).not.toMatch(/from '@nexus\/ui\/components'.*\bModal\b/)
    expect(view).toMatch(/size="md"\s+icon=\{ArrowLeftRight\}\s+tone="blue"/)
    expect(view.indexOf("t('common.cancel')")).toBeLessThan(view.indexOf("f('owr.floorAsk.send')"))
    expect(view).toContain('maxLength={ANSWER_MAX}')
  })
})

describe('G1: placed in Problems & holds; the page loads, the view draws', () => {
  it('Needs an answer starts with the floor\'s asks (then the issues); the answer line counts them; the window is mounted once', () => {
    const section = read('../view/production/ProblemsSection.tsx')
    expect(section.indexOf('<FloorAskRows ')).toBeGreaterThan(section.indexOf("t('productionTab.problems.answersTitle')"))
    expect(section.indexOf('<FloorAskRows ')).toBeLessThan(section.indexOf('answers.map('))
    expect(section).toContain("f('owr.floorAsk.waits', { count: floorCount })")
    expect(section.match(/<FloorAnswerWindow /g)?.length).toBe(1)
  })
  // owr-s2-f3 (N3): the floor's asks are rows of the waiting list — read on Overview and Changes too (0104 said "Nothing waits").
  it('the container reads them while Production, Overview or Changes shows; no view imports the hook (check-view-boundaries)', () => {
    const page = read('../OrderRecord.tsx')
    expect(page).toContain("useFloorAsks({ api, orderId: order.status === 'ready' ? order.value.id : null, enabled: tab === 'production' || tab === 'overview' || tab === 'changes', setNotice })")
    expect(page).toContain('floorAsks: floorAsks.model')
    expect(page).toContain('floorAsks: floorAsks.actions')
    expect(read('../view/production/FloorAsks.tsx')).not.toContain('use-floor-asks')
    expect(read('../view/production/ProblemsSection.tsx')).not.toContain('use-floor-asks')
  })
})

describe('owr-s2-16: the ask\'s piece picture (owr-s2-9c; prototype fplus.js:177 basketPic)', () => {
  const base = { callId: 'c-1', typeCode: 'ASK_LOGO', to: 'DESIGNER', since: '2026-11-30T08:00:00Z', state: 'ASKED', basketCode: 'B-0405', about: null, customerAskedAt: null, may: { askCustomer: true, giveAnswer: false } }
  it('read: a local preview path goes through /api; none, null or a bad shape reads as no picture', () => {
    const local = floorAskSchema.parse({ ...base, picture: { fileId: 'f-1', contentType: 'image/png', small: { url: '/local-files?token=t', expiresAt: '2026-11-30T08:01:00Z' } } })
    expect(local.picture?.small?.url.startsWith('/api/')).toBe(true)
    expect(floorAskSchema.parse(base).picture).toBeUndefined()
    expect(floorAskSchema.parse({ ...base, picture: null }).picture).toBeNull()
    expect(floorAskSchema.parse({ ...base, picture: { fileId: 3 } }).picture).toBeNull()
  })
  it('the window\'s card draws it (56 px) before the ask\'s words, only when a preview exists', () => {
    const view = readFileSync(new URL('../view/production/FloorAsks.tsx', import.meta.url), 'utf8')
    // PR-14 (OFF-08 fix 1): through the ONE store picture (an address that expired is asked again, never drawn broken).
    expect(view).toContain('{ask.picture?.small ? <StoreImage className="fw-fa-card-pic" src={ask.picture.small.url} alt="" loading="lazy" /> : null}')
    const css = readFileSync(new URL('../view/production/production.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-fa-card-pic { flex: none; width: 56px; height: 56px;')
  })
})
