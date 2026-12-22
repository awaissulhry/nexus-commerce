import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { onOrderUndone, orderUndone } from './undone-here'

/** The Undo of a Confirm made on the draft: the order's own page stands open by then, and reads itself again. */
describe('an order taken back a step in this tab', () => {
  it('every page that shows it hears it; one that is gone hears nothing, and one that fails stops nobody', () => {
    const [failing, page, gone] = [vi.fn(() => { throw new Error('made up') }), vi.fn(), vi.fn()]
    const ends = [failing, page, gone].map((listener) => onOrderUndone(listener))
    ends[2]!()
    orderUndone('so-1')
    expect(page).toHaveBeenCalledWith('so-1')
    expect(gone).not.toHaveBeenCalled()
    ends.slice(0, 2).forEach((end) => end())
    orderUndone('so-2')
    expect(page).toHaveBeenCalledTimes(1)
  })
  it('the Undo says it after the server took it back, and the order’s page listens for its own order', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    const undo = read('../../draft/use-confirm-undo.ts')
    expect(undo.indexOf('await takeConfirmBack(')).toBeLessThan(undo.indexOf('orderUndone(made.orderId)'))
    expect(read('../OrderRecord.tsx')).toContain('onOrderUndone((undoneId) => (undoneId === orderId ? endedAgain.current() : undefined))')
  })
})
