import { describe, expect, it } from 'vitest'
import { comparePushKeys, keyPrintOf } from './key-print'

/** The API, the worker and the scheduler need the same push keys: each writes its fingerprint down and says when another one's differs. */
const memory = () => {
  const kept = new Map<string, string>()
  return { kept, set: async (key: string, value: string) => kept.set(key, value), mget: async (keys: string[]) => keys.map((key) => kept.get(key) ?? null) }
}

describe('the push keys of the three services', () => {
  it('a fingerprint tells two keys apart and is no key', () => {
    expect(keyPrintOf('made-up-key-a')).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(keyPrintOf('made-up-key-a')).not.toBe(keyPrintOf('made-up-key-b'))
  })

  it('says who has another key, or none; nobody who did not start yet; two factories never mix', async () => {
    const redis = memory()
    expect(await comparePushKeys(redis, 'f', 'api', 'one')).toEqual([])
    expect(await comparePushKeys(redis, 'f', 'worker', 'one')).toEqual([])
    expect(await comparePushKeys(redis, 'f', 'scheduler', 'two')).toEqual(['api', 'worker'])
    expect(await comparePushKeys(redis, 'f', 'worker', null)).toEqual(['api', 'scheduler'])
    expect(await comparePushKeys(redis, 'g', 'scheduler', 'two')).toEqual([])
  })
})
