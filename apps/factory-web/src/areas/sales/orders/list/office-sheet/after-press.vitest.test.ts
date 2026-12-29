import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../../lib/api/errors'
import type { SheetRowRead } from './api'
import { OWN_MS, openAgain, ownWrites, withRowsOf, type Restricted } from './after-press'
import { onlyOf } from './new-order'

const row = (id: string, version: number, subject = '') => ({ kind: 'ORDER', id, version, subject }) as unknown as SheetRowRead
const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the orders list after a press', () => {
  it('the own change is no news for a moment; of another order, or later, it is', () => {
    let clock = 1_000
    const mine = ownWrites(() => clock)
    expect(mine.has({ fields: { orderId: 'a' } })).toBe(false)
    mine.add('a')
    expect(mine.has({ fields: { orderId: 'a', number: 'SO-1' } })).toBe(true)
    expect(mine.has({ fields: { orderId: 'b' } })).toBe(false)
    expect(mine.has({})).toBe(false)
    clock += OWN_MS
    expect(mine.has({ fields: { orderId: 'a' } })).toBe(false)
    expect(mine.ids().size).toBe(0)
  })

  it('only the own rows are read again, each where it stands; an older answer never takes a newer row away', () => {
    const rows = [row('a', 2), row('b', 1), row('c', 5)]
    const now = withRowsOf(rows, [row('c', 4, 'old'), row('b', 9, 'of somebody else'), row('a', 3, 'mine')], new Set(['a', 'c', 'gone']))
    expect(now.map((one) => [one.id, one.version])).toEqual([['a', 3], ['b', 1], ['c', 5]])
  })

  it('Undo of a restriction opens each order again; a no leaves that one, a lost answer lets the person try again', async () => {
    const done = ['a', 'b', 'c'].map((id): Restricted => ({ row: { kind: 'ORDER', id }, version: 2 }))
    const asked: string[] = []
    const no = Object.assign(Object.create(ApiError.prototype) as ApiError, { kind: 'conflict' })
    expect(
      await openAgain(done, async (one, n) => {
        asked.push(`${one.row.id}${n}`)
        if (one.row.id === 'b') throw no
      }),
    ).toEqual({ opened: 2, lost: false })
    expect(asked).toEqual(['a0', 'b1', 'c2'])
    expect(await openAgain(done, () => Promise.reject(new TypeError('no answer')))).toEqual({ opened: 0, lost: true })
  })

  it('Enter takes the one customer of the words that stand there, and guesses nobody', () => {
    expect(onlyOf(['One Racing'], 'one', 'one')).toBe('One Racing')
    expect(onlyOf(['One Racing'], 'on', 'one')).toBeNull()
    expect(onlyOf(['One Racing', 'One Moto'], 'one', 'one')).toBeNull()
    expect(onlyOf(['One Racing'], '', '')).toBeNull()
    expect(onlyOf(null, 'one', 'one')).toBeNull()
  })

  it('what an act did stands at the foot of the page, never as a line that moves the list', () => {
    expect(text('./OfficeSheetPage.tsx')).not.toContain('notice')
    expect(text('./use-office-sheet.ts')).not.toContain('setNotice')
  })

  it('a window that opens the next one by itself takes no answer from the press before: the run of Confirm, and one ask after the other', () => {
    const confirm = text('../../draft/ConfirmOrderWindow.tsx')
    expect(confirm).toContain('useReadFirst(record?.request.id ?? null)')
    expect(confirm).toContain("waits ? f('cr.reading') : null")
    const asks = text('./windows/AsksWindow.tsx')
    expect(asks).toContain('entries.map((entry) => entry.ask.requestId).join()')
    expect(asks.match(/disabled=\{busy !== null \|\| waits/g)).toHaveLength(3)
  })

  it('on the order\'s page an act that is done is said at the foot too; what is still to be read or opened stays at the top and comes into sight', () => {
    const page = text('../../record/view/OrderRecordView.tsx')
    expect(page).toContain("model.notice?.tone === 'success' && !model.notice.door && !model.notice.told && !model.notice.linkOnce ? noticeSay(model.notice.words) : null")
    expect(page).toContain('useSaidAtFoot(done, actions?.onDismissNotice)')
    expect(page).toContain("scrollIntoView({ block: 'nearest' })")
    expect(text('../../depth/view/DepthBand.tsx')).toContain('useSaidAtFoot(model.notice?.tone ===')
  })

  it('the tiles stand in one row or in even rows, never one alone', () => {
    const css = text('../../../../../lib/orders-sheet/view/office-cards.css')
    expect(css).toContain('minmax(max(11rem, min(var(--fw-tiles-part), (var(--fw-tiles-one-row) - 100%) * 999)), 1fr)')
  })
})
