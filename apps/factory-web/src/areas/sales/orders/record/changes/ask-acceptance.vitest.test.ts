import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { amendmentsSchema, askOrderAcceptance } from '../../api'
import { SERVER_HELD, askAcceptanceDoorOf, type AskAcceptanceView } from './ask-acceptance'

/**
 * owr-s2-9w G2 (walks 44, 50; prototype rec.js:566-569 orderAskAccept, :592 Changes › Customer's agreement "Ask <customer> to accept")
 * — after a change saved WITHOUT the tick, the office asks the customer to accept it after all. Against the server's WRITTEN contract
 * (walk-gaps-contract.ts askAcceptanceContract + askAcceptanceState on GET …/amendments, #2313). Written, not run (the Owner's rule).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const flow = (locale: 'en' | 'it', key: string) => CATALOGUE[locale]['order-record-flow']?.[key]
const MAY: AskAcceptanceView = { may: true, held: null }

describe('G2: the button only when it applies (the server\'s `may`), held words when held', () => {
  it('may → the button, pressable', () => {
    expect(askAcceptanceDoorOf({ state: MAY, agreement: 'agreed', manage: true })).toEqual({ kind: 'ask' })
    expect(askAcceptanceDoorOf({ state: MAY, agreement: 'sendNew', manage: true })).toEqual({ kind: 'ask' })
  })
  it('the customer has no buyer to e-mail → the button HELD with this page\'s words (en + it)', () => {
    expect(askAcceptanceDoorOf({ state: { may: false, held: SERVER_HELD.noBuyer }, agreement: 'agreed', manage: true })).toEqual({ kind: 'held', words: { key: 'owr.accept.noBuyer' } })
    expect(flow('en', 'owr.accept.noBuyer')).toBe('The customer has no buyer with an e-mail: add one on the customer (the Orders role).')
    expect(flow('it', 'owr.accept.noBuyer')).toContain('Ordini')
  })
  it('nothing to accept (closed, nothing saved, accepted, asked already) → no button, as the design draws none', () => {
    for (const held of [SERVER_HELD.closed, SERVER_HELD.nothingSaved, SERVER_HELD.accepted, SERVER_HELD.waiting]) expect(askAcceptanceDoorOf({ state: { may: false, held }, agreement: 'agreed', manage: true }), held).toBeNull()
  })
  it('a refusal this page does not know yet: the server\'s own words on the held button (never a button that refuses on press)', () => {
    expect(askAcceptanceDoorOf({ state: { may: false, held: 'Some new reason.' }, agreement: 'agreed', manage: true })).toEqual({ kind: 'held', words: 'Some new reason.' })
  })
  it('WALL: no right (no orders.manage) → no button, whatever the read says', () => {
    expect(askAcceptanceDoorOf({ state: MAY, agreement: 'agreed', manage: false })).toBeNull()
    expect(askAcceptanceDoorOf({ state: { may: false, held: null }, agreement: 'agreed', manage: true })).toBeNull()
    expect(askAcceptanceDoorOf({ state: null, agreement: 'agreed', manage: true })).toBeNull()
  })
  it('ONE path for one job: a ticked change never asked keeps the revision line\'s "Ask <customer>…"; waiting / said no / cancelled: none', () => {
    for (const agreement of ['notAsked', 'waiting', 'saidNo', 'cancelled', 'afterApproval'] as const) expect(askAcceptanceDoorOf({ state: MAY, agreement, manage: true }), agreement).toBeNull()
  })
  it('the mirror of the server\'s held sentences stays in step with acceptance-state.ts (ACCEPTANCE_HELD)', () => {
    const server = source('../../../../../../../factory-api/src/modules/sales/orders/acceptance-state.ts')
    for (const sentence of Object.values(SERVER_HELD)) expect(server, sentence).toContain(sentence)
  })
})

describe('G2: the read and the command', () => {
  it('GET …/amendments carries `askAcceptance` (optional: an older answer has none; a bad one reads as none)', () => {
    const base = { orderId: 'o-1', number: 'SEED-SO-0001', reapprovalNeededAt: null, amendments: [] }
    expect(amendmentsSchema.parse({ ...base, askAcceptance: { may: true, held: null } }).askAcceptance).toEqual({ may: true, held: null })
    expect(amendmentsSchema.parse(base).askAcceptance).toBeUndefined()
    expect(amendmentsSchema.parse({ ...base, askAcceptance: { may: 'yes' } }).askAcceptance).toBeUndefined()
  })
  it('POST …/ask-acceptance sends the version only (no words of the office: the server writes the question), with an idempotency key', async () => {
    const calls: { path: string; body: unknown; key: string | undefined }[] = []
    const api = {
      post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => {
        calls.push({ path, body: options.body, key: options.idempotencyKey })
        return { orderId: 'o-1', version: 8, amendment: { id: 'a-3', revision: 3 }, approvalRequestId: 'r-1', sentTo: 'buyer@example.com' }
      },
    } as unknown as ApiClient
    const answer = await askOrderAcceptance(api, 'o-1', 7)
    expect(calls).toEqual([{ path: '/sales/orders/o-1/ask-acceptance', body: { version: 7 }, key: expect.any(String) }])
    expect(answer.amendment.revision).toBe(3)
  })
})

describe('G2: Changes › Customer\'s agreement draws it; the page loads it', () => {
  it('the head\'s ONE button "Ask <customer> to accept" (send icon, no "…": it acts at once), en + it', () => {
    const section = source('./view/AgreementSection.tsx')
    expect(section).toContain('buttons={buttons}')
    expect(section).toContain("<Send size={14} aria-hidden /> {f('owr.accept.ask', { customer })}")
    expect(section).toContain('onClick={() => actions?.onAskAcceptance?.()}')
    expect(section).toContain('askAcceptanceDoorOf({ state: model.askAcceptance, agreement: state.kind, manage: model.can.manage })')
    expect(flow('en', 'owr.accept.ask')).toBe('Ask {customer} to accept')
    expect(flow('it', 'owr.accept.ask')).toBe('Chiedi a {customer} di accettare')
    expect(section).not.toContain('use-ask-acceptance')
  })
  it('read while Changes shows for who may change the order; asked through the page\'s ONE write (no notice: the tag says it), then the changes read again', () => {
    const page = source('../OrderRecord.tsx')
    expect(page).toContain("useAskAcceptance({ base: actsBase, order: ready, enabled: tab === 'changes' && can.manage, againChanges: () => depth.actions.onRetry?.('changes') })")
    expect(page).toContain('askAcceptance: askAcceptance.state')
    expect(page).toContain('onAskAcceptance: askAcceptance.onAsk')
    const hook = source('./use-ask-acceptance.ts')
    expect(hook).toContain('await askOrderAcceptance(base.api, base.orderId, base.version())')
    expect(hook).toMatch(/return null\s*\n\s*\}, null\)/)
    expect(hook).toContain("if (!orderId || !enabled || saved === 0)")
  })
})
