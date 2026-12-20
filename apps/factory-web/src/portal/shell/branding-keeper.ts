import type { PublicBranding } from '@nexus/factory-domain/branding/contracts'

/**
 * PR-15 (the video copy's api.log, 2026-12-20: `GET /branding/public/:companyId` answered 429, 31 reads in one minute from one
 * address). The portal read its company's branding in every server render of a portal page: the frame's own and every page's tab
 * title (`generateMetadata`), which Next also renders for each portal link in view when it prefetches it, so one page load read it
 * up to 20 times. Now only the frame asks (server.ts loadPortalBranding), through this keeper: one read per company for everyone
 * this web serves, kept as long as the API's answer says (PUBLIC_BRANDING_MAX_AGE_SECONDS), so a saved change shows within it.
 *
 *  - reads that arrive together share the one read in flight;
 *  - a read that fails keeps the last good branding (none: null, the frame draws the company's name in text and the standard
 *    colours); nothing failed is kept, so the next page load asks again;
 *  - at most `maxCompanies` companies are kept, the oldest goes first.
 *
 * Public data only (what the portal's sign-in page shows anyone): one person's read may serve another.
 */

export interface BrandingKeeper {
  /** The company's branding: kept, or read now with `read`. Never throws. */
  get(companyId: string, read: () => Promise<PublicBranding>): Promise<PublicBranding | null>
}

export interface BrandingKeeperOptions {
  readonly maxAgeMs: number
  readonly now?: () => number
  readonly maxCompanies?: number
}

interface Kept {
  value: PublicBranding | null
  freshUntil: number
  reading: Promise<PublicBranding | null> | null
}

export function brandingKeeper(options: BrandingKeeperOptions): BrandingKeeper {
  const now = options.now ?? (() => Date.now())
  const maxCompanies = options.maxCompanies ?? 200
  const kept = new Map<string, Kept>()
  return {
    get(companyId, read) {
      let entry = kept.get(companyId)
      if (entry?.value && now() < entry.freshUntil) return Promise.resolve(entry.value)
      if (entry?.reading) return entry.reading
      if (!entry) {
        if (kept.size >= maxCompanies) {
          const oldest = kept.keys().next()
          if (!oldest.done) kept.delete(oldest.value)
        }
        entry = { value: null, freshUntil: 0, reading: null }
        kept.set(companyId, entry)
      }
      const own = entry
      own.reading = Promise.resolve()
        .then(read)
        .then(
          (value) => {
            own.value = value
            own.freshUntil = now() + options.maxAgeMs
            return value
          },
          () => own.value,
        )
        .finally(() => {
          own.reading = null
        })
      return own.reading
    },
  }
}
