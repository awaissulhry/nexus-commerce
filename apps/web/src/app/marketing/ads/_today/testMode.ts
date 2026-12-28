/** Test mode is a thing of one shop: Amazon can be in it while eBay is live, and the other way round. So a page says it only of the shops it shows. Pure. */
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { listOf } from './values'

export interface TestMode { amazon: boolean; ebay: boolean }
export const testModeOf = (bar: Pick<AdsTopBar, 'channels'> | null | undefined): TestMode => ({ amazon: bar?.channels.amazon?.testMode === true, ebay: bar?.channels.ebay?.testMode === true })
/** Is the shop of this line in test mode? */
export const isInTest = (t: TestMode, channel: string): boolean => (channel.toLowerCase() === 'ebay' ? t.ebay : channel.toLowerCase() === 'amazon' && t.amazon)
/** "Amazon and eBay": the shops on the page that are in test mode; null: none of them. */
export function testWords(t: TestMode, on: { amazon: boolean; ebay: boolean }): string | null { const names = [on.amazon && t.amazon && 'Amazon', on.ebay && t.ebay && 'eBay'].filter((x): x is string => !!x); return names.length ? listOf(names) : null }
/** Everything of these lines stays in Nexus. */
export const allInTest = (t: TestMode, channels: ReadonlyArray<{ channel: string }>): boolean => channels.length > 0 && channels.every((x) => isInTest(t, x.channel))
/** Where the changes of a page go: `test`, nothing leaves Nexus; else the shops that get them, and what stays here for the others. */
export function goesTo(t: TestMode, on: { amazon: boolean; ebay: boolean }): { test: boolean; says: string; note: string | null } {
  const live = listOf([on.amazon && !t.amazon && 'Amazon', on.ebay && !t.ebay && 'eBay'].filter((x): x is string => !!x)), stays = testWords(t, on)
  return !live ? { test: true, says: 'Only a test', note: `Your changes are saved and noted here. Nothing goes to ${stays?.replace(' and ', ' or ') ?? 'the shops'}.` } : { test: false, says: `Changes go to ${live}`, note: stays && `${stays} is in test mode: what you change there stays in Nexus.` }
}
