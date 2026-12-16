/**
 * Sync Control — a pin to 0 on eBay is refused while the account's out-of-stock option is OFF or unreadable (eBay would
 * END the listing): the API answers 409 with code EBAY_ZERO_REFUSED and the sentence. Every surface that runs an action
 * (listings view, products view, one product) shows that sentence in the design system's Banner, not as a failure.
 *
 * ISR v2 ST-19: the old pages are gone. The answer is read once in ../_sync/syncModel.ts `readAnswer` (used by
 * ../_sync/SyncActions.tsx `useSyncRun`), and ../_sync/SyncActions.tsx `ProblemBanner` draws it; the main page (both
 * views, ../_sync/SyncScreen.tsx) and the product page (../_sync/SyncProduct.tsx) both run actions through them.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readAnswer } from '../_sync/syncModel'

const SENTENCE = 'TEST-SKU-1 on eBay IT: Refused — eBay ends a listing pinned at 0 … Nothing was changed.'

describe('the eBay pin-to-0 refusal', () => {
  it('is read from the 409 by its code, never from status or words alone', () => {
    expect(readAnswer('ZERO_PIN', 409, { error: SENTENCE, code: 'EBAY_ZERO_REFUSED', refused: [] })).toEqual({ kind: 'ebayZero', sentence: SENTENCE })
    // The Amazon EU 409 is its own answer (one confirm, then a resend), never the eBay refusal.
    expect(readAnswer('ZERO_PIN', 409, { error: 'Amazon keeps ONE quantity …', euExpandRequired: true }).kind).toBe('euExpand')
    // The same words with another status, or the 409 without the code, are not the refusal.
    expect(readAnswer('ZERO_PIN', 400, { error: SENTENCE, code: 'EBAY_ZERO_REFUSED' }).kind).not.toBe('ebayZero')
    expect(readAnswer('ZERO_PIN', 409, { error: SENTENCE }).kind).not.toBe('ebayZero')
    expect(readAnswer('ZERO_PIN', 409, null).kind).not.toBe('ebayZero')
  })

  it('is shown in a danger Banner on every surface that runs an action', () => {
    const read = (file: string) => readFileSync(path.join(__dirname, file), 'utf8')
    const actions = read('../_sync/SyncActions.tsx')
    expect(actions).toMatch(/readAnswer\(/)
    expect(actions).toMatch(/case 'ebayZero':\s*return <Banner tone="danger" title="Not changed — eBay would end these listings"/)
    // The listings view, the products view (one page, one run) and one product all run through useSyncRun + ProblemBanner.
    for (const file of ['../_sync/SyncScreen.tsx', '../_sync/SyncProduct.tsx']) {
      const source = read(file)
      expect(source.match(/= useSyncRun\(/g)?.length, file).toBe(1)
      expect(source, file).toMatch(/<ProblemBanner problem=\{problem\}/)
    }
  })
})
