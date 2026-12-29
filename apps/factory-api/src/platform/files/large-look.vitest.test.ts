import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { arrivedOpens } from './files'

/** Large pictures are read and looked at one at a time, so a folder of them never fills the machine; a photo needs its beginning only and waits for nobody. */

const LARGE = 3_000_000
const large = Buffer.concat([await sharp({ create: { width: 4, height: 4, channels: 3, background: '#a83' } }).png().toBuffer(), Buffer.alloc(LARGE, 7)])

describe('many large files at once', () => {
  it('no more than one is held in memory while it waits or is looked at', async () => {
    let [held, most, photos] = [0, 0, 0]
    const runtime = {
      storage: {
        read: async (_caller: unknown, _account: string, _key: string, _most: number, { first }: { first: number }) => {
          if (first <= 1_048_576) {
            photos++
            return large.subarray(0, first)
          }
          most = Math.max(most, ++held)
          await new Promise((resolve) => setTimeout(resolve, 5))
          held--
          return large
        },
      },
    } as never
    const file = (contentType: string) => ({ contentType, sizeBytes: large.length, storeAccountId: 'a', storageKey: 'k' }) as never
    const answers = await Promise.all([...Array.from({ length: 12 }, () => arrivedOpens(runtime, {} as never, file('image/png'))), arrivedOpens(runtime, {} as never, file('image/jpeg'))])
    expect(answers.every(Boolean)).toBe(true)
    expect([most, photos]).toEqual([1, 1])
  })
})
