'use client'

/**
 * The rules of a money page: their list, the window of one, what waits for a yes, and what a person changes about them. The
 * list and the windows are the shared ones (`_rules/`); this joins them with the reads of the page and its address.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { EmptyState } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import type { BidMode, BidRuleRow } from '../bid/rules/bidRulesModel'
import { listHref, makerHref } from '../_maker/kinds'
import type { AskLine } from '../_rules/asks'
import { AskWindow } from '../_rules/AskWindow'
import type { ModeDraft } from '../_rules/ruleChanges'
import { lineOf, RulesList } from '../_rules/RulesList'
import { useRuleTasks } from '../_rules/useRuleTasks'
import { moneyAsks, type AskCampaign } from './asks'
import { DeleteRules } from './DeleteRules'
import { moneyPage } from './moneyPage'
import { RuleWindow } from './RuleWindow'
import { saidOf, type Said } from './said'
import type { MoneyKind, MoneyRow } from './rules'
import type { MoneyRules } from './useMoneyRules'
import '../_rules/rules.css'

const NO_MENU = () => [], NOTHING: readonly MoneyRow[] = []
/** New modes that are not saved yet, and every window that changes a rule. */
export function useRulePart({ kind, rules, say, after }: { kind: MoneyKind; rules: MoneyRules; say: (s: Said | null) => void; after: () => void }) {
  const [draft, setDraft] = useState<ModeDraft>({}), [gone, setGone] = useState<BidRuleRow[] | null>(null), order = useRef<() => string[]>(() => [])
  const byId = useMemo(() => new Map((rules.rows ?? NOTHING).map((r) => [r.id, r])), [rules.rows])
  const tasks = useRuleTasks({
    page: moneyPage[kind], byId, freshRules: rules.fresh, after: useCallback(async () => { after() }, [after]), onSaid: useCallback((s) => say(saidOf(s, say)), [say]),
    clearDraft: useCallback((ids: string[]) => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))), []),
  })
  const windows = <>{tasks.node}{gone && <DeleteRules kind={kind} rows={gone} onArchive={tasks.askArchive} onSaid={say} after={after} onClose={() => setGone(null)} />}</>
  return { kind, rules, draft, setDraft, tasks, byId, order, windows, changes: Object.keys(draft).length, askDelete: (rows: BidRuleRow[]) => { say(null); setGone(rows) } }
}
export type RulePart = ReturnType<typeof useRulePart>

/** The list. `put` writes the address of the page, where its filters stand (`f.mode`, `waits`, `archived`). */
export function MoneyRulesList({ part, rows, total, archivedCount, archived, modes, waits, views, chips, held, open, put, clear }: {
  part: RulePart
  /** After the filters; null: still read. */
  rows: MoneyRow[] | null; total: number; archivedCount: number; archived: boolean; modes: string[]; waits: boolean
  views: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  chips: { filters: FilterDimension[]; more: FilterDimension[] }; held: string | null
  open: (id: string, tab?: string) => void; put: (next: Record<string, string | null>) => void; clear: () => void
}) {
  const { kind, draft } = part, page = moneyPage[kind], lines = useMemo(() => rows?.map((r) => lineOf(page, r, draft, null, null)) ?? null, [rows, page, draft])
  const [words, setWords] = useState('')
  const write = ({ q, ...next }: Record<string, string | null>) => {
    if (q !== undefined) setWords(q ?? '')
    if (Object.keys(next).length) put(Object.fromEntries(Object.entries(next).map(([k, v]) => (k === 'mode' ? ['f.mode', v] : k === 'show' ? ['waits', v?.split(',').includes('waiting') ? '1' : null] : [k, v]))))
  }
  return <RulesList page={page} brainMenu={NO_MENU} lines={lines} brain={null} unread={false} total={total} archivedCount={archivedCount} viewSwitch={views} modes={modes as BidMode[]} shows={waits ? ['waiting'] : []} archived={archived} q={words} put={write} clearAll={() => { setWords(''); clear() }}
    chips={chips} draft={draft} setDraft={part.setDraft} tasks={part.tasks} held={held} newHeld={held} newHref={makerHref(kind)} nothing={archived ? <EmptyState title="The archive is empty" description="A rule you archive waits here." action={<Button size="sm" onClick={() => put({ archived: null })}>Back to the rules</Button>} /> : undefined}
    open={open} hrefOf={(id) => listHref(kind, { rule: id })} order={part.order} onDelete={part.askDelete} />
}

/** The window of the rule in the address, and the window of everything that waits (`asks`: its tab). */
export function MoneyRuleWindows({ part, row, shown, tab, campaigns, held, news, rows, waiting, asks, put, open, after }: {
  part: RulePart; row: MoneyRow | null; shown: readonly MoneyRow[]; tab: string | null; /** null: not read yet. */ campaigns: ReadonlyMap<string, AskCampaign> | null; held: string | null; news?: ReactNode
  /** The rules and the questions of the chosen markets. */
  rows: readonly MoneyRow[]; waiting: AskLine[] | null; asks: string | null
  put: (next: Record<string, string | null>) => void; open: (id: string) => void; after: () => void
}) {
  const { kind, rules, tasks } = part, what = kind === 'budget' ? 'budget change' : 'place change', inList = part.order.current(), ids = [inList, shown.map((r) => r.id)].find((x) => row && x.includes(row.id)) ?? (row ? [row.id] : [])
  const asked = useMemo(() => rows.map((r) => (waiting ? { ...r, waiting: waiting.filter((l) => l.group === r.id).length } : r)), [rows, waiting])
  return <>
    {row && campaigns && <RuleWindow key={row.id} kind={kind} row={row} w={rules.window(rules.waiting)} campaigns={campaigns} held={held} tasks={tasks} tab={tab} onTab={(t) => put({ tab: t })} news={news} nav={{ ids: [...ids], current: row.id, onGo: open, noun: 'rule' }} after={after} onClose={() => put({ rule: null, tab: null })} />}
    {asks && <AskWindow page={moneyPage[kind]} calls={moneyAsks[kind]} title={(n) => (n === 1 ? `1 ${what} waits for you` : `${n} ${what}s wait for you`)} subtitle="Take a tick away where you do not agree, or write your own number. A no changes nothing at the shop." rules={asked} w={rules.window(waiting)} tab={asks} onTab={(t) => put({ asks: t })} held={held} news={news} onAuto={(r) => void tasks.askModes({ [r.id]: 'AUTO' })} onChanged={after} onClose={() => put({ asks: null })} />}
  </>
}
