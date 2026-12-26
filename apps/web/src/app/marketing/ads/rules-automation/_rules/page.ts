/**
 * What a page brings to the list of its rules and the window of one rule: its words, its own checks and its calls. The list,
 * the modes, the archive and the way back are the same everywhere (`RulesList`, `RuleFrame`, `useRuleTasks`).
 */
import type { ReviewChange } from '@/design-system/patterns'
import type { MenuItemDef } from '@/design-system/components'
import type { BidMode, BidRuleMode, BidRuleRow } from '../bid/rules/bidRulesModel'
import type { RuleKind as MakerKind } from '../_maker/kinds'
import type { Outcome } from './ruleApi'
import type { ModeDraft } from './ruleChanges'

export interface Changed { n: number; under: string | null; bad: boolean; title: string }
/** `say`: how the two numbers are written when they are money; `by` is then in percent. */
export interface Helped { from: number; to: number; by: number; good: boolean | null; unit: '%' | ' orders'; say?: (v: number) => string }
export interface ModeStep { value: BidMode; label: string; note?: string; heldReason?: string }

export interface RulePage {
  /** The rule maker of this page; a page with rules of two kinds says which one a rule has. */
  maker: MakerKind | ((row: BidRuleRow) => MakerKind)
  /** Where this browser and the saved views keep the columns of the list; `before`: what the page before showed. */
  list: { surface: string; views: string; file: string; before: { hidden: string[]; all: string[] }; /** Is there an order between its rules? */ order: boolean; /** Shown from the start: when a rule looked last. */ last: boolean; widths?: Partial<Record<'last7' | 'effect', number>>; /** The name of the column that says if it helped, when that is not ACoS. */ helped?: string; /** More columns, hidden from the start: what the rules of this page ask for. */ more?: ReadonlyArray<{ id: string; name: string; width: number; says: (row: BidRuleRow) => string | number }>; /** Columns that say nothing about the rules of this page. */ without?: readonly string[] }
  /** Its rules can be copied in the maker, and a person who may not change one can still look at it there. */
  copies?: boolean; looks?: boolean
  /** The line under the name of the Brain (and of `row`, another one that stands above the rules); under the name of a rule. */
  brainSays: string | ((row: BidRuleRow) => string)
  says: (row: BidRuleRow) => string
  /** What each mode does. */
  modes: Readonly<Record<BidMode, string>>
  /** Why this step is closed for a rule, or why its mode cannot be picked here at all. */
  closed: (row: BidRuleRow, step: string) => string | null
  locked: (row: BidRuleRow) => string | null
  shown: (row: BidRuleRow, draft: ModeDraft) => BidRuleMode
  pick: (draft: ModeDraft, row: BidRuleRow, next: BidMode) => ModeDraft
  many: (rows: readonly BidRuleRow[]) => ModeStep[]
  /** One small line under the mode. */
  note: (row: BidRuleRow) => { text: string; why: string; less: boolean } | null
  /** What it changed in 7 days, and what that did. */
  changed: (row: BidRuleRow) => Changed
  helped: (row: BidRuleRow) => Helped | null
  helpedWhy: (row: BidRuleRow) => string
  /** The look before a new mode is saved: its lines, and the tick when a rule may do more. */
  review: (draft: ModeDraft, rows: ReadonlyMap<string, BidRuleRow>) => ReviewChange[]
  sure: (many: boolean) => string
  /** What stays when a rule goes to the archive: "Bids it changed before stay as they are". */
  stays: (one: boolean) => string
  write: {
    /** `back`: puts back what it was before. */
    mode: (row: BidRuleRow, next: BidMode) => Promise<Outcome & { back?: () => Promise<Outcome> }>
    /** `body`: the words of what ended. */
    archive: (row: BidRuleRow) => Promise<Outcome>
    unarchive: (row: BidRuleRow) => Promise<Outcome>
    /** Out of the archive again, with the mode of before. */
    restore: (row: BidRuleRow, archived: Outcome) => Promise<Outcome>
  }
}
export const makerOf = (page: Pick<RulePage, 'maker'>, row: BidRuleRow): MakerKind => (typeof page.maker === 'function' ? page.maker(row) : page.maker)
/** The ⋯ of the Brain's line belongs to the page: what the Brain does there is not the same everywhere. */
export type BrainMenu = (row: BidRuleRow, held: string | null) => MenuItemDef[]
