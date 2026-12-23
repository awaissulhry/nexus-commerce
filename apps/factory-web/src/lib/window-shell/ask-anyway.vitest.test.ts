import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/errors'
import { hostAnyway, withAnyway, type AnywayAsk } from './ask-anyway'

const stop = (path: string) => new ApiError('conflict', 409, 'conflict', 'x', null, [{ path, message: 'Made-up: is it right for them?' }] as never)
const YES = { reason: '', codes: ['SAME_FILE_KNOWN'], ticked: ['SAME_FILE_KNOWN'] }

describe('an act that is asked about once, wherever it is pressed', () => {
  it('goes at once when nothing stops it; asked, it goes again with the person’s yes', async () => {
    const asks: AnywayAsk[] = []
    const gone = hostAnyway((ask) => asks.push(ask))
    expect(await withAnyway(async () => 'done')).toBe('done')
    expect(asks).toHaveLength(0)
    const act = vi.fn(async (override?: unknown) => (override ? 'done' : Promise.reject(stop('override/SAME_FILE_KNOWN'))))
    const going = withAnyway(act)
    await vi.waitFor(() => expect(asks).toHaveLength(1))
    expect(asks[0]!.warnings).toMatchObject([{ code: 'SAME_FILE_KNOWN' }])
    asks[0]!.answer(YES)
    expect(await going).toBe('done')
    expect(act.mock.calls).toEqual([[], [YES]])
    gone()
  })
  it('closed without a yes, a refusal that nobody may pass, and no shell around it: the refusal is the page’s to say', async () => {
    const refused = async () => Promise.reject(stop('override/SAME_FILE_KNOWN'))
    await expect(withAnyway(refused)).rejects.toBeInstanceOf(ApiError)
    const asks: AnywayAsk[] = []
    const gone = hostAnyway((ask) => asks.push(ask))
    const going = withAnyway(refused)
    await vi.waitFor(() => expect(asks).toHaveLength(1))
    asks[0]!.answer(null)
    await expect(going).rejects.toBeInstanceOf(ApiError)
    await expect(withAnyway(async () => Promise.reject(stop('refusal/SAME_FILE_HERE')))).rejects.toBeInstanceOf(ApiError)
    expect(asks).toHaveLength(1)
    gone()
  })
})
