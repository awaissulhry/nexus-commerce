import { describe, expect, it } from 'vitest'

import { MAPPING_REREAD_MS, mappingNotice, type MappingMeta } from './mappingNotice'

const meta = (over: Partial<MappingMeta> = {}): MappingMeta =>
  ({ productLevelOnly: false, missingProductIds: [], skippedReason: null, ...over })

describe('a mapped column never stands empty without a word (hub #295)', () => {
  it('says nothing when the run fully answered, or when this scope maps nothing', () => {
    expect(mappingNotice(meta())).toBeNull()
    expect(mappingNotice(meta({ productLevelOnly: true }))).toBeNull()
    expect(mappingNotice(null)).toBeNull()
    expect(mappingNotice(undefined)).toBeNull()
  })

  it('a run that did not happen: the values are late, not lost, and the sheet reads them again', () => {
    const notice = mappingNotice(meta({ skippedReason: 'mapping enrichment exceeded 8s budget' }))
    expect(notice?.title).toBe('Values from your mapping rules are not here yet')
    expect(notice?.text).toContain('Nothing is lost')
    // The server's words are for the hover; the sentence on screen names no budget and no queue.
    expect(notice?.detail).toBe('mapping enrichment exceeded 8s budget')
    expect(`${notice?.title} ${notice?.text}`).not.toMatch(/budget|enrichment|derived/i)
  })

  it('after its own tries it asks the person, and never promises another one', () => {
    expect(mappingNotice(meta({ skippedReason: 'x' }), MAPPING_REREAD_MS.length)?.text).toContain('Read again')
    expect(mappingNotice(meta({ skippedReason: 'x' }), MAPPING_REREAD_MS.length)?.text).not.toContain('by itself')
  })

  it('a partial run says on how many products', () => {
    expect(mappingNotice(meta({ missingProductIds: ['a', 'b'] }))?.title).toBe('Values from your mapping rules are missing on 2 products')
    expect(mappingNotice(meta({ missingProductIds: ['a'] }))?.title).toBe('Values from your mapping rules are missing on 1 product')
  })
})
