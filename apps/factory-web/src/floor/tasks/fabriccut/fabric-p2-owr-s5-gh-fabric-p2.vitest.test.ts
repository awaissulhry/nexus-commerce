import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s5-gh-fabric-p2 (glitch hunt S5-31, S5-36): Fabric cutting.
 * - S5-31: Start refused "started already" (another table started it, or Start's answer was lost) kept the card on Start, whose only
 *   button met the same refusal; now the card is read again and its step opens (the lay to spread, or the cut).
 * - S5-36: Try again on a problem screen went to the start list (the ticket, lay, recuts or trolley gone); now it runs the read that
 *   failed again. Made-up data; the screen's own wiring, read from its source (the reads themselves are tested in fabriccut.vitest).
 */

const source = readFileSync(new URL('./FabricCut.tsx', import.meta.url), 'utf8')

describe('owr-s5-gh-fabric-p2 — Fabric cutting', () => {
  it('S5-36: every problem screen of a read carries that read, and Try again runs it', () => {
    for (const read of ['openSpread(card)', 'openTicket(code)', 'openRecuts()', 'openRecut(code)', 'openTrolleys()', 'openTrolley(raw)']) expect(source, read).toContain(`retry: () => void ${read}`)
    expect(source).toContain("if (now.kind === 'problem' && now.retry) return now.retry()")
    expect(source).not.toContain("setStep({ kind: 'problem', problem: answer.problem, code })")
  })

  it('S5-31: Start refused as started or cut reads the card again and opens its step', () => {
    expect(source).toMatch(/answer\.problem\.code === 'TICKET_STARTED' \|\| answer\.problem\.code === 'TICKET_DONE'\)\) \{\s+const card = await fetchTicket\(api, now\.card\.ticket\.code\)/)
    expect(source).toContain('return goToStep(card.value)')
  })
})
