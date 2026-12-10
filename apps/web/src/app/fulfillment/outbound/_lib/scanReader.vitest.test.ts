/** Outbound v2 scan reader (lead FIX A ov2/scan): debounce, abort on the next key, late answers dropped, early Enter. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScanHit, ScanScope } from './scan'
import { createScanReader } from './scanReader'

const hit = (key: string): ScanHit => ({ key, name: `Order ${key}`, desc: '', href: `/fulfillment/outbound?order=${key}` })

/** A scope whose reads the test answers by hand, in any order. */
function manualScope() {
  const calls: { q: string; signal: AbortSignal; resolve: (list: ScanHit[]) => void; reject: (e: unknown) => void }[] = []
  const filterRun = vi.fn()
  const scope: ScanScope = {
    minChars: 2,
    none: 'No order or SKU matches yet',
    find: (q, signal) => new Promise<ScanHit[]>((resolve, reject) => { calls.push({ q, signal, resolve, reject }) }),
    filter: (q) => (q.trim().length >= 3 ? { label: `Filter the queue by “${q.trim()}”`, run: () => filterRun(q.trim()) } : null),
  }
  return { scope, calls, filterRun }
}

function setup() {
  const m = manualScope()
  const deps = { debounceMs: 150, onAnswer: vi.fn(), onOpen: vi.fn(), onFilter: vi.fn((run: () => void) => run()) }
  const reader = createScanReader(() => m.scope, deps)
  return { ...m, deps, reader }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

describe('scan reader', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('reads 150 ms after the LAST key, once', async () => {
    const t = setup()
    t.reader.type('13')
    await vi.advanceTimersByTimeAsync(100)
    t.reader.type('13-1')
    await vi.advanceTimersByTimeAsync(149)
    expect(t.calls).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.calls.map((c) => c.q)).toEqual(['13-1'])
  })

  it('too short: no read, the answer is cleared', async () => {
    const t = setup()
    t.reader.type('1')
    await vi.advanceTimersByTimeAsync(500)
    expect(t.calls).toHaveLength(0)
    expect(t.deps.onAnswer).toHaveBeenLastCalledWith(null)
  })

  it('the next key aborts the read before it, and its answer is dropped', async () => {
    const t = setup()
    t.reader.type('13-1')
    await vi.advanceTimersByTimeAsync(150)
    const first = t.calls[0]!
    t.reader.type('13-11')
    expect(first.signal.aborted).toBe(true)
    first.resolve([hit('old')])
    await flush()
    expect(t.deps.onAnswer).not.toHaveBeenCalledWith(expect.objectContaining({ q: '13-1' }))
  })

  it('an older read that answers late is ignored; the newest one counts', async () => {
    const t = setup()
    t.reader.type('13-1')
    await vi.advanceTimersByTimeAsync(150)
    t.reader.type('13-11')
    await vi.advanceTimersByTimeAsync(150)
    const [older, newer] = t.calls
    newer!.resolve([hit('o2')])
    await flush()
    older!.resolve([hit('o1')])
    await flush()
    expect(t.deps.onAnswer).toHaveBeenCalledTimes(1)
    expect(t.deps.onAnswer).toHaveBeenCalledWith({ q: '13-11', list: [hit('o2')], failed: false })
  })

  it('a failed read answers "failed"; an aborted one says nothing', async () => {
    const t = setup()
    t.reader.type('13-1')
    await vi.advanceTimersByTimeAsync(150)
    t.calls[0]!.reject(new Error('500'))
    await flush()
    expect(t.deps.onAnswer).toHaveBeenCalledWith({ q: '13-1', list: [], failed: true })
  })

  it('scanner: Enter before any answer reads AT ONCE and opens the one match', async () => {
    const t = setup()
    t.reader.type('13-11903-10288')
    t.reader.enter('13-11903-10288')
    expect(t.calls.map((c) => c.q)).toEqual(['13-11903-10288']) // no 150 ms wait
    t.calls[0]!.resolve([hit('o11')])
    await flush()
    expect(t.deps.onOpen).toHaveBeenCalledWith(hit('o11'))
    expect(t.filterRun).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(t.calls).toHaveLength(1) // the debounced read was dropped
  })

  it('scanner: Enter with no single match filters, when the answer comes', async () => {
    const t = setup()
    t.reader.type('MOSS')
    t.reader.enter('MOSS')
    t.calls[0]!.resolve([hit('a'), hit('b')])
    await flush()
    expect(t.deps.onOpen).not.toHaveBeenCalled()
    expect(t.filterRun).toHaveBeenCalledWith('MOSS')
  })

  it('Enter while the answer is already there decides at once', async () => {
    const t = setup()
    t.reader.type('0000992')
    await vi.advanceTimersByTimeAsync(150)
    t.calls[0]!.resolve([hit('o23')])
    await flush()
    t.reader.enter('0000992')
    expect(t.calls).toHaveLength(1)
    expect(t.deps.onOpen).toHaveBeenCalledWith(hit('o23'))
  })

  it('words that change after the Enter drop it', async () => {
    const t = setup()
    t.reader.type('13-1')
    t.reader.enter('13-1')
    t.reader.type('13-12')
    t.calls[0]!.resolve([hit('o1')])
    await vi.advanceTimersByTimeAsync(150)
    t.calls[1]!.resolve([hit('o2')])
    await flush()
    expect(t.deps.onOpen).not.toHaveBeenCalled()
    expect(t.filterRun).not.toHaveBeenCalled()
  })
})
