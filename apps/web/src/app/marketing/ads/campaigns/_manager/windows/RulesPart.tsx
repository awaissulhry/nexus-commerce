'use client'

/** Which rules work on these campaigns. Budget rules are tied on and off here; every other rule has one place, which can be changed. */
import { useCallback, useEffect, useState } from 'react'
import { SummaryTable } from '@/design-system/components'
import { Button, Input, SegmentedControl, Tag, Toggle } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import type { Line } from '../changes'
import { NotRead, Table } from '../parts'
import { getJson } from '../read'
import { MODES, kindOf, modeOf, modeWords, placeWords, readRules, ruleHref, type RuleOnBoard } from '../rules'
import { WhereWindow } from './PortfolioWindows'

interface BudgetRule { id: string; name: string; enabled: boolean; level: string; conditionsText?: string | null; description?: string | null }
export interface BudgetRules { rules: BudgetRule[] | null; others: RuleOnBoard[]; error: string | null; of: (campaignId: string) => string[]; again: () => void }
/** The budget rules, who has them, and all other rules; read once, when somebody looks at rules. */
export function useBudgetRules(wanted: boolean): BudgetRules {
  const [got, setGot] = useState<{ rules: BudgetRule[]; by: Map<string, string[]>; others: RuleOnBoard[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const again = useCallback(() => {
    Promise.all([getJson<{ rules: BudgetRule[]; items: Array<{ campaignId: string; ruleIds: string[] }> }>('/advertising/campaign-rule-assignments?kind=budget'), readRules()])
      .then(([a, all]) => { const ids = new Set(a.rules.map((r) => r.id)); const of = new Map(all.map((r) => [r.id, r])); setGot({ rules: a.rules.map((r) => { const same = of.get(r.id); return same ? { ...r, level: modeOf(same) } : r }), by: new Map(a.items.map((i) => [i.campaignId, i.ruleIds])), others: all.filter((r) => !ids.has(r.id)).map((r) => ({ ...r, level: modeOf(r) })) }); setError(null) })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])
  useEffect(() => { if (wanted && !got) again() }, [wanted, got, again])
  return { rules: got?.rules ?? null, others: got?.others ?? [], error, of: (id) => got?.by.get(id) ?? [], again }
}

const tone = (level: string) => (level === 'AUTO' ? 'positive' : level === 'OFF' ? 'neutral' : 'info') as 'positive' | 'neutral' | 'info'
export function RulesPart({ lines, read, on, setOn }: { lines: readonly Line[]; read: BudgetRules; on: Record<string, boolean>; setOn: (x: Record<string, boolean>) => void }) {
  const [show, setShow] = useState('all'), [find, setFind] = useState(''), [where, setWhere] = useState<string | null>(null)
  if (read.error) return <NotRead what="The rules" why={read.error} again={read.again} />
  if (!read.rules) return <p className="am-sub" role="status">Reading the rules…</p>
  const has = (id: string) => lines.filter((l) => read.of(l.id).includes(id)).length, state = (id: string) => on[id] ?? has(id) === lines.length
  const fits = (name: string, level: string) => name.toLowerCase().includes(find.trim().toLowerCase()) && (show === 'all' || show === level || (show === 'here' && false))
  const here = (r: RuleOnBoard) => lines.filter((l) => l.auto?.rules.some((x) => x.id === r.id)).length
  const others = read.others.filter((r) => fits(r.name, r.level) || (show === 'here' && here(r) > 0 && r.name.toLowerCase().includes(find.trim().toLowerCase())))
  const budget = read.rules.filter((r) => fits(r.name, r.level) || (show === 'here' && state(r.id) && r.name.toLowerCase().includes(find.trim().toLowerCase())))
  return (
    <>
      <div className="am-row"><span className="am-w190"><Input size="sm" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search rules" aria-label="Search rules" /></span><SegmentedControl size="sm" ariaLabel="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'here', label: 'On here' }, ...MODES.slice(2).map(([value, label]) => ({ value, label }))]} /><span className="am-grow" /><Button size="sm" variant="quiet" onClick={() => setOn(Object.fromEntries(read.rules!.map((r) => [r.id, false])))}>Take all budget rules off</Button></div>
      <h4 className="am-h">Budget rules: on or off for {lines.length === 1 ? 'this campaign' : 'these campaigns'}</h4>
      {budget.length ? <SummaryTable label="Budget rules" density="roomy" stackOnPhone columns={['On', 'Rule', 'When it acts', 'Mode']} widths={['60px', '34%', '44%', '14%']} rows={budget.map((r) => { const k = has(r.id); return { id: r.id, cells: [<Toggle key="t" checked={state(r.id)} onChange={(x) => setOn({ ...on, [r.id]: x })} aria-label={r.name} />, <AdsLink key="b" className="am-link" href={ruleHref({ id: r.id, category: 'budget' })}><b>{r.name}</b></AdsLink>, <span key="w" className="am-sub">{r.conditionsText ?? r.description ?? '–'}{r.level === 'OFF' && state(r.id) ? '. It is tied here, but the rule is off' : on[r.id] == null && k > 0 && k < lines.length ? `. On in ${k} of ${lines.length}` : ''}</span>, <Tag key="m" tone={tone(r.level)}>{modeWords(r.level)}</Tag>] } })} /> : <p className="am-sub">No budget rule fits.</p>}
      <h4 className="am-h">Other rules: each one works in one place</h4>
      {others.length ? <Table min={760} label="Other rules" density="roomy" stackOnPhone columns={['Rule', 'Changes', 'Works on', lines.length === 1 ? 'Here?' : 'Reaches', 'Mode', '']} widths={['28%', '11%', '20%', '11%', '10%', '20%']} align={[undefined, undefined, undefined, undefined, undefined, 'right']}
        rows={others.map((r) => { const k = here(r); return { id: r.id, cells: [<AdsLink key="b" className="am-link" href={ruleHref(r)}><b>{r.name}</b></AdsLink>, kindOf(r), placeWords(r), k ? (lines.length === 1 ? 'Yes' : `${k} of ${lines.length}`) : <span key="n" className="am-muted">No</span>, <Tag key="m" tone={tone(r.level)}>{modeWords(r.level)}</Tag>, <Button key="o" size="xs" onClick={() => setWhere(r.id)}>Change where it works…</Button>] } })} /> : <p className="am-sub">No other rule fits.</p>}
      {where && <WhereWindow ruleId={where} onClose={() => { setWhere(null); read.again() }} />}
    </>
  )
}
