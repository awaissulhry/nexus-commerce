import { describe, expect, it, vi } from 'vitest'
import { AGAIN_MS, PICTURES_A_CALL, PICTURES_MAX, pictureReader, type PictureAnswer } from './pictures'

const ids = (count: number) => Array.from({ length: count }, (_, at) => `f-${at}`)
const at = (fileId: string) => ({ url: `/local-files?token=${fileId}`, expiresAt: '2026-12-17T10:00:00Z' })
const settled = async () => {
  for (let turn = 0; turn < 6; turn += 1) await Promise.resolve()
}
/** A reader over `answer`, its waits kept to be run by hand. */
function reading(answer: (fileId: string, call: number) => Omit<PictureAnswer, 'fileId'> | null, perCall?: number) {
  const calls: string[][] = []
  const seen: [string, string][] = []
  const waits: { run: () => void; ms: number }[] = []
  const reader = pictureReader({
    ask: async (fileIds) => {
      calls.push([...fileIds])
      return fileIds.flatMap((fileId) => {
        const one = answer(fileId, calls.length)
        return one ? [{ fileId, ...one }] : []
      })
    },
    open: async (address) => `blob:${address.url}`,
    onPicture: (fileId, src) => seen.push([fileId, src]),
    wait: (run, ms) => waits.push({ run, ms }),
    ...(perCall ? { perCall } : {}),
  })
  return { reader, calls, seen, waits }
}

describe('the small pictures of a grid: many in one call, each once', () => {
  it('a call asks no more than one answer may carry; a file is asked once, and no more than the cap', async () => {
    const { reader, calls, seen } = reading((fileId) => ({ address: at(fileId) }))
    reader.want(ids(10))
    reader.want(ids(12))
    await settled()
    expect(calls.map((call) => call.length)).toEqual([PICTURES_A_CALL, 2, 2])
    expect(seen).toHaveLength(12)
    expect(seen[0]).toEqual(['f-0', 'blob:/local-files?token=f-0'])
    reader.want(ids(200))
    await settled()
    expect(calls.flat()).toHaveLength(PICTURES_MAX)
  })
  it('an address that was spent is asked again soon, one not made yet a minute later; one that never comes, or a file the reader may not open, is not', async () => {
    const { reader, calls, seen, waits } = reading((fileId, call) => (fileId === 'f-0' ? (call === 1 ? { address: null, later: true } : { address: at(fileId) }) : fileId === 'f-1' ? { address: null } : fileId === 'f-2' ? { address: null, never: true } : null))
    reader.want(ids(4))
    await settled()
    expect(waits.map((entry) => entry.ms)).toEqual([AGAIN_MS.later, AGAIN_MS.notMade])
    waits[0]!.run()
    await settled()
    expect(calls).toEqual([['f-0', 'f-1', 'f-2', 'f-3'], ['f-0']])
    expect(seen.map(([fileId]) => fileId)).toEqual(['f-0'])
  })
  it('it gives up after a few turns, and asks nothing once the page is left', async () => {
    const { reader, calls, waits } = reading(() => ({ address: null, later: true }))
    reader.want(['f-0'])
    await settled()
    for (let turn = 0; turn < 9 && waits.length > turn; turn += 1) {
      waits[turn]!.run()
      await settled()
    }
    expect(calls).toHaveLength(5)
    const left = reading(() => ({ address: null, later: true }))
    left.reader.want(['f-0'])
    await settled()
    left.reader.stop()
    left.waits[0]!.run()
    await settled()
    expect(left.calls).toHaveLength(1)
  })
  it('a call that does not answer says nothing: the signs stay', async () => {
    const onPicture = vi.fn()
    const reader = pictureReader({ ask: () => Promise.reject(new Error('offline')), open: async () => 'x', onPicture })
    reader.want(['f-0'])
    await settled()
    expect(onPicture).not.toHaveBeenCalled()
  })
})
