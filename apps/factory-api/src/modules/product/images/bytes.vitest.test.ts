import { randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { ApiError } from '../../../core/errors'
import { GatewayRefusal } from '../../../platform/gateway/gateway'
import { useFiles, type FilesRuntime } from '../../../platform/files/service'
import type { StoreReadOptions } from '../../../platform/files/store'
import { forgetPictureBytes, PICTURE_TURN_WAIT_MS, storedPictureBytes, type StoredPicture } from './bytes'

/**
 * PR-13: a picture's bytes (storedPictureBytes, the products list's and the colour library's pictures) are read ONCE from the store
 * however many requests ask for the same picture at the same moment, and the read waits for its turn in the store account's rate
 * limit up to PICTURE_TURN_WAIT_MS (the gateway's queue, proved in platform/files/store-turns.redis.vitest.test.ts). The store here
 * is the test's: it answers when the test says so.
 */

const TENANT = newId()
let asked: { key: string; options: StoreReadOptions | undefined }[] = []
let answers: { key: string; answer: (bytes: Buffer) => void; fail: (error: unknown) => void }[] = []

const storage = {
  read: (_caller: unknown, _accountId: string, key: string, _maxBytes: number, options?: StoreReadOptions) =>
    new Promise<Buffer | null>((answer, fail) => {
      asked.push({ key, options })
      answers.push({ key, answer, fail })
    }),
}
const request = { id: 'req-1', factoryContext: { audience: 'office', tenantId: TENANT, actorId: newId(), grants: [], requestId: 'req-1' } } as unknown as FastifyRequest

const picture = (): StoredPicture => ({
  companyId: null,
  file: { id: newId(), contentType: 'image/png', originalName: 'front.png', storeAccountId: newId(), storageKey: `t/${TENANT}/tenant/2026/${randomUUID()}`, sizeBytes: 1_000 },
})
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  forgetPictureBytes()
  useFiles({ storage } as unknown as FilesRuntime)
  asked = []
  answers = []
})

afterAll(() => {
  useFiles(undefined)
  forgetPictureBytes()
})

describe('PR-13: a picture is read once, and waits for its turn', () => {
  it('five requests for one picture at the same moment make ONE store read, with the picture’s turn wait; another picture its own', async () => {
    const one = picture()
    const two = picture()
    const asking = [...Array.from({ length: 5 }, () => storedPictureBytes(request, one)), storedPictureBytes(request, two)]
    await tick()
    expect(asked.map((read) => read.key)).toEqual([one.file.storageKey, two.file.storageKey])
    expect(asked.every((read) => read.options?.maxRateWaitMs === PICTURE_TURN_WAIT_MS)).toBe(true)
    for (const pending of answers) pending.answer(Buffer.from(pending.key))
    const served = await Promise.all(asking)
    expect(served.map((answer) => answer.bytes.toString())).toEqual([...Array.from({ length: 5 }, () => one.file.storageKey), two.file.storageKey])
    expect(served.every((answer) => answer.contentType === 'image/png' && answer.name === 'front.png')).toBe(true)
    // Read once, then kept: the next look costs the store nothing.
    await storedPictureBytes(request, one)
    expect(asked).toHaveLength(2)
  })

  it('a refused read is not kept: everyone who waited for it gets the 503 in words, and the next look reads again', async () => {
    const one = picture()
    const asking = Array.from({ length: 3 }, () => storedPictureBytes(request, one).catch((error: unknown) => error))
    await tick()
    expect(asked).toHaveLength(1)
    answers[0]!.fail(new GatewayRefusal('rate_limited', "This account's rate limit is reached; try again later.", 61_000))
    for (const error of await Promise.all(asking)) {
      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ code: 'not_ready' })
    }
    const again = storedPictureBytes(request, one)
    await tick()
    expect(asked).toHaveLength(2)
    answers[1]!.answer(Buffer.from('ok'))
    expect((await again).bytes.toString()).toBe('ok')
  })
})
