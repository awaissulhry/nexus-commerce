import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DepositRequest } from '../../api'
import { waitingCardOf, waitingOf } from './model'

/**
 * owr-s2-waits (S2's last walk, look/S2.md L-4 + L-5; the lead's yes 2026-12-05):
 *   L-5  the design's wait (P rec.js:508 row 9, "The design waits for the customer’s approval") and the changed order's (row 10) take P's
 *        place — FIRST of Waiting on {customer} — and say the server's words (production-read: P's, F3b), never the approval's own question.
 *   L-4  Overview's "Asks & changes" card draws Changes › Waiting's own rows (P rec.js:98 `waitingGroups(door, o).html` on both tabs).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const DESIGN_WORDS = { en: 'The design waits for the customer’s approval', it: 'La grafica attende l’approvazione del cliente' }
const ACCEPT_WORDS = { en: 'The changed order waits for the customer to accept it', it: 'L’ordine modificato attende che il cliente lo accetti' }
const approval = (id: string, since: string, words: { en: string; it: string }) => ({ kind: 'APPROVAL', on: 'BRAND' as const, words, since, ref: { type: 'ApprovalRequest', id }, sub: null, task: null })
const production = (blockers: ReturnType<typeof approval>[]) => ({ headline: { waiting: { blockers } } }) as never
const DEPOSIT = { id: 'd-1', quoteVersionId: null, orderId: 'o-1', kind: 'ACCONTO', depositPct: '30', currency: 'EUR', dueDate: '2026-11-04', fiscalDocument: 'TD02', fiscalRule: 'r', status: 'OPEN', paidAt: null, createdAt: '2026-10-28T15:00:00Z', link: null, stepKind: 'DEPOSIT', version: 1 } as DepositRequest
// SEED-SO-0107 on the look copy: a size grid whose sizes come later (row 12), the deposit open (row 14), the design asked (row 9).
const FACTS = { status: 'CONFIRMED' as const, printedAt: '2026-11-30T09:00:00Z', lines: [{ id: 'l-3', kind: 'SIZE_GRID', sizes: [{ size: null }] }] }
const BLOCKERS = [approval('a-design', '2026-12-02T06:38:06Z', DESIGN_WORDS)]
const inputs = (asked: { id: string; kind: string }[] | null) => ({ requests: [], approvals: [], recordPayment: false, deposits: [DEPOSIT], locale: 'en', facts: FACTS, asked })

describe('L-5: the design’s and the changed order’s waits take P’s place (rows 9, 10) with the server’s words', () => {
  it('an ARTWORK / PROOF ask: row 9, first of Waiting on the customer — before the lines (12) and the deposit (14)', () => {
    for (const kind of ['ARTWORK', 'PROOF']) {
      const card = waitingCardOf(waitingOf(production(BLOCKERS), inputs([{ id: 'a-design', kind }])), null)
      expect(card.onCustomer.map((row) => row.kind), kind).toEqual(['APPROVAL', 'LINES_WAIT', 'DEPOSIT'])
      expect(card.onCustomer[0]!.p).toBe(9)
    }
  })
  // owr-buildc-ns3 (no-stops S3): the door stays theirs and now names its request — "Decide for <customer>…" for who may override.
  it('the row keeps the API’s words (P’s since F3b) and its door (theirs, with its request for Decide for <customer>…)', () => {
    const placed = waitingOf(production(BLOCKERS), inputs([{ id: 'a-design', kind: 'ARTWORK' }])).find((row) => row.kind === 'APPROVAL')!
    const asBefore = waitingOf(production(BLOCKERS), inputs(null)).find((row) => row.kind === 'APPROVAL')!
    expect(placed.words).toEqual(asBefore.words)
    expect(placed.door).toEqual({ kind: 'their', requestId: 'a-design' })
    expect(asBefore.door).toEqual({ kind: 'their' })
  })
  it('a REVISED_ORDER ask: row 10, after the design and before the lines', () => {
    const rows = waitingOf(production([...BLOCKERS, approval('a-accept', '2026-12-01T09:00:00Z', ACCEPT_WORDS)]), inputs([{ id: 'a-design', kind: 'ARTWORK' }, { id: 'a-accept', kind: 'REVISED_ORDER' }]))
    const card = waitingCardOf(rows, null)
    expect(card.onCustomer.map((row) => (row.kind === 'APPROVAL' ? row.ref?.id : row.kind))).toEqual(['a-design', 'a-accept', 'LINES_WAIT', 'DEPOSIT'])
    expect(card.onCustomer[1]!.p).toBe(10)
  })
  it('another kind, or the approvals not read: the row stays after P’s rows, as before', () => {
    expect(waitingCardOf(waitingOf(production(BLOCKERS), inputs([{ id: 'a-design', kind: 'COUNTER_OFFER' }])), null).onCustomer.map((row) => row.kind)).toEqual(['LINES_WAIT', 'DEPOSIT', 'APPROVAL'])
    expect(waitingCardOf(waitingOf(production(BLOCKERS), inputs(null)), null).onCustomer.map((row) => row.kind)).toEqual(['LINES_WAIT', 'DEPOSIT', 'APPROVAL'])
  })
  it('the page passes what it read of our approvals; the row says the server’s words, no state pill, on the real page', () => {
    expect(read('./model.ts')).toContain('asked: page.askedOfCustomer?.value ?? null')
    const section = read('../changes/view/WaitingSection.tsx')
    expect(section).toContain('const pWords = !!model.flow && (row.p === 9 || row.p === 10)')
    expect(section).toContain(': (pWords || !approval?.question ? null : questionIn(approval.question, locale)) ??')
    expect(section).toContain('{approval && !pWords && <Pill tone="warning">')
  })
})

describe('L-4: Overview’s card draws Changes › Waiting’s own rows on the real page', () => {
  it('the card hands its list to the ONE groups part (no age column); Read-only: the words, no door', () => {
    const card = read('../view/overview/RequestsCard.tsx')
    expect(card).toContain('<WaitingGroupsPart order={order} model={model} actions={actions} card={card} asOf={asOf} scope="overview" readOnly={readOnly} />')
    expect(card).toContain(') : model.flow ? (')
    const section = read('../changes/view/WaitingSection.tsx')
    expect(section).toContain('<WaitingGroups order={order} model={model} actions={actions} card={waiting.card} asOf={asOf} scope="changes" />')
    expect(section).toContain('{readOnly ? null : item.face === \'request\' ? (')
    expect(section).toContain('{readOnly ? null : row.kind === \'REPROMISE\' ? (')
  })
  it('on Overview no address of Changes’ own: #still-to-do and the rows’ anchors stay on Changes', () => {
    const section = read('../changes/view/WaitingSection.tsx')
    expect(section).toContain("id={anchors ? 'still-to-do' : undefined}")
    expect(section).toContain('id={anchors ? (item.anchor ?? undefined) : undefined}')
    expect(section).toContain("const ids = scope === 'changes' ? 'fw-oc-g' : 'fw-so-g'")
  })
})
