import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { designApprovedOf } from './band/model'
import { acceptedChangeOf } from './changes/agreement'
import { DECIDE_FOR_ASKS, waitingOf } from './overview/model'

/**
 * owr-buildc-ns3 (no-stops S3, design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/plan-BUILD-C.md; lead 43's yes, the Owner 12-05
 * "the workflow must not stop"): the customer said yes by mail. The server records it ("Decide for <customer>", A48), but no office page
 * offered it on the order's design ask, a design proof or the changed order. Now:
 *   - rows 9 / 10 of the order's waiting list (Overview's Asks & changes, Changes › Waiting) carry their request, and who may override for
 *     customers gets the ONE shared "Decide for <customer>…" beside "Their turn";
 *   - what the office recorded reads as ours, never as the customer's: the agreement card ("Recorded for them by …") and the Changes
 *     history ("recorded for them by …", our reason), from the reads' `via: 'OFFICE'`.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(read(`../../../../../messages/${locale}/${file}.json`)) as Record<string, unknown>
const at = (tree: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree)

const approval = (id: string) => ({ kind: 'APPROVAL', on: 'BRAND' as const, words: { en: 'x', it: 'x' }, since: '2026-12-02T06:38:06Z', ref: { type: 'ApprovalRequest', id }, sub: null, task: null })
const production = (ids: string[]) => ({ headline: { waiting: { blockers: ids.map(approval) } } }) as never
const inputs = (asked: { id: string; kind: string }[] | null) => ({ requests: [], approvals: [], recordPayment: false, deposits: [], locale: 'en', asked })
const doorOf = (kind: string | null) => waitingOf(production(['a-1']), inputs(kind === null ? null : [{ id: 'a-1', kind }])).find((row) => row.kind === 'APPROVAL')!.door

describe('owr-buildc-ns3: rows 9 / 10 carry their request for "Decide for <customer>…"', () => {
  it('the design ask, a design proof and the changed order name their request; the door stays theirs', () => {
    expect(DECIDE_FOR_ASKS).toEqual(['ARTWORK', 'PROOF', 'REVISED_ORDER'])
    for (const kind of DECIDE_FOR_ASKS) expect(doorOf(kind), kind).toEqual({ kind: 'their', requestId: 'a-1' })
  })

  it('any other ask (a concession, a signature, a counter-offer), or our asks not read: theirs, with nothing to decide here', () => {
    for (const kind of ['CONCESSION', 'SIGNATURE', 'COUNTER_OFFER', 'SAMPLE']) expect(doorOf(kind), kind).toEqual({ kind: 'their' })
    expect(doorOf(null)).toEqual({ kind: 'their' })
  })

  it('the door draws the ONE shared part, only for who may override for customers, never read-only; "Their turn" stays', () => {
    const section = read('./view/RequestsSection.tsx')
    expect(section).toContain("import { CustomerOverrideSlot } from '../../../../_shared/customer-override/slot'")
    expect(section).toContain("const decide = door.requestId && model.can.decideForCustomer && !readOnly ? <CustomerOverrideSlot source={{ requestId: door.requestId }} customer={order.party ? customerNameOf(order.party) : ''} layout=\"row\" /> : null")
    expect(section).toContain("if (here === 'changes') return decide")
    expect(section).toContain("const theirs = <span className=\"fw-so-hint\">{t('waiting.theirTurn')}</span>")
    // the page's provider reads, holds, asks the code and writes (no copy of it here)
    expect(read('./OrderRecord.tsx')).toContain('<CustomerOverrideProvider')
    expect(read('../model.ts')).toContain("decideForCustomer: held.has('production.brand.override')")
  })
})

describe('owr-buildc-ns3: a yes the office recorded reads as ours, never as the customer’s', () => {
  const asked = (via: string) => [{ kind: 'ARTWORK', status: 'APPROVED', createdAt: '2026-12-01T09:00:00Z', answer: { at: '2026-12-03T10:00:00Z', typedName: 'Made-up Person', via } }]
  it('the design: `ours` when the office recorded it (via OFFICE), not for the customer’s own link or portal', () => {
    expect(designApprovedOf(asked('OFFICE'))).toEqual({ name: 'Made-up Person', at: '2026-12-03T10:00:00Z', ours: true })
    expect(designApprovedOf(asked('LINK'))).toEqual({ name: 'Made-up Person', at: '2026-12-03T10:00:00Z', ours: false })
    expect(designApprovedOf(asked('PORTAL'))?.ours).toBe(false)
  })

  it('the changed order: `ours` when the office recorded it', () => {
    const changes = (via: string | null) => ({ changes: [{ revision: 2, customer: { decision: 'ACCEPTED', answeredAt: '2026-12-03T10:00:00Z', by: 'Made-up Person', via } }] }) as never
    expect(acceptedChangeOf(changes('OFFICE'))).toEqual({ name: 'Made-up Person', at: '2026-12-03T10:00:00Z', ours: true })
    expect(acceptedChangeOf(changes('LINK'))?.ours).toBe(false)
  })

  it('the agreement card, the Changes history and the change window say "recorded for them by …"; the history adds our reason', () => {
    const agreement = read('./changes/view/AgreementSection.tsx')
    expect(agreement).toContain("ownWord.ours ? f('owr.agree.recordedBy', { name: ownWord.name, date: formatDayTime(ownWord.at, { locale }) })")
    expect(read('./view/DesignAnswerDoor.tsx')).toContain("answer.ours\n      ? f('owr.agree.recordedBy', { name: answer.name")
    expect(agreement).toContain("accepted.ours ? f('owr.agree.recordedBy', { name: accepted.name, date: formatDayTime(accepted.at, { locale }) })")
    const history = read('./changes/view/HistorySection.tsx')
    expect(history).toContain("ours ? t('changesTab.history.via.OFFICE', { name: change.customer.by ?? '' }) : (change.customer.by ?? null)")
    expect(history).toContain("if (ours && change.customer.ourReason) lines.push({ key: 'ourWhy', text: t('changesTab.history.why', { reason: change.customer.ourReason }) })")
    expect(read('./view/DailyDialogs.tsx')).toContain("change.customer.via === 'OFFICE' ? t('changesTab.history.via.OFFICE', { name: change.customer.by ?? '' })")
    expect(read('../depth/api.ts')).toContain("via: z.enum(['LINK', 'PORTAL', 'OFFICE']).nullable().optional()")
  })

  it('the words, en + it', () => {
    expect([at(words('en', 'orders'), 'changesTab.history.via.OFFICE'), at(words('it', 'orders'), 'changesTab.history.via.OFFICE')]).toEqual(['recorded for them by {name}', 'registrato per loro da {name}'])
    expect([at(words('en', 'order-record-flow'), 'owr.agree.recordedBy'), at(words('it', 'order-record-flow'), 'owr.agree.recordedBy')]).toEqual(['Recorded for them by {name} · {date}', 'Registrato per loro da {name} · {date}'])
  })
})

// owr-buildc-ns3b (the wave 1 look, look/BUILD-C.md § "wave 1 look"; lead 43's yes): right after "Decide for <customer>" the design row's
// words stayed until the page read again. Now the provider's onDone reads the production read (the waiting list, its changes) and the
// design's state again, so the row goes at once.
describe('owr-buildc-ns3b: after "Decide for <customer>" the page reads the waiting list and the design again', () => {
  it('the order page’s onDone: the request door, the requests, the production headline and changes, the design', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain("        door.refresh()\n        readRequests()\n        production.again(['headline', 'changes'])\n        flow.rereadDesign()\n")
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('if (orderId && seesApprovals) void readDesign(orderId)')
    expect(flow).toContain("if (!order) return { model: null, actions: {}, designOverride, designLook, rereadDesign, rereadLegs, again, rereadNotices }") // owr-gh-s2-order-reads (F1): + rereadLegs; gh-s1-reread: + again; gh-s1-rest (S1-A14): + rereadNotices
    expect(flow).toContain('rereadDesign, // owr-buildc-ns3b')
  })
})
