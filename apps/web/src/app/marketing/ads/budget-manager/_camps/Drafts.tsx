'use client'

/** Drafts of changes: save one, look inside, compare them, use one, make a rule of one. A draft changes nothing. */
import { useMemo, useRef, useState } from 'react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl } from '@/design-system/primitives'
import type { ReviewChange } from '@/design-system/patterns'
import { marketName } from '../../_frame'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call } from '../../rules-automation/dayparting/_data/api'
import { Table } from '../../_parts/money/Fit'
import { euro0, many, oneCurrency } from '../../_parts/money/format'
import { allFailed, Review, type Results } from '../../_parts/money/Review'
import { newPress, pressIn, queuedIn, sendPress, stopAll } from '../../_parts/press'
import { secondsLeft, waitWords, type Queued } from '../../_parts/stopTime'
import type { Camp } from '../_model/camps'
import { changeWords, commitOf, DRAFTS_KEY, leftOutOf, readDrafts, ruleOf, sizeWords, type Draft, type StagedChange } from '../_model/drafts'
import { wasOf } from '../_model/kept'

export function useDrafts(): { drafts: Draft[]; keep: (next: Draft[]) => boolean } {
  const [drafts, setDrafts] = useState<Draft[]>(() => { try { return readDrafts(window.localStorage.getItem(DRAFTS_KEY)) } catch { return [] } })
  // A browser that is full, or keeps nothing, says so: a draft that is not kept would be lost without a word.
  return { drafts, keep: (next) => { try { window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(next)) } catch { return false } setDrafts(readDrafts(JSON.stringify(next))); return true } }
}
export const savedWords = (at: number): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** `rule`: a switched-off rule instead of a draft. */
export function NameWindow({ rule, changes, left, start, over, onSave, onClose }: { rule: boolean; changes: Record<string, StagedChange>; /** Changes of the list that neither can hold. */ left: number; start?: string; /** The draft that stands open on the page: it can be saved over. */ over?: { name: string; save: () => string | null }; onSave: (name: string) => Promise<string | null>; onClose: () => void }) {
  const [name, setName] = useState(start ?? (rule ? 'My budget set' : `Draft of ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`)), [bad, setBad] = useState<string | null>(null), [busy, setBusy] = useState(false), r = ruleOf(changes), n = Object.keys(changes).length
  const held = !name.trim() ? 'Type a name first' : rule && !r.actions.length ? 'Nothing here fits in a rule: it takes budgets, a goal ACoS and places' : !n ? 'Nothing here fits in a draft' : busy ? 'One moment…' : null
  const save = async () => { setBusy(true); const no = await onSave(name.trim()); setBusy(false); if (no) setBad(no); else onClose() }
  return <Modal open onClose={onClose} size="md" title={rule ? 'Save as a rule' : 'Save as a draft'} subtitle={rule ? 'The rule is Off at first. It takes budgets, goal ACoS and places. Lowest, highest and bids stay out.' : 'A draft changes nothing. It stays in this browser: you can open it, compare it, and use it later.'} footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button>{over && <Button heldReason={n ? null : 'Nothing here fits in a draft'} onClick={() => { const no = over.save(); if (no) setBad(no); else onClose() }}>Save over “{over.name}”</Button>}<Button variant="primary" heldReason={held} onClick={() => void save()}>{rule ? 'Make the rule' : 'Save the draft'}</Button></>}><div className="ads-col ads-gap">
    {bad && <Banner tone="danger" title="It is not saved">{bad}</Banner>}
    <Field label="Name"><Input value={name} data-autofocus maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
    {(rule ? r.out + left : left) > 0 && <p className="ads-sub">{many(rule ? r.out + left : left, 'change')} {(rule ? r.out + left : left) === 1 ? 'stays' : 'stay'} out: {rule ? 'lowest, highest, very low bids and what is under a campaign' : 'start values and “Nexus may”'}.</p>}
  </div></Modal>
}
export async function makeRule(name: string, changes: Record<string, StagedChange>): Promise<string | null> {
  const a = await call<{ id?: string; rule?: { id?: string }; error?: string }>('POST', 'automation-rules', { name, description: 'Made from changes on the page Budget Manager', trigger: 'SCHEDULE', actions: ruleOf(changes).actions })
  if (a.ok && (a.body?.id || a.body?.rule?.id)) { emitAdsChange('ads.rule.changed'); return null }
  return a.error || a.body?.error || 'Nexus did not make the rule'
}

/** Side by side, or one from the inside. */
export function Compare({ first, drafts, camps, held, onKeep, onOpenIn, onUse, onClose }: {
  first: string | null; drafts: readonly Draft[]; camps: readonly Camp[]; held: string | null; onKeep: (next: Draft[]) => boolean
  /** The draft comes into the boxes of the list. */ onOpenIn: (d: Draft) => void; onUse: (d: Draft) => void; onClose: () => void
}) {
  const [see, setSee] = useState(first && drafts.some((d) => d.id === first) ? first : 'all'), [market, setMarket] = useState('all'), [sure, setSure] = useState<string | null>(null), one = drafts.find((d) => d.id === see) ?? null, byId = useMemo(() => new Map(camps.map((c) => [c.line.id, c])), [camps])
  const lines = one ? Object.entries(one.changes).map(([id, s]) => ({ id, s, c: byId.get(id) ?? null })) : [], markets = [...new Set(lines.flatMap((l) => l.c?.line.market ?? []))], shown = lines.filter((l) => market === 'all' || l.c?.line.market === market)
  // Money is compared in one currency: the biggest of the campaigns that are here.
  const on = camps.filter((c) => c.line.status !== 'paused'), currency = oneCurrency(on.map((c) => ({ currency: c.line.currency }))) ?? on[0]?.line.currency ?? 'EUR', mine = on.filter((c) => c.line.currency === currency), places = [...new Set(mine.flatMap((c) => c.line.market ?? []))]
  const at = (d: Draft | null, m: string | null) => mine.filter((c) => m === null || c.line.market === m).reduce((a, c) => a + (d?.changes[c.line.id]?.budgetCents ?? c.budget), 0), cell = (d: Draft, m: string | null) => { const was = at(null, m), v = at(d, m), p = was ? (v / was - 1) * 100 : 0; return <span key={d.id}>{euro0(v, currency)}{Math.abs(p) >= 0.5 && <span className="ads-sub"> {p > 0 ? '+' : '−'}{Math.abs(Math.round(p))}%</span>}</span> }
  const few = drafts.slice(0, 3), remove = (d: Draft) => { onKeep(drafts.filter((x) => x.id !== d.id)); setSure(null); setSee('all'); if (drafts.length === 1) onClose() }
  return (
    <Modal open onClose={onClose} size="xl" title={one ? `What is in “${one.name}”` : 'Compare drafts'} subtitle={one ? `${sizeWords(one.changes)}, saved ${savedWords(one.createdAt)}. Nothing was sent.` : 'A draft changes nothing. Look at them side by side, or open one, then use it.'}
      footer={<>{one && (sure === one.id ? <><span className="ads-sub">Delete “{one.name}”?</span><Button variant="danger" onClick={() => remove(one)}>Delete it</Button><Button onClick={() => setSure(null)}>Keep it</Button></> : <Button variant="danger-outline" onClick={() => setSure(one.id)}>Delete this draft…</Button>)}<span className="ads-grow" /><Button onClick={onClose}>Close</Button>{one && <><Button onClick={() => { onOpenIn(one); onClose() }}>Open in the list</Button><Button variant="primary" heldReason={held} onClick={() => onUse(one)}>Use it…</Button></>}</>}>
      <div className="ads-col ads-gap">
        <div className="ads-row"><SegmentedControl size="sm" overflow="scroll" ariaLabel="Which draft" value={see} onChange={(v) => { setSee(v); setMarket('all'); setSure(null) }} options={[{ value: 'all', label: 'Side by side' }, ...drafts.map((d) => ({ value: d.id, label: `${d.name} (${Object.keys(d.changes).length})` }))]} />{one && markets.length > 1 && <><span className="ads-grow" /><SegmentedControl size="sm" overflow="scroll" ariaLabel="Market" value={market} onChange={setMarket} options={[{ value: 'all', label: 'All' }, ...markets.map((m) => ({ value: m, label: marketName(m) }))]} /></>}</div>
        {one ? <Table label="What is in the draft" density="roomy" stackOnPhone columns={['Campaign', 'What changes', 'Now, a day', 'Then', 'ACoS']} widths={['34%', '34%', '11%', '11%', '10%']} align={[undefined, 'left', 'right', 'right', 'right']}
            rows={shown.slice(0, 200).map(({ id, s, c }) => ({ id, cells: [<b key="n">{c?.line.name ?? s.name ?? ((s.entityType ?? 'campaign') === 'campaign' ? 'A campaign that is not here' : s.entityType === 'adgroup' ? 'An ad group' : 'A keyword')}</b>, changeWords(s, c?.line.currency ?? s.currency ?? 'EUR'), c ? euro0(c.budget, c.line.currency) : '–', <b key="t">{c ? euro0(s.budgetCents ?? c.budget, c.line.currency) : '–'}</b>, c?.line.numbers.acos == null ? '–' : `${Math.round(c.line.numbers.acos)}%`] }))} />
          : !drafts.length ? <p className="ads-sub">There is no draft. Change something in the list, then “Save as a draft”.</p>
          : <Table label="Drafts side by side" density="roomy" stackOnPhone columns={[`Budget a day, ${currency}`, 'Now', ...few.map((d) => d.name)]} align={[undefined, 'right', ...few.map(() => 'right' as const)]} rows={[...places.map((m) => ({ id: m, cells: [marketName(m), euro0(at(null, m), currency), ...few.map((d) => cell(d, m))] })), { id: 's', tone: 'total' as const, cells: ['Together', <b key="n">{euro0(at(null, null), currency)}</b>, ...few.map((d) => cell(d, null))] }, { id: 'n', cells: ['Changes', 'None', ...few.map((d) => sizeWords(d.changes))] }, { id: 'w', cells: ['Saved', 'Now', ...few.map((d) => savedWords(d.createdAt))] }, { id: 'b', cells: ['', '', ...few.map((d) => <span key={d.id} className="ads-row tight" style={{ justifyContent: 'flex-end' }}><Button size="sm" onClick={() => setSee(d.id)}>Look inside</Button><Button size="sm" variant="tonal" heldReason={held} onClick={() => onUse(d)}>Use it…</Button></span>)] }]} />}
        {!one && drafts.length > 3 && <p className="ads-sub">The newest 3 of {drafts.length} stand here. The others: pick one above.</p>}
      </div>
    </Modal>
  )
}

interface Said { entityId: string; kind: string; ok: boolean; error?: string; outboundQueueId?: string; stopUntil?: string | null; needsConfirmation?: { limits?: Array<{ reason: string }> } }
const FIELD: Readonly<Record<string, keyof StagedChange>> = { suppress: 'suppress', restore: 'suppress', targetAcos: 'targetAcos', placement: 'placements', biddingStrategy: 'biddingStrategy', adgroupBid: 'bidCents', targetBid: 'bidCents', adgroupStatus: 'status', targetStatus: 'status' }
/** A whole draft, sent as one press through the route that always took it. */
export function UseDraft({ draft, camps, title, stays, onSent, onStopped, onClose }: { draft: Draft; camps: readonly Camp[]; title?: string; /** What stays on the page and is saved by itself. */ stays?: string; /** `kind:id` of each change that was taken. */ onSent: (went: ReadonlySet<string>) => void; /** These were stopped before they left. */ onStopped: (ids: ReadonlySet<string>) => void; onClose: () => void }) {
  const waiting = useRef(new Map<string, string>())
  const [fixed] = useState(() => { const byId = new Map(camps.map((c) => [c.line.id, c])); return { byId, requests: commitOf(draft.changes, (id) => byId.get(id)?.line.market) } }), [any, setAny] = useState(false), [queue, setQueue] = useState<Queued[]>([]), out = leftOutOf(draft.changes)
  const idOf = (r: Record<string, unknown>) => `${String(r.kind)}:${String(r.entityId)}`
  const changes = fixed.requests.map((r): ReviewChange => { const c = fixed.byId.get(String(r.entityId)), s = draft.changes[String(r.entityId)]!, part: StagedChange = r.kind === 'budget' ? { budgetCents: s.budgetCents } : r.kind === 'limit' ? { minCents: s.minCents, maxCents: s.maxCents } : r.kind === 'suppress' ? { suppress: true } : r.kind === 'restore' ? { suppress: false } : r.kind === 'targetAcos' ? { targetAcos: s.targetAcos } : r.kind === 'placement' ? { placements: s.placements } : r.kind === 'biddingStrategy' ? { biddingStrategy: s.biddingStrategy } : /Bid$/.test(String(r.kind)) ? { bidCents: s.bidCents } : { status: s.status }
    const [what, ...rest] = changeWords(part, c?.line.currency ?? s.currency ?? 'EUR').split(/ (?=[€£$\d])/); return { id: idOf(r), where: c?.line.name ?? s.name ?? (r.entityType === 'campaign' ? 'A campaign that is not here' : r.entityType === 'adgroup' ? 'An ad group' : 'A keyword'), what, now: r.kind === 'budget' && c ? euro0(c.budget, c.line.currency) : wasOf(s, FIELD[String(r.kind)] ?? 'budgetCents'), next: rest.join(' ') || 'Yes', note: r.kind === 'suppress' || r.kind === 'restore' ? 'Goes at once' : undefined } })
  const send = async (): Promise<Results> => {
    const press = newPress(), ids = changes.map((c) => c.id), a = await sendPress('/api/advertising/budget-manager/scenario/commit', { changes: fixed.requests, confirmOwnLimits: any, ...press }, press).catch(() => null)
    if (!a) return allFailed(ids, 'Nexus did not answer. Look at the change log before you send it again.')
    if (a.known) { onSent(new Set(a.known.ok ? ids : [])); return Object.fromEntries(ids.map((id) => [id, a.known!])) }
    const said = (a.body as { results?: Said[]; error?: string } | null)?.results, p = pressIn(a.body)
    if (!said) return allFailed(ids, (a.body as { error?: string } | null)?.error ?? 'Nexus did not take it.')
    const waits = said.flatMap((r) => queuedIn(p, r) ?? []); setQueue(waits); waiting.current = new Map(said.flatMap((r, i): Array<[string, string]> => { const q = queuedIn(p, r); return q ? [[ids[i]!, q.queueId]] : [] })); emitAdsChange('ads.budget.changed'); emitAdsChange('ads.bid.changed'); onSent(new Set(said.filter((r) => r.ok && !(p?.stopped && r.outboundQueueId)).map((r) => `${r.kind}:${r.entityId}`)))
    return Object.fromEntries(said.map((r, i) => { const q = queuedIn(p, r); return [ids[i]!, r.ok ? (p?.stopped && r.outboundQueueId ? { ok: false, words: p.why ?? 'Stopped. Nothing was sent' } : { ok: true, words: q ? `Goes in ${waitWords(secondsLeft(q.stopAt, Date.now()))}` : 'Done' }) : { ok: false, words: r.needsConfirmation ? `Not sent: ${r.needsConfirmation.limits?.map((l) => l.reason).join('; ') || 'it goes past a limit you set'}. Tick “Send it anyway” to send it` : r.error ?? 'Nexus did not take it' }] }))
  }
  /** Each line by its own answer: what went at once, or was never sent, keeps its word. */
  const stop = async (): Promise<Results> => {
    const s = await stopAll(queue), told = [...waiting.current].map(([id, queueId]) => ({ id, x: s.get(queueId) ?? { ok: false, sent: true, words: 'It has gone already. Take it back under “Who moved it”' } })), off = told.filter((t) => t.x.ok).map((t) => t.id)
    emitAdsChange('ads.budget.changed'); emitAdsChange('ads.bid.changed'); onStopped(new Set(off))
    return Object.fromEntries(told.map(({ id, x }) => [id, x.ok ? { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' } : { ok: false, words: x.words }]))
  }
  return <Review size={'xl ads-m-top' as 'xl'} title={title ?? `Use “${draft.name}”`} saveLabel={`Send ${changes.length}`} changes={changes} summary={`Budgets, bids and places go to Amazon after ${waitWords()}. Very low bids go at once. Later each change goes back under “Who moved it”.`}
    warnings={[...(out ? [`${many(out, 'change')} of the bidding type ${out === 1 ? 'stays' : 'stay'} out: your own rule is down only.`] : []), ...(stays ? [stays] : []), <Checkbox key="a" checked={any} onChange={(e) => setAny(e.target.checked)} label="If something goes past a limit I set myself, send it anyway" />]}
    problems={changes.length ? undefined : ['Nothing in this draft can be sent']} send={send} queued={queue} back={queue.length ? async () => stop() : null} onClose={onClose} />
}
