'use client'

/** The pieces of a rule's window: how it runs, where it may act, and what it did check by check. */
import { useMemo, useState, type ReactNode } from 'react'
import { Lock, RotateCcw, Undo2 } from 'lucide-react'
import { Card, Field, Listbox, ProgressBar, SummaryTable } from '@/design-system/components'
import { Button, ExpandToggle, RadioCard, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import type { ScopeOptionsAnswer } from '../_shared/scopeFilter/scopeFilterModel'
import { changeStateView } from '../bid/_shared/delivery'
import { relWords } from '../bid/_shared/format'
import { whenSaid } from '../bid/_shared/plain'
import { changeFromTo, fieldWord, worksOn, type BidMode, type BidRuleRow, type RuleChange } from '../bid/rules/bidRulesModel'
import { backOf, checkSaid, refusedOf, wayBack, type Check } from './checks'
import { isEbay, NO_WATCH } from './ebayRules'
import type { RulePage } from './page'
import { wayToAuto } from './ruleLines'
import { RefLinks } from './RefLinks'
import { campaignsIn, coverOf, whereOpen, type WhereDraft } from './where'


/** Off · Watch · Ask me · Auto. A step that is closed keeps its place and says why. */
export function RuleModes({ page, rule, mode, held, onMode }: { page: RulePage; rule: BidRuleRow; mode: BidMode; held: string | null; onMode: (m: BidMode) => void }) {
  const says = page.modes, shut = page.closed(rule, 'AUTO'), way = shut ? wayToAuto(rule) : null, off = held ?? (rule.archived ? 'Bring the rule back first' : null)
  const card = (m: BidMode, title: ReactNode, says: ReactNode, closed?: boolean) => <RadioCard name={`mode-${rule.id}`} checked={mode === m} selected={mode === m} disabled={!!off || closed} onChange={() => { if (!off && !closed) onMode(m) }} title={title} description={says} />
  return (
    <div className="ads-b-modes" role="radiogroup" aria-label="How it runs" title={off ?? undefined}>
      {card('OFF', 'Off', says.OFF)}
      {isEbay(rule) ? card('WATCH', <span className="ads-b-shutname">Watch <Lock size={12} aria-label="Closed" /></span>, `${NO_WATCH}.`, true) : card('WATCH', 'Watch', says.WATCH)}
      {card('ASK', 'Ask me', says.ASK)}
      {card('AUTO', shut ? <span className="ads-b-shutname">Auto <Lock size={12} aria-label="Closed" /></span> : 'Auto', shut ? <>{shut}{/[.!]$/.test(shut) ? '' : '.'}{way && <span className="ads-b-way"><ProgressBar value={way.pct} ariaLabel="How far this rule is on its way to Auto" /><em>{way.words}</em></span>}</> : says.AUTO, !!shut)}
    </div>
  )
}

/** Market, campaigns and products a rule may act on. */
export function WhereBoxes({ draft, picked, options, held, onDraft }: { draft: WhereDraft; picked: readonly string[]; options: ScopeOptionsAnswer; held: string | null; onDraft: (d: WhereDraft) => void }) {
  const pool = campaignsIn(options, draft.market), codes = [...new Set(options.campaigns.map((c) => c.marketplace).filter((m): m is string => !!m))].sort()
  const set = (p: Partial<WhereDraft>) => { if (!held) onDraft({ ...draft, ...p }) }
  const line = options.productLines.find((l) => l.id === draft.line), ports = options.portfolios.filter((p) => pool.some((c) => c.portfolioId === p.externalPortfolioId))
  const box = (label: string, value: string, onChange: (v: string) => void, list: Array<{ value: string; label: string }>, more: { searchable?: boolean; placeholder?: string } = {}) => (
    <Field label={label}>{held ? <Button heldReason={held}>{list.find((x) => x.value === value)?.label ?? '–'}</Button> : <Listbox width="100%" ariaLabel={label} value={value} onChange={onChange} options={list} {...more} />}</Field>
  )
  return (
    <div className="ads-b-where">
      {box('Market', draft.market, (v) => set({ market: v }), [{ value: '', label: 'All markets' }, ...codes.map((c) => ({ value: c, label: marketName(c) }))])}
      {box('Campaigns', draft.camps, (v) => set({ camps: v as WhereDraft['camps'] }), [{ value: 'all', label: picked.length ? `The ${picked.length} you picked` : 'All campaigns' }, { value: 'port', label: picked.length ? 'Of them: one portfolio' : 'One portfolio' }, { value: 'camp', label: picked.length ? 'Of them: one campaign' : 'One campaign' }])}
      {box('Products', draft.prod, (v) => set({ prod: v as WhereDraft['prod'] }), [{ value: 'all', label: 'All products' }, { value: 'line', label: 'One product' }, { value: 'size', label: 'One variation' }])}
      {draft.camps === 'port' && box('Which portfolio', draft.port, (v) => set({ port: v }), ports.map((p) => ({ value: p.externalPortfolioId, label: `${p.name} (${pool.filter((c) => c.portfolioId === p.externalPortfolioId).length})` })), { searchable: true, placeholder: 'Pick a portfolio' })}
      {draft.camps === 'camp' && box('Which campaign', draft.camp, (v) => set({ camp: v }), pool.filter((c) => !picked.length || picked.includes(c.id)).map((c) => ({ value: c.id, label: c.name })), { searchable: true, placeholder: 'Pick a campaign' })}
      {draft.prod !== 'all' && box('Which product', draft.line, (v) => set({ line: v, size: '' }), options.productLines.map((l) => ({ value: l.id, label: l.name })), { searchable: true, placeholder: 'Pick a product' })}
      {draft.prod === 'size' && box('Which variation', draft.size, (v) => set({ size: v }), (line?.children ?? []).map((c) => ({ value: c.id, label: c.name || c.sku })), { searchable: true, placeholder: 'Pick one' })}
    </div>
  )
}

export function RuleWhere({ rule, draft, picked, options, held, changeHref, onDraft }: { rule: BidRuleRow; draft: WhereDraft; picked: readonly string[]; options: ScopeOptionsAnswer; held: string | null; changeHref: string; onDraft: (d: WhereDraft) => void }) {
  const cover = coverOf(draft, picked, options), open = whereOpen(draft)
  return (
    <Card header="Where it may act" headingLevel={3} headerAction={<span className="ads-sub">{open ? 'Pick one more' : cover.hit ? <>Covers <b>{cover.hit}</b> of {cover.of} Amazon campaigns</> : <b className="ads-b-bad">0 campaigns: it can do nothing</b>}</span>}>
      <WhereBoxes draft={draft} picked={picked} options={options} held={held} onDraft={onDraft} />
      <p className="ads-sub ads-b-now">Now: <Refs row={rule} set="scope" />{draft.camps === 'port' && ' A campaign without a portfolio is never reached.'}{picked.length > 0 && <> You picked the campaigns one by one: <AdsLink className="ads-link" href={changeHref}>change them</AdsLink>.</>}</p>
    </Card>
  )
}

/** Portfolios, campaigns and ad groups in one line, each a link or a list of links. */
export function Refs({ row, set }: { row: BidRuleRow; set: 'scope' | 'changed' }) {
  const kinds = (['portfolios', 'campaigns', 'adGroups'] as const).filter((k) => worksOn(row, k, set).total > 0 || (set === 'scope' && k === 'adGroups'))
  return <span className="ads-b-refs">{kinds.map((k) => <RefLinks key={k} row={row} kind={k} set={set} listLabel={`${k === 'adGroups' ? 'Ad groups' : k === 'portfolios' ? 'Portfolios' : 'Campaigns'} it ${set === 'scope' ? 'works on' : 'changed in 7 days'}`} />)}</span>
}

const DAYS = [7, 30, 90]
/** One block for each check (or each time you said yes). A block goes back as a whole. */
export function RuleHistory({ rule, brain, days, onDays, checks, error, again, market, held, onBack }: {
  rule: BidRuleRow; brain?: boolean; days: number; onDays: (d: number) => void
  checks: readonly Check[] | null; error: string | null; again: () => void
  market: string | null; held: string | null
  onBack: (changes: RuleChange[], title: string) => void
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({}), [all, setAll] = useState(false)
  const first = checks?.find((c) => c.changes.length), n = useMemo(() => (checks ?? []).reduce((s, c) => s + c.changes.length - refusedOf(c), 0), [checks]), shown = all ? checks ?? [] : (checks ?? []).slice(0, 8)
  const made = rule.madeAt ? Date.parse(rule.madeAt) : Number.NaN, young = Number.isFinite(made) && Date.now() - made < days * 86_400_000
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row"><SegmentedControl size="sm" ariaLabel="Days" value={String(days)} onChange={(d) => { onDays(Number(d)); setAll(false) }} options={DAYS.map((d) => ({ value: String(d), label: `${d} days` }))} />
        {checks && <span className="ads-sub ads-grow ads-b-count"><b>{n.toLocaleString('en-GB')}</b> {n === 1 ? 'change' : 'changes'} in {checks.length} {checks.length === 1 ? 'check' : 'checks'}{young && days > 7 ? `. The rule was made ${relWords(rule.madeAt)}` : ''}</span>}</div>
      {error && <NotRead what="The history" onRetry={again}>Its changes may still be there. {error}</NotRead>}
      {!checks && !error && <div className="ads-col" role="status" aria-label="Reading the history"><Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} /></div>}
      {checks && !n && <p className="ads-sub">{rule.mode.set === 'WATCH' ? 'It only watches, so it has changed nothing. What it would do is in “Try it”.' : rule.archived || rule.mode.set === 'OFF' ? 'It is off, so there is nothing new. Older changes stay in the change log.' : `No change in ${days} days.`}</p>}
      {shown.length > 0 && <div className="ads-b-runs">{shown.map((c) => {
        const on = open[c.id] ?? c === first, free = backOf(c), refused = refusedOf(c), when = whenSaid(c.at)
        return (
          <section key={c.id} className="ads-b-run" data-open={on && c.changes.length > 0}>
            <header>{c.changes.length > 0 ? <ExpandToggle expanded={on} label={on ? 'Close' : 'Show the changes'} onClick={() => setOpen({ ...open, [c.id]: !on })} /> : <span className="gap" />}<b title={relWords(c.at)}>{when}</b><span className="w">{checkSaid(c)}</span>
              {refused > 0 && <Tag tone="warning">{refused} refused</Tag>}
              {free.length > 1 ? <Button size="sm" heldReason={held} onClick={() => onBack(free, `Take back all ${free.length} changes`)}><RotateCcw size={13} aria-hidden /> Take back all {free.length}…</Button> : c.changes.length > 0 && !free.length && !brain && <span className="ads-small ads-muted">{Date.now() - Date.parse(c.at) > 86_400_000 ? 'Over 24 hours' : 'Nothing to take back'}</span>}</header>
            {on && c.changes.length > 0 && <div className="in"><SummaryTable label={`Changes, ${when}`} density="roomy" stackOnPhone columns={['What', 'From → to', 'At the shop', '']} widths={['44%', '22%', '16%', '18%']} align={[undefined, undefined, undefined, 'right']} rows={c.changes.map((x) => {
              const f = changeFromTo(x, market), s = changeStateView({ delivery: x.delivery, undoBlocked: x.undoBlocked }), b = wayBack(x)
              return { id: x.id, cells: [
                <span key="w" className="ads-two-line ads-wraps"><b title={x.target?.name}>{x.target?.name ?? x.campaign?.name ?? '–'}{!/bid/i.test(x.field) && `, ${fieldWord(x.field)}`}</b><em>{x.campaign?.href ? <AdsLink className="ads-link" href={x.campaign.href}>{x.campaign.name}</AdsLink> : x.campaign?.name}{x.adGroup && <>, {x.adGroup.href ? <AdsLink className="ads-link" href={x.adGroup.href}>{x.adGroup.name}</AdsLink> : x.adGroup.name}</>}</em></span>,
                <span key="c" className="ads-b-ba">{f.from === '—' && f.to === '—' ? 'changed' : <><span className="ads-muted">{f.from}</span> → <b>{f.to}</b></>}</span>,
                s.state ? <Tag key="t" tone={s.tone === 'success' ? 'positive' : s.tone === 'info' || s.tone === 'warning' ? 'info' : s.tone}>{SHOP_WORD[s.state]}</Tag> : <span key="t" className="ads-muted" title="No record of it">–</span>,
                b.kind === 'undo' ? <Button key="u" size="sm" heldReason={held} onClick={() => onBack([x], 'Take back 1 change')}><Undo2 size={13} aria-hidden /> Take back</Button> : s.state === 'undone' ? '' : <span key="u" className="ads-small ads-muted">{b.reason}</span>,
              ] }
            })} /></div>}
          </section>
        )
      })}</div>}
      {checks && checks.length > shown.length && <div><Button size="sm" onClick={() => setAll(true)}>Show {checks.length - shown.length} older checks</Button></div>}
    </div>
  )
}
/** What became of a change at the shop, in the words of the page. */
export const SHOP_WORD = { waiting: 'Not sent yet', sent: 'On its way', live: 'Done', undone: 'Taken back', failed: 'Refused', cancelled: 'Stopped before', replaced: 'A newer one went' } as const
