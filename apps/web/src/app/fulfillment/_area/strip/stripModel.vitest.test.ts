/** ISR v2 W0-4 — the shared strip words: status, stale "as of", failed, the area's earned all-clear, addresses. */
import { describe, expect, it } from 'vitest'
import { STALE_AFTER_MS, areaStripEnd, isWhole, romeClock, splitAddress, stripStatus } from './stripModel'

const now = Date.parse('2026-12-14T13:59:00Z')
const clear = () => ({ kind: 'clear' as const, words: 'All received today' })

describe('strip status and end', () => {
  it('no reading: loading until a read failed', () => {
    expect(stripStatus(false, true, false)).toBe('loading')
    expect(stripStatus(false, false, false)).toBe('loading')
    expect(stripStatus(false, false, true)).toBe('failed')
    expect(stripStatus(true, false, true)).toBe('ready')
  })

  it('failed with no reading; nothing while the first read runs', () => {
    expect(areaStripEnd(false, { failed: true, readAt: null, now }, clear)).toEqual({ kind: 'failed' })
    expect(areaStripEnd(false, { failed: false, readAt: null, now }, clear)).toBeNull()
  })

  it('a reading older than 2 min says its age, even when the area earned its all-clear', () => {
    const readAt = now - STALE_AFTER_MS - 1
    expect(areaStripEnd(true, { failed: true, readAt, now }, clear)).toEqual({ kind: 'stale', at: romeClock(new Date(readAt).toISOString()) })
    expect(romeClock('2026-12-14T13:57:00Z')).toBe('14:57')
  })

  it('a fresh reading shows the all-clear only when the area earned it', () => {
    expect(areaStripEnd(true, { failed: false, readAt: now, now }, clear)).toEqual(clear())
    expect(areaStripEnd(true, { failed: false, readAt: now, now }, () => null)).toBeNull()
  })
})

describe('strip helpers', () => {
  it('whole counts only', () => {
    expect([0, 3].every(isWhole)).toBe(true)
    expect([-1, 1.5, '2', null, undefined].some(isWhole)).toBe(false)
  })
  it('splits an address into path and query', () => {
    const { path, q } = splitAddress('/fulfillment/inbound/?view=late#top')
    expect(path).toBe('/fulfillment/inbound')
    expect(q.get('view')).toBe('late')
    expect(splitAddress('/').path).toBe('/')
  })
})
