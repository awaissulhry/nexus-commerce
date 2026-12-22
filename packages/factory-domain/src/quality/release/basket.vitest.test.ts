import { describe, expect, it } from 'vitest'
import { clearedBy, isPaperWait, quietUndoRefusal, quietUndoStops, releaseWaits } from './basket'
import type { ReleaseCheck } from './rules'

/** One basket passed and released in one press, and its quick undo: what the release waits for, and what ends the undo. Made-up data. */

const check = (code: ReleaseCheck['code'], state: ReleaseCheck['state']): ReleaseCheck => ({ code, state, message: `${code} is ${state}`, fix: 'Do it.' })

describe('what the release waits for', () => {
  it('the open checks, without the labels and serials the press prints itself', () => {
    const waits = releaseWaits([check('CERTIFICATE', 'OK'), check('DOCUMENTS', 'OPEN'), check('LABELS', 'OPEN'), check('SERIALS', 'OPEN'), check('SECOND_PERSON', 'OPEN')])
    expect(waits.map((wait) => wait.code)).toEqual(['DOCUMENTS', 'SECOND_PERSON'])
    expect(waits.map((wait) => isPaperWait(wait.code))).toEqual([true, false])
  })

  it('a paper is for its keeper, anything else for who may release', () => {
    expect(clearedBy('DOCUMENTS')).toBe('compliance.declarations.manage')
    expect(clearedBy('CERTIFICATE')).toBe('compliance.certificates.manage')
    expect(clearedBy('SECOND_PERSON')).toBe('quality.garments.release')
  })
})

describe('the quick undo', () => {
  it('is of one\'s own release, once', () => {
    expect(quietUndoRefusal({ basket: 'B-1', own: true, reversed: false })).toBeNull()
    expect(quietUndoRefusal({ basket: 'B-1', own: false, reversed: false })?.code).toBe('NOT_YOURS')
    expect(quietUndoRefusal({ basket: 'B-1', own: true, reversed: true })?.code).toBe('RELEASE_UNDO_LATE')
  })

  it('ends when the basket goes on or its garments leave; the words name the way that is left', () => {
    const basket = { id: 'b1', code: 'B-1' }
    expect(quietUndoStops({ basket, movedOn: false, gone: false })).toEqual([])
    const [moved] = quietUndoStops({ basket, movedOn: true, gone: false })
    expect(moved).toMatchObject({ type: 'Bundle', id: 'b1', label: 'B-1' })
    expect(moved!.words.en).toBe('Basket B-1 went on after its check')
    expect(moved!.first?.en).toMatch(/in the office/)
    expect(quietUndoStops({ basket, movedOn: true, gone: true })).toHaveLength(2)
  })
})
