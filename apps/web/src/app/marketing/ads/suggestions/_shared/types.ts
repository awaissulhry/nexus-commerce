/** A question of a rule as `GET /advertising/suggestions` gives it: the page of one campaign lists its own with it. */

/** Its numbers. No row for it: null, never 0. */
export interface SuggestionMetrics {
  windowDays: number
  impressions: number; clicks: number; spendCents: number; salesCents: number; orders: number
  acos: number | null; roas: number | null; ctr: number | null; cvr: number | null; cpcCents: number | null
}

/** A recommendation's numbers (the engine's `metrics`). Every field is individually nullable: the builders fill what they read. */
export interface RecMetrics {
  impressions?: number; clicks?: number; ctr?: number | null
  spendCents?: number; salesCents?: number; orders?: number
  acos?: number | null; roas?: number | null; cvr?: number | null
}

/** Resolved deep-link for a suggestion's source entity (server-side S.1). */
export interface SuggestionSource {
  href: string | null
  label: string
  campaignId?: string
  campaignName?: string
  adGroupId?: string
  adGroupName?: string
  keyword?: string
  matchType?: string
  marketplace?: string | null
}

export interface SuggestionCurrent {
  bidCents?: number | null
  dailyBudgetEur?: number | null
  targetAcosPct?: number | null
  entityStatus?: string | null
  /** SGX — the placement lane's current bid modifier (%); 0 is a real reading, null unresolved */
  placementPct?: number | null
}
export interface SuggestionSuggested {
  bidCents?: number | null
  /** SGX — the top of a starting-bid RANGE when a harvest's destinations disagree on the bid */
  bidCentsMax?: number | null
  budgetEur?: number | null
  /** SGX — the projected placement bid modifier (%) */
  placementPct?: number | null
  destinations?: Array<{ campaignName: string | null; adProduct?: string | null; adGroupName: string | null; matchType: string; bidCents: number | null; note?: string }>
}

export interface Suggestion {
  id: string; ruleId: string; ruleName: string | null; ruleCriteria?: string | null
  /** SGX — the window `ruleCriteria` is measured over ("Last 7 Days, ending 7 days ago (14 for Sponsored Brands and Display)" — 6c).
   *  Without it the Reason reads as contradicting the metric columns, which are trailing 30 days. */
  ruleWindow?: string | null
  /** SG.2d — the ACoS threshold written into the producing rule, for the adaptive dot */
  ruleAcosPct?: number | null
  trigger: string | null; marketplace: string | null
  entityType: string; entityId: string; entityName: string | null
  proposedAction: { type?: string; wouldChange?: string; placement?: string; op?: string; value?: number; wouldGraduate?: number; wouldNegate?: number; scope?: string; matchType?: string }
  status: string; createdAt: string
  /** The content of the card in one word: it goes back with a yes (`_shared/shown.ts`). */
  stamp?: string | null
  /** SG.0 — the type-tab family, computed by the server's one map. */
  family: string
  source?: SuggestionSource
  /** SG.2 — decision data, attached server-side (attachDecisionData). */
  metrics?: SuggestionMetrics | null
  current?: SuggestionCurrent
  suggested?: SuggestionSuggested
  /** SG.2f — market search volume (Brand Analytics, newest period); null = not covered */
  volume?: number | null
  /** The same reading under the wave's contract name (2026-10-10); read only when `volume` is absent. */
  searchVolume?: number | null
  /** Free visibility numbers (2026-10-10) — the Brand Analytics WEEK the volume covers (its start, YYYY-MM-DD); null = no weekly reading */
  searchVolumeWeekStart?: string | null
  /** SG.2f — the rule's performance window, from the engine's own table */
  lookback?: { label: string; why: string } | null
  /** SG.0 — the newest evaluation that still proposes this change */
  lastSeenAt?: string
  /** SG.3 — the write's actual fate (applied rows only): an apply returns at ENQUEUE */
  delivery?: { state: 'delivered' | 'pending' | 'refused' | 'failed' | 'unknown'; detail: string | null } | null
  /** SG.3 — the Change-Log handle the rollback service is keyed on; null = none offered */
  undo?: { actionLogId: string; rolledBack: boolean } | null
  /** 🔴 SGX — what an applied row ACTUALLY changed, from the stored proposal + the handler's own
   *  written value. The Applied tab used to render `current`/`suggested`, which are recomputed
   *  against TODAY — a change that never happened, printed beside a green Delivered chip. */
  appliedChange?: { from: string | null; to: string; note: string | null } | null
}
