import { describe, expect, it, vi } from 'vitest'
import { fakePrintRelay, PRACTICE_PRINTS_MS, practiceIsOff } from './fake'
import { RelayError, type RelayJob } from './port'

const job = (jobId: string): RelayJob => ({
  jobId,
  tenantId: 't',
  siteId: 's',
  printer: { id: 'p', code: 'LBL-01', kind: 'LABEL_ZPL', target: 'label-printer:9100' },
  copies: 1,
  payload: { kind: 'ZPL', zpl: '^XA^XZ' },
})

describe('the fake print relay', () => {
  it('records each job once and answers the same relay id for a job submitted again', async () => {
    const relay = fakePrintRelay({ environment: 'test' })
    expect(await relay.submit(job('a'))).toEqual({ relayJobId: 'fake-1' })
    expect(await relay.submit(job('b'))).toEqual({ relayJobId: 'fake-2' })
    expect(await relay.submit(job('a'))).toEqual({ relayJobId: 'fake-1' })
    expect(relay.jobs.map((entry) => entry.job.jobId)).toEqual(['a', 'b'])
    expect(relay.attempts).toEqual(['a', 'b', 'a'])
  })

  it('fails the next submissions when asked, retryable or final', async () => {
    const relay = fakePrintRelay({ environment: 'test' })
    relay.failNext(1)
    relay.failNext(1, { message: 'Printer unknown.', retryable: false })
    await expect(relay.submit(job('a'))).rejects.toMatchObject({ name: 'RelayError', retryable: true })
    const final = await relay.submit(job('a')).catch((error: RelayError) => error)
    expect(final).toBeInstanceOf(RelayError)
    expect(final).toMatchObject({ message: 'Printer unknown.', retryable: false })
    expect(await relay.submit(job('a'))).toEqual({ relayJobId: 'fake-1' })
  })

  it('says "printed" a moment later in a practice copy, never by itself in a test', async () => {
    vi.useFakeTimers()
    try {
      const said: unknown[] = []
      const { practice } = fakePrintRelay({ environment: 'local' })
      void practice!.says(job('a')).then((outcome) => said.push(outcome))
      await vi.advanceTimersByTimeAsync(PRACTICE_PRINTS_MS - 1)
      expect(said).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(said).toEqual(['PRINTED'])
      expect(PRACTICE_PRINTS_MS).toBeLessThanOrEqual(2_000)
    } finally {
      vi.useRealTimers()
    }
    expect(fakePrintRelay({ environment: 'test' }).practice).toBeUndefined()
  })

  it('does not answer when its address begins with "off"', async () => {
    const silent = { ...job('a'), printer: { ...job('a').printer, target: 'off-line:9100' } }
    expect(await fakePrintRelay({ environment: 'local' }).practice!.says(silent)).toBeNull()
    expect(['off', ' OFF:9100', 'off-line', 'offline.local', 'office-printer', 'label-printer:9100', '192.168.1.50'].map(practiceIsOff)).toEqual([true, true, true, true, false, false, false])
  })

  it('exists only in local and test runs', () => {
    expect(() => fakePrintRelay({ environment: 'production' })).toThrow(/local and test runs only/)
    expect(() => fakePrintRelay({ environment: 'staging' })).toThrow(/local and test runs only/)
  })
})
