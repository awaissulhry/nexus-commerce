import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from './api/client'
import { ApiError } from './api/errors'
import { forgetLabels, labelsCame, labelsOfList, lastLabels, printGarmentLabels } from './garment-labels-pdf'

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
const A = { of: 'release:a', name: 'B-0001', count: 2 }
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
    expect(printed).toHaveBeenCalledExactlyOnceWith([FILE], { tab: false })
  })

  it('a broken connection is asked again, and printed once; a "no" is not asked twice', async () => {
    const twice = apiWith(broken(), new ApiError('unavailable', 503, 'unavailable', 'Busy'), FILE)
    expect(await printGarmentLabels(twice.api, ['a'], null, [0, 0])).toBe(true)
    expect([twice.bytes.mock.calls.length, printed.mock.calls.length]).toEqual([3, 1])
    const refused = apiWith(no(), FILE)
    await expect(printGarmentLabels(refused.api, ['a'], null, [0, 0])).rejects.toThrow('Too late')
    expect(refused.bytes).toHaveBeenCalledTimes(1)
  })

  it('what did not come is kept with its press, and so is what came: the paper ran out, the window was closed', async () => {
    expect(await labelsCame(apiWith(no()).api, ['a', 'b'], A)).toBe(false)
    expect(lastLabels()).toMatchObject({ ids: ['a', 'b'], came: false })
    const { api, bytes } = apiWith(FILE, FILE)
    expect(await labelsCame(api, ['c'], A)).toBe(true)
    const first = lastLabels()!
    expect(first).toMatchObject({ ids: ['c'], came: true })
    expect(await first.again()).toBe(true)
    expect([bytes.mock.calls.length, printed.mock.calls.length]).toEqual([2, 2])
    // The minutes run from the press that counted them, not from the last print of the file.
    expect(lastLabels()!.at).toBe(first.at)
  })

  it('a print is offered again only where it was made, with its name; a new person at the screen is offered nothing', async () => {
    await labelsCame(apiWith(FILE).api, ['c'], A)
    expect(lastLabels()).toMatchObject(A)
    // A print that names nobody's place takes the older one away: it is not the last one any more.
    await printGarmentLabels(apiWith(FILE).api, ['d'])
    expect(lastLabels()).toBeNull()
    await labelsCame(apiWith(FILE).api, ['c'], A)
    forgetLabels()
    expect(lastLabels()).toBeNull()
    expect(labelsOfList({ orderId: 'x' })).not.toBe(labelsOfList({ orderId: 'y' }))
    expect(labelsOfList({ orderId: 'x', bundleId: undefined })).toBe(labelsOfList({ orderId: 'x' }))
  })

  it('a browser that cannot print it: said as not come, not as made', async () => {
    printed.mockRejectedValueOnce(new Error('no canvas'))
    expect(await labelsCame(apiWith(FILE).api, ['a'], A)).toBe(false)
  })

  it('more prints than the server names at once: several files, one print', async () => {
    const { api, bytes } = apiWith(FILE, FILE)
    await printGarmentLabels(api, Array.from({ length: 201 }, (_, index) => String(index)))
    expect(bytes).toHaveBeenCalledTimes(2)
    expect(printed).toHaveBeenCalledExactlyOnceWith([FILE, FILE], { tab: false })
  })
})
