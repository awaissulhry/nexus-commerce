/**
 * The four numbers above both views, one number for one word: what waits, the rules that work alone, the bid changes of the
 * week, the bids two of them want. What is not read says "–", never 0, and never the number of the filter before. Pure.
 */
import type { Metric } from '@/design-system/components'
import type { BidRuleRow } from './rules/bidRulesModel'
import type { Clashes } from '../_rules/OrderWindow'
import { modesSaid } from '../_rules/ruleLines'

/** What the rules and the Brain changed in 7 days: up, down, and how many each day (oldest first). */
export interface Week { up: number; down: number; byDay: number[] }
export type ClashAnswer = Clashes & { week?: Week }
export interface TileActs { waiting: () => void; alone: () => void; changed: () => void; order: () => void }

export function bidTiles({ rules, rulesError = null, clash, clashError, onlyEbay, aloneOn, changedOn, acts }: {
  /** The rules of the choice without the Brain and the archived ones; null: not read (yet). */
  rules: ReadonlyArray<Pick<BidRuleRow, 'id' | 'waiting' | 'mode'>> | null
  /** Why the rules could not be read: then there is no number, and it is not "nothing waits". */
  rulesError?: string | null
  /** null: not read for the choice of now. */
  clash: ClashAnswer | null; clashError: string | null
  /** eBay alone: nobody counts its changes and clashes, so the two are not drawn. */
  onlyEbay: boolean; aloneOn: boolean; changedOn: boolean; acts: TileActs
}): Metric[] {
  const waiting = (rules ?? []).reduce((n, r) => n + r.waiting, 0), alone = (rules ?? []).filter((r) => r.mode.set === 'AUTO').length, week = clash?.week ?? null, moved = week ? week.up + week.down : null, unread = clashError ? 'Could not be read' : 'Not read yet', noRules = rulesError ? 'Could not be read' : 'Not read yet'
  return [
    { label: 'Waiting for you', value: rules ? waiting : '–', accent: 'var(--nds-warning)', hint: !rules ? noRules : waiting ? 'Look and say yes or no' : 'Nothing waits', ...(waiting ? { onClick: acts.waiting } : {}) },
    { label: 'Rules that work alone', value: rules ? `${alone} of ${rules.length}` : '–', accent: 'var(--nds-success)', hint: rules ? modesSaid(rules as BidRuleRow[]) || (rules.length ? 'All of them' : 'No rule yet') : noRules, active: aloneOn, onClick: acts.alone },
    ...(onlyEbay ? [] : [
      { label: 'Bid changes, 7 days', value: moved ?? '–', accent: 'var(--nds-primary)', hint: week ? `${week.down} down, ${week.up} up` : unread, ...(week && moved ? { trend: { values: week.byDay, label: 'Bids changed each day' } } : {}), active: changedOn, onClick: acts.changed },
      { label: 'Two want the same bid', value: clash ? clash.total : '–', accent: clash?.total ? 'var(--nds-danger)' : 'var(--nds-border-strong)', hint: clash ? (clash.total ? 'Between rules, the upper one wins' : 'Nobody in 7 days') : unread, onClick: acts.order },
    ]),
  ]
}
