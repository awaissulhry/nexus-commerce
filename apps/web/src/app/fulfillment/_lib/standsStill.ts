/**
 * Why a parcel stands still, in words. It WAITS until a time (the buyer was asked, or somebody holds it; Release
 * ends it earlier), or a CANCEL of its order is asked at the channel: that has no end time (`until` null) and no Release,
 * only the channel's answer, or a person who looked there, ends it. Or a person BLOCKED the buyer: no end time, until a person
 * says "Ship anyway" or cancels. Pure: the tests import it.
 */
import { whenInSentence, type WhenOptions } from './whenWords'

export interface StandsStill { until: string | null; reason: string; /** The buyer is blocked: "Ship anyway" ends it. */ blocked?: boolean }

const bare = (words: string) => words.trim().replace(/[.!?]+$/, '')
/** "Waits until Fri 10:00: we asked the buyer" · "Stands still: a cancel of this order is asked at the channel". */
export const standsLine = (wait: StandsStill, opts?: WhenOptions): string =>
  wait.until ? `Waits until ${whenInSentence(wait.until, opts)}: ${wait.reason}` : `Stands still: ${bare(wait.reason)}`
/** The reason beside a grey label button. */
export const standsHeld = (wait: StandsStill): string =>
  wait.until ? `The parcel waits until ${whenInSentence(wait.until)}: ${bare(wait.reason)}. Open the order to release it` : `Do not ship it. ${bare(wait.reason)}`
