import { describe, expect, it } from 'vitest'
import { batchListPath } from './batchApi'

describe('batchListPath', () => {
  it('is the batch list read with its query', () => {
    expect(batchListPath('limit=1')).toBe('/api/fulfillment/pick-batches?limit=1')
  })
})
