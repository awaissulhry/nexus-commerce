import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { LogPage, LogRow } from '../../../../../lib/change-log/model'
import { confirmedByOf } from './view/AgreementSection'

/**
 * owr-b-77 (F17 W13; P rec.js:578-585 agreementOf — "Our confirmation: Sam Sales · 18/11 03:20", no other block): who confirmed and
 * when come from the order log's confirm row (CONFIRMED, whichever act wrote it), read newest first over at most 4 pages; not found:
 * "Confirmed". The confirmation's own card (the legal paper) is drawn only when a version exists or the reader may make one.
 */

const section = readFileSync(new URL('./view/AgreementSection.tsx', import.meta.url), 'utf8')
const design = section.slice(section.indexOf('function DesignAgreement('))

const row = (id: string, action: string, name: string | null, at = '2026-11-18T02:20:00.000Z'): LogRow =>
  ({ id, at, who: { face: 'PERSON', name, departmentNo: null }, action, icon: '', subject: { kind: 'ORDER', label: null }, from: null, to: null, reason: null }) as LogRow

/** Runs the lookup over these pages and gives what it found and which pages it asked. */
async function found(pages: readonly LogPage[]): Promise<{ value: Awaited<ReturnType<typeof confirmedByOf>>; asked: (string | null)[] }> {
  const asked: (string | null)[] = []
  const read = async (cursor: string | null) => {
    asked.push(cursor)
    return pages[cursor === null ? 0 : Number(cursor)]!
  }
  return { value: await confirmedByOf(read, new AbortController().signal), asked }
}

describe('W13: Our confirmation says who confirmed and when (the log), else "Confirmed"', () => {
  it('the confirm row by its log key, whichever act wrote it (orders.make, CONFIRMED, an approval yes)', async () => {
    for (const action of ['orders.make', 'CONFIRMED', 'orders.approvalYes', 'portalOrdering.confirm']) {
      const answer = await found([{ rows: [row('r2', 'PROMISE_MOVED', 'Paula Planner'), row('r1', action, 'Sam Sales')], nextCursor: null }])
      expect(answer.value, action).toEqual({ name: 'Sam Sales', at: '2026-11-18T02:20:00.000Z' })
    }
  })

  it('reads on to the next page, at most 4; nothing found or a nameless row: null', async () => {
    const page = (next: string | null, rows: LogRow[] = [row(`x${next}`, 'PROMISE_MOVED', 'Paula Planner')]): LogPage => ({ rows, nextCursor: next })
    const third = await found([page('1'), page('2'), { rows: [row('c', 'orders.make', 'Otto Owner')], nextCursor: null }])
    expect(third.value).toEqual({ name: 'Otto Owner', at: '2026-11-18T02:20:00.000Z' })
    expect(third.asked).toEqual([null, '1', '2'])
    const far = await found([page('1'), page('2'), page('3'), page('4'), { rows: [row('c', 'orders.make', 'Otto Owner')], nextCursor: null }])
    expect(far.value).toBeNull()
    expect(far.asked).toEqual([null, '1', '2', '3'])
    expect((await found([{ rows: [row('c', 'orders.make', null)], nextCursor: null }])).value).toBeNull()
  })

  it('the row says "Name · dd/mm hh:mm", else the confirmed word; the paper only with a version or for who may make one', () => {
    expect(design).toContain('const confirmedBy = useConfirmedBy(flow.log, confirmed)')
    expect(section).toContain('if (!read || !confirmed) return') // an order not confirmed reads nothing
    expect(design).toContain("const ours = !confirmed ? f('owr.agree.notYet') : confirmedBy ? `${confirmedBy.name} · ${formatDayTime(confirmedBy.at, { locale })}` : f('owr.agree.confirmed')")
    expect(design).toContain('const paper = confirmation !== null && (confirmation.versions.length > 0 || model.can.price)')
    expect(design).toContain('{paper ? <ConfirmationCard order={order} model={model.depth} actions={actions?.depth} prefix={model.prefix} /> : null}')
    expect(design).not.toContain("owr.agree.sentVersion")
  })
})
