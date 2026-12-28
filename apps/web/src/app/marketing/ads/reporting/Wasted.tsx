'use client'

/**
 * Reporting › Business › Wasted money: what costs and brings no order, from the same list as the page Negative targeting. One press
 * stops it there, and can be stopped itself for some seconds; a search that sold somewhere else is looked at first.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Ban } from 'lucide-react'
import { Button, Skeleton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, marketName, type Where } from '../_frame'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { whereAsked } from '../_parts/whereAsked'
import { useWriteBlockOf } from '../_shell/WriteBlocked'
import { dayWords } from '../campaigns/_manager/format'
import { cash, plural } from '../rules-automation/_searches/words'
import { ActCell, NewsLine, Two } from '../rules-automation/_searches/parts'
import { fits, holds, nameOf, rowOf, verbWord, wastedOf, type Row } from '../rules-automation/negative-targeting/waste/rows'
import { StopWindow } from '../rules-automation/negative-targeting/waste/StopWindow'
import { useWasteTasks, type Any, type Kind } from '../rules-automation/negative-targeting/waste/useWasteTasks'
import { readRows } from '../rules-automation/negative-targeting/waste/wasteApi'
import type { WasteRow } from '../rules-automation/negative-targeting/waste/wasteTypes'

const PAGE = '/marketing/ads/rules-automation/negative-targeting', SHOWN = 5

export function Wasted({ where }: { where: Where }) {
  const asked = whereAsked('amazon', where), one = asked.markets?.length === 1 ? asked.markets[0]! : 'all', only = asked.markets?.join() ?? null, on = where.ready && asked.on
  const [got, setGot] = useState<{ rows: WasteRow[]; cut: boolean } | null>(null), [error, setError] = useState<string | null>(null), [win, setWin] = useState<Row[] | null>(null)
  const load = useCallback(async () => { try { const a = await readRows({ market: one, show: 'wasting' }); setGot({ rows: a.rows, cut: a.cut }); setError(null) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }, [one])
  useEffect(() => { if (on) void load() }, [on, load])
  const t = useWasteTasks({ after: load, late: 'You can take it back in Negative targeting, under “Stopped”.', onLook: (list: Any[]) => setWin(list.filter((x): x is Row => 'w' in x)) })
  const blocks = useWriteBlockOf(), held = usePermission('ads.campaigns.manage') ? null : 'Needs the permission to change campaigns'
  const rows = useMemo(() => got?.rows.filter((w) => only === null || only.split(',').includes(w.market)).map((w) => rowOf(w, blocks([w.market]))).filter((r) => fits(r, 'wasting')) ?? null, [got, only, blocks])
  const can = useMemo(() => rows?.filter((r) => r.group === 'wasting' && !holds(r.w)).sort((a, b) => (b.w.d?.spendCents ?? 0) - (a.w.d?.spendCents ?? 0)) ?? [], [rows]), [first, setFirst] = useState<Row[] | null>(null)
  // The rows of the first look stay while something on them is on its way: a row that is stopped says so in its own place.
  const busy = t.busy || t.can.length > 0
  useEffect(() => { if (rows && !busy) setFirst(can.slice(0, SHOWN)) }, [rows, can, busy])
  const more = <Button size="sm" asChild><AdsLink href={PAGE}>See all</AdsLink></Button>
  if (!asked.on && where.ready) return <Card title="Wasted money" sub="Searches that cost and brought no order."><p className="ads-sub">This list is made for Amazon.{where.has('ebay') ? ' The searches of eBay stand in the Ad Manager.' : ' Google and Meta are only read.'}</p>{where.has('ebay') && <div><Button size="sm" asChild><AdsLink href="/marketing/ads/campaigns?chs=ebay&level=searches&job=clicks_no_sale">Searches with clicks and no sale</AdsLink></Button></div>}</Card>
  if (error && !got) return <Card title="Wasted money"><NotRead what="What is wasted" onRetry={() => void load()}>{error}</NotRead></Card>
  if (!rows || !first) return <Card title="Wasted money" sub="Searches that cost and brought no order."><Skeleton height={260} /></Card>
  const test = rows.find((r) => r.w.test)?.w.test, sum = wastedOf(rows), left = first.filter((r) => !t.acts[r.id])
  return (
    <Card title="Wasted money" sub={rows.length ? `${plural(rows.length, 'line')} of Amazon${got!.cut ? ' and more' : ''} cost ${sum ?? 'money'} in ${test?.windowDays ?? 60} days and brought no order.${test?.settledThrough ? ` Counted until ${dayWords(test.settledThrough)}: later orders may still come.` : ''}` : 'Searches that cost and brought no order.'}
      right={<div className="ads-row tight">{first.length > 1 && <Button size="sm" heldReason={held ?? (left.length ? null : 'Nothing is left to stop here')} onClick={() => void t.stopRows(left)}><Ban size={13} aria-hidden /> Stop these {left.length || first.length}</Button>}{more}</div>}>
      <NewsLine<Any, Kind> t={t} />
      {!rows.length ? <p className="ads-check ok">Nothing is wasted here now.</p>
        : !first.length ? <p className="ads-sub">Nothing of it can be stopped with one press now: some wait for your yes, others have a reason to stay. Negative targeting says it for each.</p>
          : <Table narrow label="Wasted money" columns={['What', 'Clicks', 'Cost', '']} widths={['52%', '12%', '15%', '21%']} align={[undefined, 'right', 'right', 'right']} rows={first.map((r) => { const act = t.acts[r.id]; return { id: r.id, cells: [<Two key="w" a={nameOf(r.w)} b={`${r.w.campaign.name} · ${marketName(r.w.market)}`} />, r.w.d?.clicks ?? '–', cash(r.w, r.w.d?.spendCents), act ? <ActCell key="a" act={act} /> : <Button key="b" size="sm" heldReason={held} onClick={() => void t.stopRows([r])}>{verbWord(r.w)}</Button>] } })} />}
      <p className="ads-small ads-sub">No sale is not the same as a loss. What a sale leaves for you stands beside this.</p>
      {win && <StopWindow rows={win} t={t} onClose={() => setWin(null)} />}
      {t.node}
    </Card>
  )
}
