import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from './api/client'
import { ApiError } from './api/errors'
import { labelsNotCome, printGarmentLabels } from './garment-labels-pdf'

const printed = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('./print-pdf', () => ({ printPdf: printed }))

/** The PDF of labels that were counted: asked again when the connection broke, never when the answer was no. */
const FILE = new Uint8Array([1])
const apiWith = (...answers: (Uint8Array | Error)[]) => {
  const bytes = vi.fn(async () => {
    const answer = answers.shift()!
    if (answer instanceof Error) throw answer
    return answer
  })
  return { api: { get: async () => ({}), bytes } as unknown as ApiClient, bytes }
}
const broken = () => new TypeError('Failed to fetch')
const no = () => new ApiError('conflict', 409, 'conflict', 'Too late')

beforeEach(() => printed.mockClear())

describe('garment labels as a PDF', () => {
  it('one file for all the prints of a press; nothing to print asks for nothing', async () => {
    const { api, bytes } = apiWith(FILE)
    expect(await printGarmentLabels(api, [])).toBe(false)
    expect(await printGarmentLabels(api, undefined)).toBe(false)
    expect(bytes).not.toHaveBeenCalled()
    expect(await printGarmentLabels(api, ['a', 'b'])).toBe(true)
    expect(bytes).toHaveBeenCalledWith('/production/serials/labels/pdf', { method: 'POST', body: { entryIds: ['a', 'b'] }, idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    expect(printed).toHaveBeenCalledExactlyOnceWith(FILE)
  })

  it('a broken connection is asked again, and printed once; a "no" is not asked twice', async () => {
    const twice = apiWith(broken(), new ApiError('unavailable', 503, 'unavailable', 'Busy'), FILE)
    expect(await printGarmentLabels(twice.api, ['a'], [0, 0])).toBe(true)
    expect([twice.bytes.mock.calls.length, printed.mock.calls.length]).toEqual([3, 1])
    const refused = apiWith(no(), FILE)
    await expect(printGarmentLabels(refused.api, ['a'], [0, 0])).rejects.toThrow('Too late')
    expect(refused.bytes).toHaveBeenCalledTimes(1)
  })

  it('what did not come is named, so that a press can bring it', async () => {
    expect(await labelsNotCome(apiWith(no()).api, ['a', 'b'])).toEqual(['a', 'b'])
    expect(await labelsNotCome(apiWith(FILE).api, ['a', 'b'])).toEqual([])
  })
})
