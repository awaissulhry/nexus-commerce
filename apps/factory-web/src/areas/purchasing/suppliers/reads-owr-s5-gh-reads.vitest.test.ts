import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s5-gh-reads (glitch hunt, BASE page sweep P3; BUILD-A owr-a-gh10's shape): a page never asks a read its person may not make.
 * The supplier list's documents summary and the supplier record's profile and documents read parties.view; a planner opens both
 * pages: the held words come at once, no 403. (The production customer filter's part landed first as BUILD-A's owr-a-gh11.) Made-up data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s5-gh-reads — no supplier read the person may not make', () => {
  it('the documents summary, the profile and the documents only with parties.view', () => {
    const list = read('./list/use-documents.ts')
    expect(list).toContain("const mayViewParties = session.permissions.includes('parties.view')")
    expect(list).toContain("if (!mayViewParties) return setSummary(failedRead('problem.forbidden'))")
    const record = read('./depth/use-depth.ts')
    expect(record).toContain("const mayViewParties = session.permissions.includes('parties.view')")
    expect(record).toMatch(/loadProfile = useCallback\(\(\) => \(mayViewParties \? readOne/)
    expect(record).toMatch(/loadVault = useCallback\(\(\) => \(mayViewParties \? readOne/)
  })
})
