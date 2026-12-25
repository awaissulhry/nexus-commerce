/** The rules that stop waste, as `/api/advertising/waste/rules/*` answers them (`apps/api/src/services/advertising/waste-rules`; the code is the contract). Money is in cents, and is not there for a person who may not see it. */
import type { BidRuleMode, Ref, RefCounts, RefSet } from '../../bid/rules/bidRulesModel'

export type WasteKind = 'PAUSE_KEYWORD' | 'NEGATE_TERM'
export type WasteSource = 'rule' | 'brain' | 'harvest'

/** A stop-waste rule's test (null for a rule made elsewhere: its trigger's own window). `spendFloorCents` is money. */
export interface WasteTest { kind: WasteKind; windowDays: number; minClicks: number; cpaMultiple: number; spendFloorCents?: number }

export interface WasteRuleRow {
  id: string
  kind: WasteKind
  source: WasteSource
  /** The Brain and Harvest rows: shown, never changed here (their own pages own them). */
  readOnly: boolean
  name: string
  sentence: string
  market: string | null
  mode: BidRuleMode
  test: WasteTest | null
  /** What it applies to (the evaluator's matcher): its campaigns, their portfolios, its ONE ad group when it names one. */
  scope: RefSet & { all: boolean; product: Ref | null; adGroup: Ref | null; counts: RefCounts }
  changed7d: RefSet & { paused: number; negated: number; counts?: RefCounts }
  last7d: { runs: number; asks: number; applied: number; written: number; refused: number; askedByCaps: number }
  waiting: number
  lastRunAt: string | null
  nextRunAt: string | null
  firstRunAt?: string | null
  thenRunAt?: string | null
  schedule?: string | null
  archived: boolean
}

export interface WasteRulesTotals {
  rules: number; on: number; acting: number; auto: number; asking: number; held: number; waiting: number
  paused7d: number; negated7d: number; archived: number; otherMarkets: number
}

export interface WasteRulesAnswer { channel: string; market: string | null; rules: WasteRuleRow[]; totals: WasteRulesTotals; note: string | null }


/** What an archive ended: questions, inputs of the Brain, changes that waited. */
export interface ArchiveAnswer { already?: boolean; expiredAsks?: number; cancelledWrites?: number }

export type WasteChangeAction = 'paused' | 'turned_on' | 'negated' | 'removed'
export interface WasteRuleChange {
  id: string
  at: string
  action: WasteChangeAction
  target: Ref | null
  adGroup: Ref | null
  campaign: Ref | null
  portfolio: Ref | null
  match: string | null
  level: string | null
  from: string | null
  to: string | null
  who: { kind: 'rule' | 'brain' | 'harvest' | 'person'; id: string | null; name: string }
  delivery: string | null
  changeId: string | null
  undoBlocked: string | null
}
export interface WasteHistory { id: string; name: string; days: number; changes: WasteRuleChange[] }

export interface PreviewItem {
  row: Ref
  campaign: Ref | null
  adGroup: Ref | null
  action: string
  /** The test in words (no amount in it). */
  why: string
  /** It would act alone (Auto, inside the caps); false: it would ask. */
  alone: boolean
  /** Why it would ask instead of acting alone. */
  asks: string | null
}
export interface WastePreview {
  ruleId: string | null
  saved: boolean
  sentence: string
  engine: string
  windowDays: number | null
  wouldChange: number
  wouldAsk: number
  sample: PreviewItem[]
  refused: Array<{ row: Ref; why: string }>
  note: string | null
}
