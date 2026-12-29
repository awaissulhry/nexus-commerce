/**
 * Bids an hourly plan left low on a running campaign, with no plan holding them any more. Nexus never raises the bids of a
 * running campaign by itself: a person gives each one back (`GET /advertising/rank-release/enabled-orphans`,
 * `POST …/:campaignId/release`).
 */
export interface LiveOrphan {
  campaignId: string; name: string; marketplace: string | null
  /** Why it stands here, in words, as the API says it. */
  reasons: string[]
  floor: { by: string | null; byWords: string; since: string; floorCents?: number | null } | null
  adGroups: number; targets: number
  bids: Array<{ kind: 'ad-group' | 'target'; id: string; label: string; adGroup: string; /** Absent: this person may not see the money of the ads. */ currentCents?: number; backCents?: number }>
}
export interface LiveOrphanList {
  campaigns: number; bids: number
  /** Why a give-back would wait now (Nexus stopped, the hourly plans switched off); null = at once. */
  waitWhy: string | null
  items: LiveOrphan[]
}
export interface LiveOrphanRelease { campaignId: string; name: string; outcome: 'restored' | 'nothing' | 'kept-by-others' | 'failed' | 'deferred'; writes: number; deferredWhy: string | null }
