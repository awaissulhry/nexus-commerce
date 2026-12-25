'use client'

/** What a rule, a schedule or a person changed: one line each, the changes of one check together, and the way back for one or for a whole check. */
import { useMemo, useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { plainWords } from '../../_shared/serverWords'
import { AdsLink } from '../../_frame'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call, useRead } from '../../rules-automation/dayparting/_data/api'
import { whenSaid } from '../../rules-automation/dayparting/_model/clock'
import { NotRead, ReadingLines } from '../states'
import { checksOf, moneyChanges, STATE_SAID, type ChangeRow, type MoneyChange } from './changes'
import { many } from './format'
import { WhoTag } from './parts'
import { Review, type Results } from './Review'
import { Table } from './Fit'

const MOST = 500, DAY = 86_400_000
/** `ask`: whose changes ("originKind=rule&originId=…", "campaignId=…"). `days`: the choices; the first is the start. */
export function Changes({ ask, days, currencyOf, held, empty, why = true, places, onChanged, one }: {
  ask: string; days: readonly number[]; currencyOf: (campaignId: string) => string | null | undefined; held: string | null; empty: string; why?: boolean
  /** Only changes of places, or only budgets. */
  places: boolean; onChanged?: () => void
  /** The history of one campaign: its name is not said again, but who changed it. */
  one?: boolean
}) {
  const [n, setN] = useState(days[0]!), [all, setAll] = useState(false), [back, setBack] = useState<MoneyChange[] | null>(null)
  const from = useMemo(() => new Date(Math.floor(Date.now() / 60_000) * 60_000 - n * DAY).toISOString(), [n])
  const read = useRead<{ items: ChangeRow[] }>(`changes?${ask}&from=${encodeURIComponent(from)}&limit=${MOST}`, { keep: false })
  const list = useMemo(() => (read.data ? moneyChanges(read.data.items, currencyOf).filter((c) => !!c.place === places) : null), [read.data, currencyOf, places]), checks = useMemo(() => checksOf(list ?? []), [list])
  const shown = all ? checks : checks.slice(0, 12), change = (c: MoneyChange) => `${c.place ? `${c.place} ` : ''}${c.from} → ${c.to}`
  const button = (cs: MoneyChange[], words: string) => <Button size="sm" heldReason={held} onClick={() => setBack(cs)}><Undo2 size={13} aria-hidden /> {words}</Button>
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row">{days.length > 1 && <SegmentedControl size="sm" ariaLabel="Days" value={String(n)} onChange={(v) => { setN(Number(v)); setAll(false) }} options={days.map((d) => ({ value: String(d), label: `${d} days` }))} />}{list && <span className="ads-sub ads-grow"><b>{list.length.toLocaleString('en-GB')}</b> {list.length === 1 ? 'change' : 'changes'} in {n} days{read.data!.items.length >= MOST && `, the newest ${MOST} are shown`}</span>}</div>
      {read.error && !list ? <NotRead what="The changes" onRetry={() => void read.again()}>They may still be there.</NotRead> : !list ? <ReadingLines rows={4} label="the changes" /> : !list.length ? <p className="ads-sub">{empty}</p> : (
        <Table label="Changes" density="roomy" stackOnPhone columns={one ? ['When', 'Place', 'From → to', 'Who', 'Why', 'At Amazon', ''] : ['When', 'Campaign', 'From → to', ...(why ? ['Why'] : []), 'At Amazon', '']} widths={one ? ['13%', '15%', '14%', '16%', '17%', '11%', '14%'] : why ? ['14%', '26%', '18%', '18%', '10%', '14%'] : ['16%', '34%', '22%', '12%', '16%']} align={one ? [undefined, undefined, undefined, undefined, undefined, undefined, 'right'] : [undefined, undefined, undefined, ...(why ? [undefined] : []), undefined, 'right']}
          rows={shown.flatMap((k) => {
            const together = k.changes.length > 1, open = k.changes.filter((c) => c.back)
            return [
              ...(together ? [{ id: k.id, tone: 'muted' as const, cells: [<b key="w">{whenSaid(k.at)}</b>, <b key="n">{many(k.changes.length, 'change')} {one ? 'at once' : 'in one check'}</b>, '', ...(one ? [''] : []), ...(why || one ? [''] : []), '', open.length > 1 ? <span key="b">{button(open, `Take back all ${open.length}…`)}</span> : ''] }] : []),
              ...k.changes.map((c) => ({ id: c.id, cells: [
                together ? '' : whenSaid(c.at), one ? <b key="p">{c.place ?? 'Budget a day'}</b> : c.campaignId ? <AdsLink key="n" className="ads-link" href={`/marketing/ads/campaigns/${c.campaignId}`}>{c.name}</AdsLink> : c.name, <span key="c">{one ? `${c.from} → ${c.to}` : change(c)}</span>, ...(one ? [<WhoTag key="o" who={c.who} title={c.by} />] : []), ...(why || one ? [<span key="y" className="ads-m-wrapall" title={c.why}>{c.why.length > 90 ? `${c.why.slice(0, 88)}…` : c.why || '–'}</span>] : []),
                c.state ? <span key="s" title={c.error ?? undefined}><Tag tone={STATE_SAID[c.state].tone}>{STATE_SAID[c.state].word}</Tag></span> : <span key="s" className="ads-muted" title="No answer of Amazon is written down for it">Not known</span>,
                c.back ? button([c], 'Take back…') : <span key="u" className="ads-small ads-muted">{c.blocked}</span>,
              ] })),
            ]
          })} />
      )}
      {checks.length > shown.length && <div><Button size="sm" onClick={() => setAll(true)}>Show {many(checks.length - shown.length, 'older check')}</Button></div>}
      {back && <BackWindow changes={back} event={places ? 'ads.placement.changed' : 'ads.rule.changed'} onSent={() => { void read.again(); onChanged?.() }} onClose={() => setBack(null)} />}
    </div>
  )
}

/** The old value of each of these goes back, line by line. */
export function BackWindow({ changes, event, onSent, onClose }: { changes: readonly MoneyChange[]; event: Parameters<typeof emitAdsChange>[0]; onSent: () => void; onClose: () => void }) {
  const [back] = useState(changes)
  return <Review title={back.length === 1 ? 'Take back 1 change' : `Take back ${back.length} changes`} summary="The old value goes back to Amazon in about 1 minute. A value that somebody changed later stays." saveLabel={`Take back ${back.length}`} doneVerb="taken back" changes={back.map((c) => ({ id: c.id, where: c.name, what: c.place ?? 'Budget a day', now: c.to, next: c.from }))}
    send={async () => {
      const out: Results = {}
      for (const c of back) { const r = await call<{ reversed?: number; reason?: string }>('POST', `changes/${encodeURIComponent(c.back!)}/undo`, {}); out[c.id] = r.ok && r.body?.reversed ? { ok: true, words: `Back to ${c.from}, on its way` } : { ok: false, words: r.body?.reason || r.error || 'It was not taken back' } }
      emitAdsChange(event)
      return out
    }}
    onSent={onSent} onClose={onClose} />
}

/** Changes of many campaigns by many hands, one line each: who, why, if it arrived, and what can still be done. */
export function ChangeList({ changes, held, onChanged }: { changes: readonly MoneyChange[]; held: string | null; onChanged: () => void }) {
  const [back, setBack] = useState<MoneyChange[] | null>(null), [why, setWhy] = useState<MoneyChange | null>(null)
  const act = (c: MoneyChange) => (c.back ? <Button key="u" size="sm" heldReason={held} onClick={() => setBack([c])}><Undo2 size={13} aria-hidden /> Take back…</Button> : c.state === 'failed' ? <Button key="u" size="sm" onClick={() => setWhy(c)}>Why?</Button> : <span key="u" className="ads-small ads-muted">{c.blocked}</span>)
  return <>
    <Table label="Who moved the money" density="roomy" stackOnPhone columns={['When', 'Campaign', 'From → to', 'Who', 'Why', 'At Amazon', '']} widths={['12%', '23%', '14%', '15%', '14%', '10%', '12%']} align={[undefined, undefined, undefined, undefined, undefined, undefined, 'right']}
      rows={changes.map((c) => ({ id: c.id, cells: [whenSaid(c.at), c.campaignId ? <AdsLink key="n" className="ads-link" href={`/marketing/ads/campaigns/${c.campaignId}`}>{c.name}</AdsLink> : c.name, <span key="v">{c.from} → <b>{c.to}</b></span>, <span key="w" className="ads-two-line"><span><WhoTag who={c.who} /></span>{c.by && !['You', c.who].includes(c.by) && !/^manual\b/.test(c.by) && <em>{c.by}</em>}</span>, c.why ? <span key="y" className="ads-m-wrapall" title={c.why}>{c.why.length > 90 ? `${c.why.slice(0, 88)}…` : c.why}</span> : <span key="y" className="ads-muted">No reason written</span>, c.state ? <Tag key="s" tone={STATE_SAID[c.state].tone}>{STATE_SAID[c.state].word}</Tag> : <span key="s" className="ads-muted" title="No answer of Amazon is written down for it">Not known</span>, act(c)] }))} />
    {why && <Modal open onClose={() => setWhy(null)} size="md" title="Refused: nothing was sent" subtitle={`${why.name}, ${whenSaid(why.at)}`} footer={<><span className="ads-grow" /><Button variant="primary" onClick={() => setWhy(null)}>Close</Button></>}><p>{why.from} → {why.to}. {why.error ? plainWords(why.error) || why.error : 'Nexus wrote down no reason.'}</p><p className="ads-sub">{why.from} stayed. A rule or a helper counts again at its next look.</p></Modal>}
    {back && <BackWindow changes={back} event="ads.budget.changed" onSent={onChanged} onClose={() => setBack(null)} />}
  </>
}
