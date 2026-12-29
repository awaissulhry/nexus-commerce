'use client'

/**
 * What happened to each eBay listing after a send. Every listing has its own row with its item number, its result and
 * every message; nothing is folded away into "done". A listing whose text on eBay is not the text that was sent
 * ("PARITY MISMATCH") is red.
 */
import { Banner } from '@/design-system/components/Banner'
import { Pill } from '@/design-system/primitives/Pill'

import { sayWarning } from './words'
import type { PushListingResult, PushResult } from './types'
import styles from './description-studio.module.css'

type Outcome = PushListingResult['outcome']
export const OUTCOME_WORDS: Record<Outcome, { label: string; tone: 'success' | 'info' | 'warning' | 'danger' }> = {
  revised: { label: 'Changed on eBay', tone: 'success' },
  'dry-run': { label: 'Not sent (test mode)', tone: 'info' },
  'inventory-managed': { label: 'Needs a full publish', tone: 'warning' },
  'skipped-empty-body': { label: 'Skipped: no description text', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
}
const mismatch = (warning: string) => warning.includes('PARITY MISMATCH')
export const hasMismatch = (listing: Pick<PushListingResult, 'warnings'>): boolean => listing.warnings.some(mismatch)
const listingsWord = (n: number) => `${n} ${n === 1 ? 'listing' : 'listings'}`

/** `3 changed · 1 needs a full publish · 1 failed`: only the results there are. Pure. */
export function pushSummary(listings: readonly PushListingResult[]): string {
  const count = (o: Outcome) => listings.filter((l) => l.outcome === o).length
  const parts: Array<[number, string]> = [
    [count('revised'), 'changed'], [count('inventory-managed'), 'to publish in full'], [count('skipped-empty-body'), 'skipped (no text)'],
    [count('dry-run'), 'not sent (test mode)'], [count('failed'), 'failed'], [listings.filter(hasMismatch).length, 'not the same on eBay'],
  ]
  return parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`).join(' · ') || 'No listing was changed'
}

export function PushResults({ res, themeName, at }: { res: PushResult; themeName: string; at: string }) {
  const { listings, products } = res
  const count = (o: Outcome) => listings.filter((l) => l.outcome === o).length
  const revised = count('revised')
  const failed = count('failed')
  const full = count('inventory-managed')
  const mismatches = listings.filter(hasMismatch).length
  const issues = products.filter((p) => p.error || p.warnings.length > 0 || p.themePersisted === false)
  const productErrors = products.filter((p) => p.error).length
  const warned = listings.reduce((n, l) => n + l.warnings.length, 0)
  const fullFamilies = [...new Set(listings.filter((l) => l.outcome === 'inventory-managed').map((l) => l.parentSku))]
  const summary = `${pushSummary(listings)}.`

  return (
    <div className={styles.results} data-testid="description-push-results">
      {failed + mismatches + productErrors > 0
        ? <Banner tone="danger" title="Some descriptions need you">{summary} Read the rows below.</Banner>
        : listings.length > 0 && revised === listings.length && warned === 0 && issues.length === 0
          ? <Banner tone="success" title={`${listingsWord(revised)} changed on eBay`}>Nexus read each one back and it is the text that was sent.</Banner>
          : listings.length > 0 && count('dry-run') === listings.length
            ? <Banner tone="info" title="Nothing was sent: test mode">Sending to eBay is switched off in Nexus.</Banner>
            : <Banner tone="warning" title={listings.length === 0 ? 'No listing was found on eBay' : 'Not every listing was changed'}>{listings.length === 0 ? 'Nothing was sent.' : summary}</Banner>}
      <p className={styles.muted}>Sent on {at} · theme {themeName} · {res.marketplace}</p>

      {/* Neither a success nor a fault: eBay refuses a change of the text alone on these listings. */}
      {fullFamilies.length > 0 && (
        <Banner tone="warning" title={`${listingsWord(full)} to publish in full: ${fullFamilies.join(', ')}`}>
          eBay does not take a change of the description alone for {full === 1 ? 'this listing' : 'these listings'}. Nothing was sent. Publish the product: a full publish sends the title, details, photos and variants too.
        </Banner>
      )}

      {issues.map((p) => (
        <Banner key={p.productId} tone={p.error ? 'danger' : 'warning'} title={`${p.parentSku ?? p.productId} · ${listingsWord(p.listings)}`}>
          {p.error && <p>{p.error}</p>}
          {p.themePersisted === false && <p>The theme was not saved on this product.</p>}
          {p.warnings.map((w) => <p key={w}>{sayWarning(w)}</p>)}
        </Banner>
      ))}

      <ul className={styles.resultList}>
        {listings.map((l) => (
          <li key={l.itemId} className={styles.result}>
            <div className={styles.resultHead}>
              <Pill tone={OUTCOME_WORDS[l.outcome].tone}>{OUTCOME_WORDS[l.outcome].label}</Pill>
              <strong className={styles.mono}>{l.itemId}</strong>
              <span className={styles.muted}>{[l.parentSku, l.lane === 'inventory' ? 'inventory listing' : 'classic listing',
                l.themed ? `theme ${l.themeName ?? 'used'}` : l.outcome === 'inventory-managed' ? null : 'text without a theme',
                l.bodySource ? (l.bodySource === 'membership' ? 'its own text' : 'the text of the main product') : null].filter(Boolean).join(' · ')}</span>
            </div>
            {l.message && <p className={l.outcome === 'failed' ? styles.danger : styles.muted}>{l.message}</p>}
            {l.warnings.map((w) => <p key={w} className={mismatch(w) ? styles.danger : styles.muted}>{sayWarning(w)}</p>)}
          </li>
        ))}
      </ul>
    </div>
  )
}
