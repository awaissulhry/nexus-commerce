import { describe, expect, it } from 'vitest'
import { returnSeqIn, saidReturn } from './find'

describe('how a person names a return', () => {
  it('what stands on the parcel, in both languages, with the brand before it', () => {
    expect(saidReturn('Return #4')).toEqual({ seq: 4, before: '' })
    expect(saidReturn('Made-up Brand · Return #4')).toEqual({ seq: 4, before: 'Made-up Brand' })
    for (const text of ['Reso #4', 'reso n. 4', 'RESO 4', 'return no. 4', 'rma #4', 'Reso n° 4']) expect(saidReturn(text)?.seq, text).toBe(4)
  })
  it('never another word or number: an order, a year, a name that only ends like it', () => {
    for (const text of ['Order #4', '#4', 'SO-2026-0004', 'Preso 4', 'Return', 'Return #0', 'Return #4 and more', 'RMA-2026-0004']) expect(saidReturn(text), text).toBeNull()
  })
  it('where only returns are looked for the number alone is enough', () => {
    expect([returnSeqIn('#4'), returnSeqIn(' 4 '), returnSeqIn('Reso #12'), returnSeqIn('RT-4'), returnSeqIn('0')]).toEqual([4, 4, 12, null, null])
  })
})
