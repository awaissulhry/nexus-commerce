import type { SupplyLevel, SupplyPage, SupplyWhich } from '@nexus/shared/supply-status'

import type { SupplyDotState, SupplyNodeState, SupplyStage } from './supplyModel'

/**
 * The supply parts' words (FBA v3 board X01). English by default; a host passes the words it translates. The level
 * words are the ONE ladder (`SUPPLY_LEVEL_WORDS` in `@nexus/shared/supply-status`); they are repeated here only so a
 * host can translate them.
 */
export interface SupplyLabels {
  levels: Record<SupplyLevel, string>
  /** The where tag: the word and its title. */
  where: Record<SupplyWhich, string>
  whereTitle: Record<SupplyWhich, string>
  /** The page that acts, as the cell names it ("Inbound"). */
  pages: Record<SupplyPage, string>
  /** The five pipeline stages, left to right. */
  stages: Record<SupplyStage, string>
  /** A dot's state in words ("PO: nothing"). */
  dots: Record<SupplyDotState, string>
  /** The pipeline image's name prefix: "Pipeline: PO nothing, …". */
  pipeline: string
  /** A card node's state, for a screen reader. */
  nodeStates: Record<SupplyNodeState, string>
  /** "Acts in Inbound" (the link's title). */
  actsIn: (page: string) => string
  /** "opens Inbound" (the end of the cell link's name). */
  opens: (page: string) => string
  /** The M card. */
  title: string
  story: string
  own: string
  amazon: string
  sellable0: string
  noSales: string
  aDay: (speed: string) => string
  notSoldOnFba: string
  fbaNotRead: string
  /** Node names. */
  suggestion: string
  po: string
  inbound: string
  inStock: string
  proposal: string
  plan: string
  shipped: string
  atAmazon: string
  /** Node words. */
  noneNeeded: string
  reorderNeeded: string
  noneOpen: string
  inPo: (po: string) => string
  draft: (units: number) => string
  onOrder: (units: number) => string
  lands: (day: string) => string
  late: (days: number) => string
  units: (units: number) => string
  capped: string
  toSend: (units: number) => string
  inPlan: (units: number) => string
  inDraft: (units: number) => string
  onTheWay: (units: number) => string
  openPo: string
  openInbound: string
  openProposal: string
  /** The next step box. */
  wait: string
  nothingToDo: string
  watching: string
  openIn: (page: string) => string
  /** The ads line (read only). */
  adsLowered: (since: string | null) => string
  adsNormal: string
  /** The ladder bar. */
  ladderTitle: string
  ladderNoun: string
  ladderHeld: string
  ladderOut: (n: number, pct: number) => string
  ladderAtRisk: (n: number) => string
  loading: string
  /** The story timeline: the tag on an event that arrived by the live refresh. */
  storyNew: string
}

export const SUPPLY_LABELS: SupplyLabels = {
  levels: { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', OK: 'OK', OVER: 'Over' },
  where: { OWN: 'Own', FBA: 'FBA', BOTH: 'Both' },
  whereTitle: { OWN: 'Our own warehouses', FBA: 'At Amazon (FBA)', BOTH: 'Own warehouses AND Amazon' },
  pages: { replenishment: 'Replenishment', inbound: 'Inbound', stock: 'Stock', outbound: 'Outbound' },
  stages: { po: 'PO', inbound: 'Inbound', own: 'Own stock', send: 'FBA send', amazon: 'At Amazon' },
  dots: { none: 'nothing', has: 'has units', late: 'late', out: 'out', crit: 'critical', low: 'low', ok: 'ok', over: 'over', unknown: 'not known' },
  pipeline: 'Pipeline',
  nodeStates: { done: 'done', now: 'under way', todo: 'not started', late: 'needs a look', bad: 'problem' },
  actsIn: (page) => `Acts in ${page}`,
  opens: (page) => `opens ${page}`,
  title: 'Supply status',
  story: 'Supply story',
  own: 'Own',
  amazon: 'Amazon',
  sellable0: '0 sellable',
  noSales: 'no sales',
  aDay: (speed) => `${speed} a day`,
  notSoldOnFba: 'not sold on FBA',
  fbaNotRead: 'Amazon stock not read',
  suggestion: 'Suggestion',
  po: 'PO',
  inbound: 'Inbound',
  inStock: 'In stock',
  proposal: 'Proposal',
  plan: 'Plan',
  shipped: 'Shipped',
  atAmazon: 'At Amazon',
  noneNeeded: 'none needed',
  reorderNeeded: 'reorder needed',
  noneOpen: 'none open',
  inPo: (po) => `in ${po}`,
  draft: (units) => `draft · ${units} u`,
  onOrder: (units) => `${units} on order`,
  lands: (day) => `lands ${day}`,
  late: (days) => `${days} d late`,
  units: (units) => `${units} u`,
  capped: 'capped: own stock',
  toSend: (units) => `${units} to send`,
  inPlan: (units) => `${units} in plan`,
  inDraft: (units) => `${units} in a draft`,
  onTheWay: (units) => `${units} on the way`,
  openPo: 'Open PO',
  openInbound: 'Open in Inbound',
  openProposal: 'Open proposal',
  wait: 'Wait',
  nothingToDo: 'Nothing to do.',
  watching: 'Nexus watches it; an alert comes only if the level changes.',
  openIn: (page) => `Open in ${page}`,
  adsLowered: (since) => `Ads · bids one step down${since ? ` since ${since}` : ''} (stock low). They go back by themselves when the status is OK. Read only here.`,
  adsNormal: 'Ads · normal bids',
  ladderTitle: 'Supply status',
  ladderNoun: 'SKUs',
  ladderHeld: 'No SKUs here',
  ladderOut: (n, pct) => `${n} out (${pct} %)`,
  ladderAtRisk: (n) => `${n} critical or out`,
  loading: 'Reading the supply status…',
  storyNew: 'New',
}
