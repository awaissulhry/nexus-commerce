import { afterEach, describe, expect, it } from 'vitest'
import { ScannerBrokeError, ScanNotFinishedError, ScannerUnavailableError, type ScanVerdict } from '../files/scan/port'
import { useScanner } from '../files/scan/service'
import { lookAt } from './files'

/** A mail is read once: its file is left out for what it is, never because the scanner was stopped at that moment. */
describe('an attachment before it is kept', () => {
  afterEach(() => useScanner(undefined))
  const BROKE = new ScannerBrokeError('closed')
  const CLEAN: ScanVerdict = { verdict: 'CLEAN', engine: 'Made-up 1' }
  /** The scanner's answers, one after the other; how often it was asked. */
  async function looked(...answers: (ScanVerdict | Error)[]) {
    let asked = 0
    useScanner({
      kind: 'fake',
      async scan() {
        const answer = answers[asked++]!
        if (answer instanceof Error) throw answer
        return answer
      },
    })
    return [await lookAt(Buffer.from('a'), undefined, 0), asked]
  }

  it('the scanner ended with it in its hands: asked once more, and only a second end is the file\u2019s own doing', async () => {
    expect(await looked(BROKE, CLEAN)).toEqual([{ keep: true, scannedBy: 'Made-up 1', why: null }, 2])
    expect(await looked(BROKE, BROKE)).toEqual([{ keep: false, reason: 'not_checked' }, 2])
    expect(await looked(BROKE, new ScannerUnavailableError('gone'))).toEqual([{ keep: true, scannedBy: null, why: 'away' }, 2])
  })

  it('a virus and a file that nobody can read to its end are left out; a scanner that is not there, or slow, leaves nothing out', async () => {
    expect(await looked({ verdict: 'INFECTED', engine: 'e', finding: 'x' })).toEqual([{ keep: false, reason: 'virus' }, 1])
    expect(await looked({ verdict: 'FAILED', engine: 'e', finding: 'x' })).toEqual([{ keep: false, reason: 'not_checked' }, 1])
    expect(await looked(new ScannerUnavailableError('gone'))).toEqual([{ keep: true, scannedBy: null, why: 'away' }, 1])
    expect(await looked(new ScanNotFinishedError('slow'))).toEqual([{ keep: true, scannedBy: null, why: 'slow' }, 1])
    await expect(looked(new TypeError('a fault of ours'))).rejects.toThrow('a fault of ours')
    useScanner(null)
    expect(await lookAt(Buffer.from('a'))).toEqual({ keep: true, scannedBy: null, why: 'away' })
  })
})
