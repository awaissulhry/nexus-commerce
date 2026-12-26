'use client'

/** Two want the same bid: which keywords, who came first and who then, and the order of the rules to pull. */
import { useMemo, useState } from 'react'
import { Banner, Modal, OrderedList, SummaryTable } from '@/design-system/components'
import { Button, Skeleton, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { currencyOf, money, relWords } from '../bid/_shared/format'
import { whenSaid } from '../bid/_shared/plain'
import { keywordSaid, matchWord, OWNER_WORD, writerName, type OwnerKind } from '../bid/bids/bidsModel'
import type { BidRuleRow } from '../bid/rules/bidRulesModel'
import { savePriority } from './ruleApi'
import { placesOf, prioritiesFor } from './ruleLines'
import type { Said } from './useRuleTasks'

interface Side { by: { kind: OwnerKind; name: string; id: string | null }; from?: number; to?: number; at: string }
export interface Clash { targetId: string; text: string; match: string; market: string | null; campaign: { name: string; href?: string }; first: Side; then: Side }
export interface Clashes { rows: Clash[]; days: number; total: number }

export function OrderWindow({ rules, clashes, error, again, start, held, onKeywords, onSaved, onClose }: {
  rules: readonly BidRuleRow[]; clashes: Clashes | null; error: string | null; again: () => void
  /** The rule whose menu opened it. */
  start: string | null
  held: string | null; onKeywords: () => void; onSaved: (s: Said) => void; onClose: () => void
}) {
  const places = useMemo(() => placesOf(rules), [rules]), base = useMemo(() => [...places.keys()], [places]), byId = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules])
  // Null until a person moves one: opened from a link, the window is there before the rules are read.
  const [moved, setMoved] = useState<string[] | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), [all, setAll] = useState(false)
  const order = moved ? [...moved.filter((id) => places.has(id)), ...base.filter((id) => !moved.includes(id))] : base, same = order.join() === base.join(), rows = clashes?.rows ?? [], shown = all ? rows : rows.slice(0, 5)
  const put = async (numbers: ReadonlyMap<string, number>) => { const done: string[] = []; for (const [id, n] of numbers) { const out = await savePriority(id, n); if (!out.ok) return { done, words: `“${byId.get(id)?.name}”: ${out.words}` }; done.push(id) } return { done, words: null } }
  const save = async () => {
    setBusy(true); setBad(null)
    const next = prioritiesFor(order, rules), was = new Map([...next.keys()].map((id) => [id, byId.get(id)?.priority ?? 100])), out = await put(next)
    setBusy(false)
    const left = new Set(out.done), back = async (): Promise<Said> => { const r = await put(new Map([...was].filter(([id]) => left.has(id)))); r.done.forEach((id) => left.delete(id)); return r.words ? { tone: 'warning', words: r.words, back } : { tone: 'success', words: 'The order of before is back.' } }
    if (out.words) { setBad(`Not all of the order is saved. ${out.words}`); if (out.done.length) onSaved({ tone: 'warning', words: 'A part of the new order is saved.', back }); return }
    onSaved({ tone: 'success', words: 'The new order is saved. It counts from the next check.', back }); onClose()
  }
  const side = (s: Side, market: string | null) => {
    const c = currencyOf(market), step = s.from != null && s.to != null ? `${money(s.from, c)} → ${money(s.to, c)}, ` : ''
    return <span className="ads-two-line ads-wraps"><b title={writerName(s.by)}>{s.by.kind === 'NONE' ? 'Not known' : writerName(s.by)}</b><em title={whenSaid(s.at)}>{s.by.kind === 'PLAN' ? `${OWNER_WORD.PLAN}, ` : ''}{step}{relWords(s.at)}</em></span>
  }
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="xl" title="Two want the same bid" subtitle="Two helpers changed the same keyword within 24 hours. Between rules, the upper one in your list goes first."
      footer={<><Button heldReason={rows.length ? null : 'No keyword to show'} onClick={onKeywords}>{rows.length === 1 ? 'See the keyword' : `See the ${rows.length || ''} keywords`.replace('  ', ' ')}</Button><span className="ads-grow" /><Button heldReason={busy ? 'Saving…' : null} onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held ?? (busy ? 'Saving…' : same ? 'The order is the same as now' : null)} onClick={() => void save()}><Swap now={busy ? 'Saving…' : 'Save the order'} all={['Save the order']} /></Button></>}>
      <div className="ads-col ads-gap">
        {bad && <Banner tone="danger" title={bad} />}
        {error && !clashes ? <NotRead what="The keywords two helpers wanted" onRetry={again} /> : !clashes ? <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={44} /><Skeleton height={44} /></div>
          : rows.length ? <SummaryTable label="Keywords two helpers wanted" density="roomy" stackOnPhone columns={['Keyword', 'First', 'Then']} widths={['34%', '33%', '33%']} align={[undefined, undefined, 'left']} rows={shown.map((c) => ({ id: c.targetId, cells: [<span key="a" className="ads-two-line ads-wraps"><b>{keywordSaid(c.text)}<i className="ads-b-match">{matchWord(c.match)}</i></b><em>{c.campaign.href ? <AdsLink className="ads-link" href={c.campaign.href}>{c.campaign.name}</AdsLink> : c.campaign.name}</em></span>, side(c.first, c.market), side(c.then, c.market)] }))} />
            : <p className="ads-sub">Nobody: in {clashes.days} days no two helpers changed the same keyword within 24 hours.</p>}
        {rows.length > shown.length && <div><Button size="sm" onClick={() => setAll(true)}>Show {rows.length - shown.length} more</Button></div>}
        <div><h4 className="ads-h">Your order</h4><p className="ads-sub">Pull a rule up or down, or use the arrows. The Brain and the hourly plans have no place here: they do not wait for the rules.</p></div>
        {order.length ? <OrderedList label="Order of the rules" liveDrag disabled={!!held || busy} items={order} onChange={setMoved} itemLabel={(id) => byId.get(id)?.name ?? id} renderItem={(id) => { const r = byId.get(id)!; return <span className="ads-b-ord" data-start={id === start || undefined}><i>{order.indexOf(id) + 1}</i><span className="ads-two-line ads-wraps"><b>{r.name}</b><em>{r.words?.line ?? r.sentence}</em></span>{r.mode.set === 'OFF' && <Tag>Off</Tag>}</span> }} /> : <p className="ads-sub">No rule yet.</p>}
        {held && <Tooltip label={held} portal><p className="ads-sub" tabIndex={0}>You may look, not change.</p></Tooltip>}
      </div>
    </Modal>
  )
}
