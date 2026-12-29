import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../../lib/api/errors'
import type { SheetRowRead } from './api'
import { OWN_MS, notRead, openAgain, ownRows, ownWrites, restrictAll, withRowsOf, type Restricted } from './after-press'
import { onlyOf } from './new-order'
import { DEPTH_GOES, goes, GOES } from '../../record/said-at-foot'

const row = (id: string, version: number, subject = '') => ({ kind: 'ORDER', id, version, subject }) as unknown as SheetRowRead
const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the orders list after a press', () => {
  it('the own change is no news for a moment; of another order, or later, it is', () => {
    let clock = 1_000
    const mine = ownWrites(() => clock)
    expect(mine.of({ fields: { orderId: 'a' } })).toEqual([])
    mine.add('a')
    expect(mine.of({ fields: { orderId: 'a', number: 'SO-1' } })).toEqual(['a'])
    expect(mine.of({ fields: { orderId: 'b' } })).toEqual([])
    expect(mine.of({})).toEqual([])
    clock += OWN_MS
    expect(mine.of({ fields: { orderId: 'a' } })).toEqual([])
  })

  it('the next save of an order starts from this person’s own last one, before the page has drawn it; a newer read wins', () => {
    const own = ownRows()
    const cell = { orderKey: 'ORDER:a', lineKey: null, column: 'what', value: 'Typed' } as const
    own.put(row('a', 3, 'Typed'), cell, 'Typed')
    expect(own.over([row('a', 2), row('b', 1)])).toEqual([row('a', 3, 'Typed'), row('b', 1)])
    expect(own.over([row('a', 4, 'Theirs')])).toEqual([row('a', 4, 'Theirs')])
    expect(own.wrote(cell, 'Typed')).toBe(true)
    expect(own.wrote(cell, 'Theirs')).toBe(false)
    expect(own.wrote({ ...cell, column: 'wanted' }, 'Typed')).toBe(false)
  })

  it('a row that was asked for and did not come waits behind "Show": nothing changes unseen', () => {
    const rows = [row('a', 2), row('b', 1), row('c', 5)]
    expect(notRead(rows, [row('a', 3)], new Set(['a', 'b', 'gone']))).toBe(1)
    expect(notRead(rows, [row('a', 3), row('b', 1)], new Set(['a', 'b']))).toBe(0)
    const hook = text('./use-office-sheet.ts')
    expect(hook).toContain('if (missing > 0) setUpdates((count) => count + missing)')
    expect(hook).toContain('.catch(() => setUpdates((count) => count + 1))')
  })

  it('an order that a colleague restricted before is not ours to open again: only what this press changed has the Undo', async () => {
    // A factory of three orders: B restricted 'b' a moment ago, and this page still shows it open; 'c' was changed by somebody and says no.
    const factory = new Map([['a', { version: 4, restricted: false }], ['b', { version: 8, restricted: true }], ['c', { version: 3, restricted: false }]])
    const conflict = Object.assign(Object.create(ApiError.prototype) as ApiError, { kind: 'conflict' })
    const server = async (id: string, version: number, restricted: boolean) => {
      const order = factory.get(id)!
      if (order.restricted === restricted) return { version: order.version, changed: false }
      if (order.version !== version) throw conflict
      factory.set(id, { version: version + 1, restricted })
      return { version: version + 1, changed: true }
    }
    const run = await restrictAll([row('a', 4), row('b', 7), row('c', 2)], (one) => server(one.id, one.version, true))
    expect(run).toMatchObject({ already: 1, refused: 1, error: conflict })
    expect(run.done.map((one) => [one.row.id, one.version])).toEqual([['a', 5]])
    expect(await openAgain(run.done, (one) => server(one.row.id, one.version, false))).toEqual({ opened: 1, lost: false })
    expect([...factory].map(([id, order]) => [id, order.restricted])).toEqual([['a', false], ['b', true], ['c', false]]) // what the colleague restricted stays so
    const hook = text('./use-office-sheet.ts')
    expect(hook).toContain('await restrictAll(plan.go, (row) => set(row, row.version, true))')
    expect(hook.match(/changed: changed === true/g)).toHaveLength(2) // an answer that does not say so is no "yes"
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
    expect(asks).toContain('entries.map((entry) => `${entry.ask.requestId}:${JSON.stringify(unread[entry.ask.requestId] ?? [])}`).join()') // a new address that came up is to be read too
    expect(asks.match(/disabled=\{busy !== null \|\| waits/g)).toHaveLength(3)
  })

  it('on the order\'s page only a word that says "done" goes after some seconds; what asks for something, or tells what did not happen, stays', () => {
    const words = (space: string): Record<string, string> => {
      const flat = (value: object, at = ''): [string, string][] => Object.entries(value).flatMap(([key, inner]) => (typeof inner === 'string' ? [[at + key, inner] as [string, string]] : flat(inner as object, `${at}${key}.`)))
      return Object.fromEntries(flat(JSON.parse(text(`../../../../../../messages/en/${space}.json`)) as object))
    }
    const [orders, depth] = [words('orders'), words('sales-orders-depth')]
    for (const key of GOES) expect(orders[key], key).toBeDefined()
    for (const key of DEPTH_GOES) expect(depth[key], key).toBeDefined()
    for (const said of [...[...GOES].map((key) => orders[key]!), ...[...DEPTH_GOES].map((key) => depth[key]!)]) {
      expect(said, said).not.toMatch(/waits|waiting|decide|before that|no e-mail|not (told|written)|ask \{|write them|add a contact/i)
      expect(said.length, said).toBeLessThan(90)
    }
    // Everything else of these families stays.
    for (const key of ['notice.cancelledWaits', 'notice.cancelledBoth', 'save.done.waits', 'save.done.both', 'edit.done.waits', 'edit.done.bothTold', 'notice.amendedNotTold', 'changesTab.saved.plainPortal', 'changesTab.saved.plainAfterYes', 'changesTab.saved.chargeWaitsYes', 'split.notice']) {
      expect(GOES.has(key), key).toBe(false)
    }
    const notice = { tone: 'success' as const, words: { key: 'notice.ready' } }
    expect(goes(notice)).toBe(true)
    expect(goes({ ...notice, words: { key: 'notice.cancelledWaits' } })).toBe(false)
    expect(goes({ ...notice, tone: 'danger' })).toBe(false)
    expect(goes({ ...notice, linkOnce: 'https://factory.invalid/a' })).toBe(false)
    expect(goes(null)).toBe(false)
  })

  it('the tiles stand in one row or in even rows, never one alone', () => {
    const css = text('../../../../../lib/orders-sheet/view/office-cards.css')
    expect(css).toContain('minmax(max(11rem, min(var(--fw-tiles-part), (var(--fw-tiles-one-row) - 100%) * 999)), 1fr)')
  })
})
