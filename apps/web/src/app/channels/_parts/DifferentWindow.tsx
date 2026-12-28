'use client'

/** "Not the same on eBay": the value there beside the value here, for each listing, and one button that sends ours. What may not go says why. */
import { useEffect, useMemo, useState } from 'react'
import { Send } from 'lucide-react'
import { Banner, EmptyState, Modal, Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { query, send, useRead } from '../_lib/api'
import type { DeskAccount, DifferentRow, DifferentView, SendPlan } from '../_lib/types'
import { accountTitle, momentWords, plural } from '../_lib/words'
import s from './windows.module.css'

const PART = 200
/** The number that goes now, when it is not the one of the comparison any more, and why nothing goes. */
function sendWords(line: SendPlan['lines'][number] | undefined, row: DifferentRow): string | null {
  if (!line) return null
  const kinds = new Set(row.values.map((v) => v.kind))
  if (kinds.has('stock') && !line.stock.sends) return line.stock.reason
  if (kinds.has('price') && !line.price.sends) return line.price.reason
  if (!kinds.has('stock') && !kinds.has('price')) return 'Texts and photos go with Publish in the product.'
  return null
}

export function DifferentWindow({ account, open, others, held, onClose, onDone }: {
  account: DeskAccount; open: boolean; /** Refused or not arrived: they stand in Problems. */ others: number; held: string | null
  onClose: () => void; onDone: (words: string) => void
}) {
  const read = useRead<DifferentView>(open ? `/channel-desk/accounts/${account.id}/different` : null)
  const [plan, setPlan] = useState<SendPlan | null>(null)
  /** Why the look or the press did not work: it stands in the open window. */
  const [refused, setRefused] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const rows = useMemo(() => read.data?.rows ?? [], [read.data])
  const values = useMemo(() => rows.filter((r) => r.values.some((v) => v.kind !== 'other')).map((r) => r.listingId).slice(0, PART), [rows])
  const stockOnly = rows.every((r) => r.values.every((v) => v.kind !== 'price'))
  useEffect(() => {
    if (!open || values.length === 0) { setPlan(null); return }
    let mine = true
    setRefused(null)
    void send<SendPlan>('POST', '/sync-logs/failing-listings/retry', { channelListingIds: values, stockOnly, dryRun: true }).then(({ data, error }) => { if (mine) { setPlan(data); setRefused(error) } })
    return () => { mine = false }
  }, [open, values, stockOnly])
  const lineOf = new Map((plan?.lines ?? []).map((l) => [l.channelListingId, l]))
  const n = plan?.totals.listings ?? 0
  const go = async () => {
    setBusy(true); setRefused(null)
    const { data, error } = await send<SendPlan>('POST', '/sync-logs/failing-listings/retry', { channelListingIds: values, stockOnly })
    setBusy(false)
    if (!data) { setRefused(error); return }
    onDone(`Our values of ${plural(data.totals.listings, 'product')} wait to go to ${account.channelName}${data.totals.nothing ? `. ${data.totals.nothing} stayed here` : ''}.`)
    onClose()
  }
  const now = new Date()
  return (
    <Modal open={open} onClose={onClose} size="lg" busy={busy} title={`Not the same on ${accountTitle(account)}`} subtitle="What the last comparison found there, and what Nexus holds."
      footer={<>
        <Button onClick={onClose}>Close</Button>
        {rows.length > 0 && <Button variant="primary" heldReason={held ?? (busy ? 'Sending…' : !plan ? (values.length ? refused ?? 'Nexus looks what may go' : 'Texts and photos go with Publish') : n === 0 ? 'None of them may go. The reason stands on each line' : null)} onClick={() => void go()}><Send size={14} aria-hidden /> Send our value{n > 1 ? ` for ${n}` : ''}</Button>}
      </>}>
      <div className={s.again}>
        {read.error && <Banner tone="danger" title="This could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner>}
        {refused && <Banner tone="danger" title="This did not work">{refused}</Banner>}
        {others > 0 && <Banner tone="info" title={`${plural(others, 'other')} ${others === 1 ? 'stands' : 'stand'} in Problems`}>The channel refused them, or they did not arrive. The button that repairs them is there.</Banner>}
        {read.loading && <Skeleton height={160} />}
        {read.data && rows.length === 0 && <EmptyState title="The comparison found no other value" description="Nexus compares by itself. When a value is not the same, it stands here." />}
        {rows.length > 0 && (
          <GridDensityProvider value="compact"><div className={s.fix}>
            <div className={s.fixHead}><span>Product</span><span>On {account.channelName}</span><span>In Nexus</span></div>
            {rows.map((r) => {
              const why = sendWords(lineOf.get(r.listingId), r)
              return (
                <div key={r.listingId} className={s.fixRow}>
                  <span className={s.who}><Thumbnail src={r.photo} alt="" /><span>
                    <Link className={s.name} href={query(`/products/${r.productId}/edit/studio`, { scope: account.channel, market: r.market === 'GLOBAL' ? null : r.market })}>{r.name}</Link>
                    <small>{r.detail} · {r.place}</small></span></span>
                  <span className={s.value} data-side={`On ${account.channelName}`}>{r.values.map((v) => <span key={v.label}>{v.label} <b>{v.theirs ?? 'Not known'}</b></span>)}<small>seen {momentWords(new Date(r.checkedAt), now)}</small></span>
                  <span className={s.value} data-side="In Nexus">{r.values.map((v) => <span key={v.label}>{v.label} <b>{v.ours ?? 'Not known'}</b></span>)}{why && <small data-tone="bad">{why}</small>}</span>
                </div>
              )
            })}
          </div></GridDensityProvider>
        )}
        {read.data && read.data.total > rows.length && <p>These are the newest {rows.length} of {read.data.total}.</p>}
      </div>
    </Modal>
  )
}
