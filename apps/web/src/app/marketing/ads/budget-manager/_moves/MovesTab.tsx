'use client'

/** Who moved the money: every change of a day budget of both shops, from → to, who, why, if it arrived, and the way back. The lines, the counts and the window of a change are those of the Change log. */
import { useMemo, useState } from 'react'
import { Check, Undo2 } from 'lucide-react'
import { ADS_TODAY_MAKERS, type AdsTodayChange, type AdsTodayLog, type AdsTodayLogHead, type AdsTodayMaker } from '@nexus/shared/ads-today'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Listbox } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink, ChannelMark, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { Table } from '../../_parts/money/Fit'
import { NotRead, ReadingLines } from '../../_parts/states'
import { MAKER, beforeAfter, errorOf, makerName, notReadOf, whyOf } from '../../_today/change'
import { WentTag, Who } from '../../_today/changeCols'
import { campaignHref, ChangeWindow } from '../../_today/ChangeWindow'
import { whenCap, ymd } from '../../campaigns/_manager/format'
import { useAdsSync } from '../../rules-automation/_shared/adsBus'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { NEEDS_MONEY } from '../../_shared/whole'
import type { TabProps } from '../_month/MonthTab'

const DAY = 86_400_000, FIRST = 12, MOST = 200, DAYS = [{ value: '1', label: 'Today' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }], TONES = ['cat-1', 'cat-3', 'cat-4', 'cat-6', 'cat-5', 'cat-2'] as const
export function MovesTab({ q, put, held }: Pick<TabProps, 'q' | 'put' | 'held'>) {
  const where = useWhere(), n = DAYS.some((d) => d.value === q.get('days')) ? q.get('days')! : '7', who = (ADS_TODAY_MAKERS as readonly string[]).includes(q.get('who') ?? '') ? (q.get('who') as AdsTodayMaker) : null, [more, setMore] = useState(false), [open, setOpen] = useState<string | null>(null), [said, setSaid] = useState<string | null>(null)
  const time = useMemo(() => { const now = new Date(); return { from: ymd(new Date(now.getTime() - (Number(n) - 1) * DAY)), to: ymd(now) } }, [n]), ask = new URLSearchParams({ ...where.query, ...time, what: 'budget' }).toString(), go = where.ready && where.list.state !== 'reading'
  const head = useRead<AdsTodayLogHead>(go ? `today/log-head?${ask}` : null), log = useRead<AdsTodayLog>(go ? `today/log?${ask}&page=1&per=${more ? MOST : FIRST}${who ? `&maker=${who}` : ''}` : null), again = () => { void head.again(); void log.again() }
  useAdsSync(['ads.budget.changed', 'ads.rule.changed', 'ads.schedule.changed'], again)
  const h = head.data, items = log.data?.items ?? null, total = log.data?.total ?? 0, makers = h ? ADS_TODAY_MAKERS.filter((m) => h.makers[m] > 0).sort((a, b) => h.makers[b] - h.makers[a]) : [], all = makers.reduce((a, m) => a + h!.makers[m], 0), bad = h ? h.notArrived.held + h.notArrived.refused : 0, gone = notReadOf(log.data?.unread ?? []), one = items?.find((c) => c.id === open) ?? null
  const act = (c: AdsTodayChange) => (c.back.can === 'back' ? <Button key="u" size="sm" heldReason={held} onClick={() => setOpen(c.id)}><Undo2 size={13} aria-hidden /> Take back…</Button> : c.back.can === 'stop' ? <Button key="u" size="sm" heldReason={held} onClick={() => setOpen(c.id)}><Undo2 size={13} aria-hidden /> Stop…</Button> : <Button key="u" size="sm" variant="link" onClick={() => setOpen(c.id)}>{errorOf(c) ? 'Why?' : 'Look'}</Button>)
  return (
    <Card title="Who moved the money" sub="Every change of a day budget, newest first. Take back works for 7 days." right={<div className="ads-row tight"><Listbox size="sm" width={148} ariaLabel="Days" value={n} onChange={(v) => { setMore(false); put({ days: v === '7' ? null : v }) }} options={DAYS} /><Button size="sm" asChild><AdsLink href={`/marketing/ads/changelog?what=budget&from=${time.from}&to=${time.to}`}>Change log</AdsLink></Button></div>}>
      {said && <Banner tone="success" title={said} onDismiss={() => setSaid(null)} />}
      {log.error && !items ? <NotRead what="The changes" onRetry={again}>They may still be there: the change log has them too.</NotRead> : !items ? <ReadingLines rows={7} label="the changes" /> : <>
        {gone && <NotRead what={gone.what} onRetry={again}>{gone.more}</NotRead>}
        {makers.length > 0 && <StageBar phone="scroll" label="Who moved the money" title="Who" summary={<><b>{all}</b> {all === 1 ? 'change' : 'changes'}{bad ? `, ${bad} did not arrive` : ''}</>} noun="changes" selected={who} onSelect={(id) => { setMore(false); put({ who: id === who ? null : id }) }} segments={makers.map((m, i) => ({ id: m, label: MAKER[m], value: h!.makers[m], tone: TONES[i % TONES.length]! }))} />}
        {items.length ? <Table label="Who moved the money" density="roomy" stackOnPhone columns={['When', 'Campaign', 'From → to', 'Who', 'Why', 'At the shop', '']} widths={['12%', '24%', '14%', '16%', '13%', '10%', '11%']} align={[undefined, undefined, undefined, undefined, undefined, undefined, 'right']} rows={items.map((c) => { const [a, b] = beforeAfter(c), href = campaignHref(c), name = c.campaign?.name ?? c.name; return { id: c.id, cells: [
          whenCap(c.at), <span key="n" className="ads-row tight" style={{ flexWrap: 'nowrap' }}><ChannelMark channel={c.channel} size={14} />{href ? <AdsLink className="ads-link" href={href}>{name}</AdsLink> : <span>{name}</span>}</span>, <span key="v">{a === '–' && b === '–' ? <span className="ads-muted" title={NEEDS_MONEY}>changed</span> : <>{a} → <b>{b}</b></>}</span>, <Who key="w" maker={c.maker} by={makerName(c)} />, whyOf(c) || <span key="y" className="ads-muted">No reason was written</span>, <WentTag key="s" c={c} />, act(c)] } })} />
          : <p className="ads-sub">{all && who ? `${MAKER[who]} moved nothing in these days.` : 'Nothing in these days.'}</p>}
        {(h?.older ?? log.data?.older) && <p className="ads-sub">Read back to {whenCap((h?.older ?? log.data?.older)!)}: there are more changes of the ads in these days than are read at once. Choose fewer days for the older ones.</p>}
        {total > items.length && !more && <span><Button size="sm" onClick={() => setMore(true)}>Show {total > MOST ? `the newest ${MOST} of ${total}` : `all ${total}`}</Button></span>}
        <div className="ads-m-foot"><span className="ads-check ok"><Check size={14} aria-hidden /><span>At Amazon, all together may move a budget by at most −30% or +50% (or €10) in one day. A change that goes further is refused whole: nothing is sent. At midnight, UTC, it starts again.</span></span></div>
      </>}
      {one && <ChangeWindow c={one} ids={items!.map((c) => c.id)} onGo={setOpen} onClose={() => setOpen(null)} held={held} onDone={(w, words) => { setOpen(null); setSaid(w ? (w.n === 1 ? 'The old budget goes back.' : `${w.n} changes of this look go back.`) : words); again() }} />}
    </Card>
  )
}
