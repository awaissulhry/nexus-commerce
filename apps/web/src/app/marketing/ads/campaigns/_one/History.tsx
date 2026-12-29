'use client'

/** Every change of one campaign, ad group or portfolio: who, what, from → to, why, did the shop take it, and the way back. */
import { useState } from 'react'
import type { AdsManagerAccess } from '@nexus/shared/ads-manager'
import type { AdsOneChange, AdsOneHistory } from '@nexus/shared/ads-one'
import { EmptyState, Listbox } from '@/design-system/components'
import { Button, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import type { Step } from '../_manager/changes'
import { dayWords, whenCap } from '../_manager/format'
import { Card, Codes, Go, NotRead, Reading, Table } from '../_manager/parts'
import { getJson, noteChange, useAgain, useRead } from '../_manager/read'
import { post } from '../_manager/send'
import { resendStep } from './plans'
import { SHOP_SAYS, backFor, fits, fromTo, whatWords, whoWords, type HistoryKind } from './history'
import { lookEbay } from '../../_today/back'
import { askedBack } from '../../_shared/askedBack'
import { leftWords } from '../../_shared/leftOut'
import { normalBackWords } from '../../_shared/normalBack'
import { notBackSaid, plainWords, serverWords } from '../../_shared/serverWords'
import { whyWords } from '../_manager/why'
import { wentBack, whyNotBack } from '../../_shared/wentBack'

export function History({ stamp, of, id, ebay, line, held, onSteps, onChanged, allHref }: { stamp?: number; /** Where it stands, for a number that is sent once more. */ line: { channel: string; access: AdsManagerAccess }; held: string | null; onSteps: (s: Step[]) => void; of: 'campaign' | 'group' | 'portfolio'; id: string; ebay: boolean; onChanged: () => void; allHref: string }) {
  const read = useRead<AdsOneHistory>(`/advertising/one/history?${new URLSearchParams({ [of]: id })}`, { strict: true })
  useAgain(read, stamp)
  const [older, setOlder] = useState<AdsOneChange[]>([]), [next, setNext] = useState<string | null>(null), [since, setSince] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<Record<string, string>>({}), [asks, setAsks] = useState<Record<string, string>>({})
  const [who, setWho] = useState('all'), [kind, setKind] = useState<HistoryKind>('all'), [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  if (read.error && !read.data) return <NotRead what="The history" why={read.error} again={() => read.again()} />
  if (!read.data) return <Reading label="the history" rows={6} />
  const first = read.data, from = since ?? first.from, all = [...first.changes, ...older], list = all.filter((c) => fits(c, who, kind)), past = all.some((c) => /past|own limit/i.test(c.why ?? ''))
  const more = async () => {
    setBusy('older')
    // The API gives the 60 days before this moment.
    const before = new Date(Date.parse(next ?? first.older ?? first.from)).toISOString()
    try { const a = await getJson<AdsOneHistory>(`/advertising/one/history?${new URLSearchParams({ [of]: id, before })}`); setOlder((x) => [...x, ...a.changes.filter((c) => ![...first.changes, ...x].some((y) => y.id === c.id))]); setNext(a.older ?? a.from); setSince(a.older ?? a.from); setError({}) } catch (e) { setError({ older: e instanceof Error ? e.message : String(e) }) } finally { setBusy(null) }
  }
  const back = async (c: AdsOneChange) => {
    const way = c.back
    if (way.can === 'no') return
    setBusy(c.id)
    // An eBay rate that goes back over what a sale leaves now: that is said first, and a second press does it.
    if (c.back.can === 'rule' && !asks[c.id]) {
      const before = await lookEbay(c.back.id)
      if (!before.ok || before.over) { setBusy(null); if (before.ok) setAsks((a) => ({ ...a, [c.id]: before.over! })); else setError((e) => ({ ...e, [c.id]: before.why ?? '' })); return }
    }
    try {
      const { status, body } = await askedBack((yes) => post({ method: 'POST', path: way.can === 'back' ? `/api/advertising/changes/${encodeURIComponent(way.id)}/undo` : `/api/ebay-ads/automation/proposals/${encodeURIComponent(way.id)}/rollback`, body: yes }))
      noteChange()
      if (wentBack(status, body)) { setGone((g) => new Set([...g, c.id])); setError((e) => ({ ...e, [c.id]: leftWords((body as { detail?: string }).detail) ?? normalBackWords(body) ?? '' })); onChanged() } else setError((e) => ({ ...e, [c.id]: notBackSaid(serverWords(whyNotBack(body), { currency: c.currency, shop: ebay ? 'eBay' : 'Amazon', status })) }))
    } catch { setError((e) => ({ ...e, [c.id]: 'No answer from Nexus. Look at the list again.' })) } finally { setBusy(null) }
  }
  const wayBack = (c: AdsOneChange) => {
    if (gone.has(c.id)) return error[c.id] ? <span className="am-ends"><Tag tone="info">Taken back</Tag><span className="am-sub">{error[c.id]}</span></span> : <Tag tone="info">Taken back</Tag>
    const at = backFor(c), again = resendStep(c, line)
    if (at === 'back' || at === 'rule') return <span className="am-ends">{asks[c.id] && <span className="am-small am-warnword">{asks[c.id]}</span>}<Go size="sm" busy={busy === c.id} onClick={() => void back(c)} aria-label={`${asks[c.id] ? 'Yes, take back' : 'Take back'}: ${whatWords(c)}`}>{asks[c.id] ? 'Yes, take it back' : 'Take back'}</Go>{error[c.id] && <span className="am-small am-warnword">{error[c.id]}</span>}</span>
    if (again) return <Button size="sm" heldReason={held ?? undefined} onClick={() => onSteps([again])} aria-label={`${c.resend!.way === 'again' ? 'Send again' : 'Set back'}: ${whatWords(c)}`}>{c.resend!.way === 'again' ? 'Send again…' : `Set it back to ${again.next}…`}</Button>
    if (at === 'late') return <span className="am-small am-muted">Too late</span>
    const why = c.back.can === 'no' && c.shop !== 'stopped' ? plainWords(c.back.why) : ''
    return why && c.before != null ? <Tooltip label={why} portal><span className="am-small am-muted" tabIndex={0}>Change it by hand</span></Tooltip> : null
  }
  const rules = ebay ? 'A change by a rule can go back at any time. Yours you set again: here you see the old value.' : 'A bid can go back for 24 hours, a budget and a place for 7 days, if nothing changed them again. The others you change back by hand.'
  return (
    <Card title={`Every change of this ${of === 'group' ? 'ad group' : of}`} sub={`${dayWords(from.slice(0, 10))} – ${dayWords(first.to.slice(0, 10))}. ${rules}`}
      right={<span className="am-row am-tight"><Listbox size="sm" width={140} ariaLabel="Who" value={who} onChange={setWho} options={[['all', 'Everybody'], ['person', 'You'], ['rule', 'Rules'], ...(ebay ? [] : [['plan', 'Hourly plan'], ['brain', 'Brain']]), ['claude', 'Claude'], ['shop', 'At the shop']].map(([value, label]) => ({ value: value!, label: label! }))} /><Listbox size="sm" width={170} ariaLabel="What" value={kind} onChange={(v) => setKind(v as HistoryKind)} options={[{ value: 'all', label: 'All kinds' }, { value: 'no_small', label: 'Without small bids' }, { value: 'refused', label: 'Only refused' }, ...(past || kind === 'past' ? [{ value: 'past', label: 'Sent past my limits' }] : [])]} /></span>}>
      {read.error && <NotRead what="The newest changes" why={read.error} again={() => read.again()} />}
      {!list.length ? <EmptyState title={all.length ? 'No change fits this choice' : 'Nothing was changed in these days'} description={all.length ? 'Look at everybody and at all kinds.' : 'Press “Older changes” to look further back.'} /> : (
        <Table min={1000} label="History" density="roomy" stackOnPhone columns={['When', 'Who', 'What', 'From → to', 'Why', 'At the shop', '']} widths={['12%', '11%', '19%', '15%', '17%', '9%', '17%']} align={[undefined, undefined, undefined, 'left', 'left', undefined, 'right']}
          rows={list.map((c) => ({ id: c.id, cells: [
            whenCap(c.at), <Tag key="w" tone={c.who.kind === 'person' || c.who.kind === 'shop' ? 'neutral' : 'info'} title={c.who.name ?? undefined}>{c.who.kind === 'shop' ? (ebay ? 'At eBay' : 'At Amazon') : whoWords(c)}</Tag>,
            <span key="x" className="am-two"><b><Codes>{whatWords(c)}</Codes></b>{of === 'portfolio' && c.campaign && <em>{c.campaign.name}</em>}</span>, fromTo(c), <span key="y" className="am-sub">{whyWords(c.why, { currency: c.currency }) || (c.who.name ?? '–')}</span>,
            <span key="s"><Tag tone={SHOP_SAYS[c.shop].tone}>{SHOP_SAYS[c.shop].word}</Tag>{c.error && <span className="am-small am-sub"> {serverWords(c.error, { currency: c.currency, shop: ebay ? 'eBay' : 'Amazon' })}</span>}</span>, <span key="b">{wayBack(c)}</span>,
          ] }))} />
      )}
      <div className="am-row"><Go size="sm" busy={busy === 'older'} onClick={() => void more()}>Older changes</Go>{since && <Button size="sm" variant="quiet" onClick={() => { setOlder([]); setNext(null); setSince(null) }}>Show only 30 days</Button>}<AdsLink href={allHref} className="am-link am-small">All changes of all campaigns</AdsLink>{error.older && <span className="am-small am-warnword">Not read: {error.older}</span>}</div>
    </Card>
  )
}
