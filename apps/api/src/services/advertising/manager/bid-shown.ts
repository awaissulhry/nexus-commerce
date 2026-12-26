/**
 * The one place where the Ad Manager's lists learn what a row's NORMAL bid is. The answer itself is `normal-bid.ts`, the
 * same for every engine, export and screen; nothing here decides it. That a stop is over and its bids are still on their way
 * back is not the bid's to say: `low.goingBack` on the line does (below.ts, campaigns.ts).
 */
import type { AdsManagerBid } from '@nexus/shared/ads-manager'
import { normalBidSql, shownBid } from '../normal-bid.js'

/** A keyword or target. */
export const keywordBid = (t: { bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }): AdsManagerBid => shownBid(t)
/** The bid a new keyword of the ad group starts with. */
export const groupBid = (g: { defaultBidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }): AdsManagerBid =>
  shownBid({ bidCents: g.defaultBidCents, suppressedFromBidCents: g.suppressedFromBidCents, baseBidFromCents: g.baseBidFromCents })

export const keywordBidSql = (alias: string): string => normalBidSql(alias)
export const groupBidSql = (alias: string): string => normalBidSql(alias).replace('"bidCents"', '"defaultBidCents"')
