'use client'

/** Two small windows: what is in trouble (one line, one button each), and which kind of rule to make. */
import { ArrowRight, CalendarClock, CheckCircle2, Clock, HandCoins, LayoutGrid, Radar, ShieldBan, Sparkles, Sprout, Tags, Target, TrendingUp, type LucideIcon } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { listOf } from '../../../_today/values'
import { Line } from './HelperWindow'
import type { TroubleLine } from './looks'
import { ADS } from './model'

export function TroubleWindow({ lines, unread, reading, again, onHelper, onNobody, onClose }: { lines: readonly TroubleLine[]; /** Parts that could not be read. */ unread: readonly string[]; reading: boolean; again: () => void; onHelper: (id: string) => void; onNobody: () => void; onClose: () => void }) {
  const serious = lines.filter((l) => l.serious), rest = lines.filter((l) => !l.serious)
  const line = (l: TroubleLine, tag: boolean) => <Line key={l.id} title={<>{tag && <><Tag tone="danger">Needs you</Tag> </>}{l.title}</>} sub={l.says || undefined}>{l.helper ? <Button size="sm" variant={tag ? 'primary' : 'secondary'} onClick={() => onHelper(l.helper!)}>{l.button}</Button> : l.href === '#nobody' ? <Button size="sm" onClick={onNobody}>{l.button}</Button> : <Button size="sm" variant={tag ? 'primary' : 'secondary'} asChild><AdsLink href={l.href!}>{l.button}</AdsLink></Button>}</Line>
  return (
    <Modal open sheet onClose={onClose} size="lg" title="Trouble" subtitle={reading ? 'Reading…' : lines.length ? `${serious.length || 'Nothing'} ${serious.length > 1 ? 'need' : 'needs'} you, ${rest.length} ${rest.length === 1 ? 'is' : 'are'} good to know.` : unread.length ? 'Not all of it was read.' : 'Nothing is wrong.'}
      footer={<><Button variant="link" asChild><AdsLink href={`${ADS}/health`}>All alerts of your ads</AdsLink></Button><span className="grow" /><Button onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">
        {unread.length > 0 && <NotRead what={listOf(unread)} onRetry={again}>This does not mean that all is fine.</NotRead>}
        {reading ? <ReadingLines rows={4} label="what is in trouble" /> : <>
          {serious.length > 0 && <div className="ads-cr-prob" data-tone="danger">{serious.map((l) => line(l, true))}</div>}
          {rest.length > 0 && <div className="ads-cr-prob"><h4>Good to know</h4>{rest.map((l) => line(l, false))}</div>}
          {!lines.length && !unread.length && <p className="ads-check ok"><CheckCircle2 size={15} aria-hidden /><span>Your helpers work, and the shop took their changes.</span></p>}</>}
      </div>
    </Modal>
  )
}

const RULES = `${ADS}/rules-automation`
export const MAKERS: ReadonlyArray<readonly [LucideIcon, string, string, string]> = [
  [Target, 'Bids', 'Lower what is too expensive, raise what sells', `${RULES}/bid/new-bid`], [HandCoins, 'Budgets', 'More money for campaigns that sell', `${RULES}/budget/new-budget`], [LayoutGrid, 'Placements', 'Pay more for the places that sell', `${RULES}/placement/new-placement`],
  [Sprout, 'Keyword harvest', 'A search that sold becomes a keyword', `${RULES}/keyword-harvest/new-keyword-harvesting`], [ShieldBan, 'Negative targeting', 'Block searches that only cost money', `${RULES}/negative-targeting/new-negative-targeting`], [Radar, 'Share of searches', 'Bid more where buyers do not see you', `${RULES}/keyword-tracker/new-sov`],
  [TrendingUp, 'Searches a week', 'Follow the season of a word', `${RULES}/keyword-tracker/new-keyword-tracker`], [Clock, 'Hourly bid plan', 'Push in good hours, rest at night', `${RULES}/dayparting/new`], [CalendarClock, 'Budget schedule', 'Another budget on some days or hours', `${RULES}/budget/new-schedule`],
  [Tags, 'eBay', 'Rates and bids of your eBay ads', `${ADS}/ebay/automation/rules/new`],
]
/** `onlyEbay`: the kinds of Amazon are left out while it is not chosen. */
export function NewWindow({ onlyEbay = false, onClose }: { onlyEbay?: boolean; onClose: () => void }) {
  return (
    <Modal open sheet onClose={onClose} size="xl" title="What should Nexus do for you?" subtitle="Press one. You see the whole rule before it is saved." footer={<>{!onlyEbay && <Button variant="link" asChild><AdsLink href={`${ADS}/ai-advertising/new-goal`}><Sparkles size={13} aria-hidden /> No rule, only a goal</AdsLink></Button>}<span className="grow" /><Button onClick={onClose}>Cancel</Button></>}>
      <div className="ads-cr-kinds">{MAKERS.filter(([, name]) => !onlyEbay || name === 'eBay').map(([Icon, title, says, href]) => <AdsLink key={href} href={href}><span className="ic"><Icon size={17} aria-hidden /></span><span className="w"><b>{title}</b><em>{says}</em></span><ArrowRight size={14} aria-hidden className="ar" /></AdsLink>)}</div>
    </Modal>
  )
}
