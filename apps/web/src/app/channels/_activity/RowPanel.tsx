'use client'

/** One row at the side: what it means and what helps, the channel's own words, step by step, and the message itself without keys. */
import { ChevronDown, ChevronUp, Copy, ExternalLink, RotateCcw } from 'lucide-react'
import { Banner, Drawer, KeyValue, Timeline } from '@/design-system/components'
import { ChangeValue } from '@/design-system/grid'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { query, seg, useRead } from '../_lib/api'
import type { ActivityDetail, ActivityRow } from '../_lib/types'
import { changeLine, clock, dayWords, momentWords, plural } from '../_lib/words'
import { toneOf } from '../_parts/stateTone'
import s from '../activity/activity.module.css'

const VERB = { cancel: 'Cancel', again: 'Send again', read: 'Read again', run: 'Run now' } as const
const STEP = { plain: 'neutral', info: 'info', bad: 'danger', good: 'success' } as const
const text = (value: unknown): string | null => (value === null || value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value, null, 2))

export function RowPanel({ row, first, last, held, mode, onGo, onClose, onAct, onProduct, onDone }: {
  row: ActivityRow; first: boolean; last: boolean; held: string | null; mode: 'embedded' | 'modal'; onGo: (step: number) => void; onClose: () => void; onAct: () => void; onProduct: (id: string) => void; onDone: (words: string) => void
}) {
  const { data, error, reload } = useRead<ActivityDetail>(`/channel-desk/activity/${row.kind}/${seg(row.id)}`)
  const at = new Date(row.at), now = new Date()
  const change = row.what.change
  const sent = text(data?.raw?.sent), got = text(data?.raw?.got)
  const copy = async () => {
    // Without keys, and without the message itself: it can hold the name of a buyer.
    const lines = [`${row.title} (${row.detail})`, `${row.place}, ${dayWords(at, now)} ${clock(at)}, ${row.word}`, change ? `${change.kind}: ${change.from ?? 'empty'} -> ${change.to ?? 'empty'} ${change.currency ?? ''}` : null, data?.says ? `${data.says.who}: "${data.says.text}" ${data.says.code ?? ''}` : row.what.words, ...(data?.facts ?? []).map((f) => `${f.label}: ${f.value}`), `Row: ${row.kind} ${row.id}`]
    try { await navigator.clipboard.writeText(lines.filter(Boolean).join('\n')); onDone('Copied, without keys and names of buyers.') } catch { onDone('The browser did not allow it. Mark the words and copy them.') }
  }
  const Verdict = (
    <div className={s.verdict} data-tone={row.state === 'bad' ? (row.word === 'Refused' ? 'warning' : 'danger') : undefined}>
      <span className={s.verdictTop}><Pill tone={toneOf(row)} dot>{row.word}</Pill>{change && <ChangeValue changes={[changeLine({ label: change.kind === 'price' ? 'Price' : 'Stock', from: change.from, to: change.to, currency: change.currency })]} />}</span>
      <p>{data?.means ?? (row.state === 'bad' ? row.what.words : change ? 'All right.' : row.what.words) ?? 'All right.'}</p>
      {(row.act || row.productId) && (
        <span className={s.verdictDo}>
          {row.act && <Button size="sm" variant={row.act === 'again' ? 'primary' : 'secondary'} heldReason={held} onClick={onAct}><RotateCcw size={13} aria-hidden /> {VERB[row.act]}</Button>}
          {row.productId && <Button size="sm" asChild><Link href={query(`/products/${row.productId}/edit/studio`, { scope: row.channel, market: /^[A-Z]{2}$/.test(row.place.slice(-2)) ? row.place.slice(-2) : null })}><ExternalLink size={13} aria-hidden /> Open the product</Link></Button>}
        </span>
      )}
    </div>
  )
  return (
    <Drawer open mode={mode} onClose={onClose} title={row.title} subtitle={[row.place, row.detail].filter(Boolean).join(' · ')}
      footer={<>
        <Button size="sm" aria-label="Previous row" title="Previous row (K)" heldReason={first ? 'This is the first row' : null} onClick={() => onGo(-1)}><ChevronUp size={14} aria-hidden /></Button>
        <Button size="sm" aria-label="Next row" title="Next row (J)" heldReason={last ? 'This is the last row' : null} onClick={() => onGo(1)}><ChevronDown size={14} aria-hidden /></Button>
        <span className={s.grow} />
        <Button size="sm" onClick={() => void copy()}><Copy size={13} aria-hidden /> Copy for support</Button>
      </>}>
      <div className={s.detail}>
        {Verdict}
        {error && <Banner tone="danger" title="The rest could not be read" action={<Button size="sm" onClick={() => void reload()}>Try again</Button>}>{error}</Banner>}
        {!data && !error && <Skeleton height={220} />}
        {data?.says && <blockquote className={s.quote}>“{data.says.text}”<cite>{[data.says.who, data.says.code && `code ${data.says.code}`].filter(Boolean).join(', ')}</cite></blockquote>}
        {!!data?.steps.length && <><h4>Step by step</h4><Timeline label="What happened" steps={data.steps.map((x, i) => ({ key: String(i), label: x.words, tone: STEP[x.tone], when: momentWords(new Date(x.at), now) }))} /></>}
        {data && (data.facts.length > 0 || data.sameProduct > 0) && <KeyValue columns={2} dense items={[...data.facts, ...(data.sameProduct > 0 ? [{ label: 'Same product today', value: <Button size="sm" variant="link" onClick={() => onProduct(row.productId!)}>{plural(data.sameProduct, 'more row', 'more rows')}</Button> }] : [])]} />}
        {sent && <><h4>What we sent</h4><pre className={s.raw} tabIndex={0}>{sent}</pre></>}
        {got && <><h4>{row.kind === 'incoming' ? 'What came in' : 'What came back'}</h4><pre className={s.raw} tabIndex={0}>{got}</pre></>}
        {data?.rawHeld && <p className={s.savedLabel}>{data.rawHeld}</p>}
      </div>
    </Drawer>
  )
}
