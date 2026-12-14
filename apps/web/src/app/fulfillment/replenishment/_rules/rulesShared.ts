/**
 * ISR v2 RE-6 — what the Rules page and its tabs share. Its own file: the tabs import it, and RulesClient imports the
 * tabs, so a shared value kept in RulesClient was read before it was set (prod build: "Cannot access 'e1' before
 * initialization").
 */
import type { ReactElement, ReactNode } from 'react'
import type { RulesTab } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import type { StoredRule } from './reorderModel'

export const RULES_API = '/api/fulfillment/replenishment'
export const RULES_PATH = `${REPL_ROOT}/rules`
export const RUN_HELD = 'You can look, not change: changes need the "Run replenishment" permission.'

/** What a tab hands to the page header: its read's time and state, and its buttons. */
export interface RulesHead {
  updatedAt: number | null
  failed: boolean
  reading: boolean
  onRefresh: () => void
  buttons?: ReactNode
}

export interface RulesContext {
  tab: RulesTab
  narrow: boolean
  canRun: boolean
  heldReason: string | null
  frame: (head: RulesHead, body: ReactNode) => ReactElement
}

/** Every stored reorder setting (GET …/rules is keyset-paged by 500): one list, its token per product. */
export interface StoredRulesRead {
  data: Map<string, StoredRule> | null
  error: string | null
  loading: boolean
  lastFetchedAt: number | null
  refetch: () => void
}
