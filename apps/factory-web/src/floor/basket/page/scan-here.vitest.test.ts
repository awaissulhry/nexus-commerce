import { describe, expect, it } from 'vitest'
import { basketPath } from '../model'
import type { BasketCheck } from '../api'
import { releaseWaits } from './renew'
import { scanHere } from './scan-here'

describe('a scan while a basket is open', () => {
  it('reads this basket again, opens another one, and looks up what is no basket', () => {
    expect(scanHere({ page: basketPath('BN-1'), code: 'BN-1' }, 'BN-1')).toEqual({ kind: 'again' })
    expect(scanHere({ page: basketPath('BN-2'), code: 'BN-2' }, 'BN-1')).toEqual({ kind: 'open', page: basketPath('BN-2'), code: 'BN-2' })
    expect(scanHere(null, 'BN-1')).toEqual({ kind: 'lookUp' })
  })
})

describe('a release that waits for the office', () => {
  const wait = { code: 'DOCUMENTS', paper: true, people: [], toldAt: null }
  const check = (over: Partial<BasketCheck>): BasketCheck => ({ way: { way: 'TILES', why: null }, rights: null, standing: null, ...over }) as BasketCheck
  const standing = (over: object) => check({ standing: { passedAt: '2027-01-04T08:00:00.000Z', mine: true, faults: null, release: null, waits: [], secondPerson: null, mayRelease: true, ...over } as never })
  it('is asked again until the paper is there', () => {
    expect(releaseWaits(standing({ waits: [wait] }))).toBe(true)
    expect(releaseWaits(standing({}))).toBe(false)
    expect(releaseWaits(standing({ waits: [wait], release: { id: 'r-1' } }))).toBe(false)
    expect(releaseWaits(check({ rights: { mayPass: true, statementNeeded: false, waits: [wait] } as never }))).toBe(true)
    expect(releaseWaits(null)).toBe(false)
  })
})
