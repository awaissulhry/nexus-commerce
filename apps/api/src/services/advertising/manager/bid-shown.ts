/**
 * The one place where the Ad Manager's lists learn what a row's NORMAL bid is. The answer itself is `normal-bid.ts`, the
 * same for every engine, export and screen; nothing here decides it. That a stop is over and its bids are still on their way
 * back is not the bid's to say: `low.goingBack` on the line does (below.ts, campaigns.ts).
 */
import type { AdsManagerBid } from '@nexus/shared/ads-manager'
import { isStopped, normalBidSql, shownBid, type StopMark } from '../normal-bid.js'

/** A person's higher bid waits for the end of these stops (ads-mutation.service.ts goesToMemory); a bid that is held low says so already. */
const withStops = (bid: AdsManagerBid, stops: readonly StopMark[]): AdsManagerBid => (bid.lowNowCents == null && stops.some(isStopped) ? { ...bid, waits: true } : bid)
/** A keyword or target. `stops`: the marks above it; none for a campaign that the Brain runs. */
export const keywordBid = (t: { bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }, stops: readonly StopMark[] = []): AdsManagerBid => withStops(shownBid(t), stops)
/** The bid a new keyword of the ad group starts with. */
export const groupBid = (g: { defaultBidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }, stops: readonly StopMark[] = []): AdsManagerBid =>
  withStops(shownBid({ bidCents: g.defaultBidCents, suppressedFromBidCents: g.suppressedFromBidCents, baseBidFromCents: g.baseBidFromCents }), stops)

export const keywordBidSql = (alias: string): string => normalBidSql(alias)
export const groupBidSql = (alias: string): string => normalBidSql(alias).replace('"bidCents"', '"defaultBidCents"')
