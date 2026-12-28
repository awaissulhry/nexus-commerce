'use client'

/** Searches and keywords where people clicked and nobody bought: the five most expensive, and one press that stops them. The list, the windows and the way back are those of the page Negative targeting. */
import { useMemo, useState } from 'react'
import { Ban, Check, Undo2 } from 'lucide-react'
import { Countdown, Modal } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { WAITS_SHORT } from '../_parts/money/back'
import { euro, many } from '../_parts/money/format'
import { NotRead } from '../_parts/states'
import { StopWindow } from '../rules-automation/negative-targeting/waste/StopWindow'
import { nameOf, verbWord, type Row } from '../rules-automation/negative-targeting/waste/rows'
import { useWasteTasks } from '../rules-automation/negative-targeting/waste/useWasteTasks'
import '../rules-automation/negative-targeting/negatives.css'
import { WASTE_PAGE } from './_model/needs'
import { NEEDS_ADS } from '../_shared/whole'
import { shopsOf, type PartProps } from './parts'
import type { WasteNow } from './useWaste'
import { Swap } from '../_parts/Swap'

const FIRST = 5
export function Waste({ where, waste: w, held, win, put }: Pick<PartProps, 'where' | 'put'> & { waste: WasteNow; held: string | null; win: boolean }) {
  const s = shopsOf(where), [look, setLook] = useState<Row[] | null>(null), t = useWasteTasks({ after: w.read.load, late: 'You can take it back on the page Negative targeting, under “Stopped”.', onLook: (list) => setLook(list.filter((r): r is Row => 'w' in r)) })
  // What was just changed keeps its place in the list.
  const rows = useMemo(() => { if (!w.rows) return null; const at = new Map(Object.values(t.acts).flatMap((a) => ('w' in a.row ? [[a.row.id, a.row] as const] : []))); return [...at.values(), ...w.rows.filter((r) => !at.has(r.id))].sort((a, b) => (b.w.d?.spendCents ?? 0) - (a.w.d?.spendCents ?? 0)) }, [w.rows, t.acts])
  const n = w.rows?.length ?? 0, ready = w.ready.filter((r) => !t.acts[r.id]), open = look ?? (win && !held && ready.length ? ready : null), page = `${WASTE_PAGE}?show=wasting`, news = t.news ? [t.news.words, ...t.news.no].filter(Boolean).join(' ') : `${WAITS_SHORT}, and you can stop it.`
  return (
    <Card title="Clicks without a sale" sub={`Searches and keywords where people clicked and nobody bought.${w.rows ? ` ${w.days} days, Amazon.` : ''}`}>
      {!s.amazon ? <p className="ads-check ok"><span>{s.ebay ? <>eBay gives its searches as one sum of 30 days. The ones that only cost stand on <AdsLink className="ads-link" href="/marketing/ads/rules-automation/negative-targeting?chs=ebay">Negative targeting</AdsLink>.</> : 'Google and Meta do not tell Nexus the searches.'}</span></p>
        : w.read.error && !rows ? <NotRead what="The searches" onRetry={() => void w.read.load()}>This does not mean that no click is wasted.</NotRead> : !rows ? <Skeleton width="100%" height={260} />
        : !rows.length ? <p className="ads-check ok"><Check size={15} aria-hidden /><span>No search costs money without a sale here.</span></p> : <>
          <div className="ads-t-bigline">{w.money && <b>{w.money}</b>}<span>on {many(n, 'search or keyword', 'searches and keywords')}.{w.waiting > 0 && ` ${many(w.waiting, 'of them waits', 'of them wait')} for your yes.`}</span></div>
          <ul className="ads-t-short">{rows.slice(0, FIRST).map((r) => { const act = t.acts[r.id], name = nameOf(r.w), asks = r.group === 'waiting'; return <li key={r.id}><span className="nm"><b title={name}>{name}</b><em className="ads-t-fit">{marketName(r.w.market)} · <i title={r.w.campaign.name}>{r.w.campaign.name}</i> · {many(r.w.d?.clicks ?? 0, 'click')}</em></span><span className="vl"><b>{euro(r.w.d?.spendCents, r.w.currency)}</b></span>
            {act ? <span className="vl" role="status"><b>{act.words}</b>{act.stopAt && !act.busy ? <em><Countdown to={act.stopAt} label={(x) => `goes in ${x}`} doneLabel="sent" /></em> : null}</span> : <Button size="xs" heldReason={held ?? (t.busy ? 'One moment…' : null)} aria-label={asks ? `Yes, stop ${name}` : `${verbWord(r.w)} ${name}`} onClick={() => void (asks ? t.decide([r], true) : t.stopRows([r]))}>{asks ? 'Yes' : verbWord(r.w)}</Button>}</li> })}</ul>
          <div className="ads-o-foot">{t.can.length > 0 ? <Button variant="tonal" size="sm" heldReason={t.stopping ? 'One moment…' : null} onClick={() => void t.stop(t.can)}><Undo2 size={13} aria-hidden /> <Swap now={t.stopping ? 'Stopping…' : 'Stop what I sent'} all={['Stopping…', 'Stop what I sent']} /></Button> : <Button variant="tonal" size="sm" heldReason={held ?? (ready.length ? null : w.waiting ? 'They wait for your yes' : 'Nexus may not stop any of these')} onClick={() => setLook(ready)}><Ban size={13} aria-hidden /> Stop {ready.length === 1 ? 'it' : `these ${ready.length}`}…</Button>}<AdsLink className="ads-link ads-small" href={page}>All {n}</AdsLink><span className="ads-small ads-sub" role="status">{news}</span></div></>}
      {win && held && <Modal open size="sm" title="Stop what wastes money" onClose={() => put({ win: null })} footer={<Button variant="primary" onClick={() => put({ win: null })}>Close</Button>}><p>{NEEDS_ADS}. Ask the owner of the business.</p></Modal>}
      {open && <StopWindow rows={open} t={t} onClose={() => { setLook(null); if (win) put({ win: null }) }} />}
      {t.node}
    </Card>
  )
}
