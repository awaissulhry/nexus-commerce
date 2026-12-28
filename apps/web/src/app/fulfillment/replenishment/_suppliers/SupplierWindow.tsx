'use client'

/**
 * Suppliers — one supplier over the list: Products and costs · Details and people · Messages · Follow-ups · Orders · Score.
 * Only what they make for us is shown. A typed cost is "not saved" until the button; Undo gives the old ones back.
 */
import { useCallback, useState } from 'react'
import { Mail, Phone, Save, ShoppingCart } from 'lucide-react'
import { Banner, useActionConfirm, useToast } from '@/design-system/components'
import { DetailModal, LiveNote } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { SUPPLIERS_API, plainWords, request, wordsOf } from '../_buying/api'
import { daysFromToday, plural, relativeDay } from '../_buying/buyingWords'
import { leaveQuestion } from '../_buying/questions'
import type { SupplierRow } from '../_buying/types'
import { useWindowRead } from '../_window/useWindowRead'
import { followTone, SupplierState } from './supplierColumns'
import type { SupplierTab } from './suppliersParams'
import { SupplierDetails } from './SupplierDetails'
import { SupplierFollowUps } from './SupplierFollowUps'
import { SupplierMessages } from './SupplierMessages'
import { SupplierOrders } from './SupplierOrders'
import { ProductsTab } from './SupplierProducts'
import { SupplierScore } from './SupplierScore'
import { changedRows, toCostRows, unreadEdit, type CostEdits } from './supplierProductModel'
import type { SupplierProducts, SupplierWindowRead } from './supplierTypes'
import s from '../_buying/buying.module.css'

const month = (at: string) => new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' }).format(new Date(at))

export function SupplierWindow({ id, row, ids, tab, narrow, held, mayOrder, onTab, onGo, onClose, onOrder, onPo, onChanged }: {
  id: string; row: SupplierRow | null; ids: string[]; tab: SupplierTab; narrow: boolean; held: string | null; mayOrder: string | null
  onTab: (t: SupplierTab) => void; onGo: (id: string) => void; onClose: () => void; onOrder: (id: string) => void; onPo: (id: string) => void; onChanged: () => void
}) {
  const { toast } = useToast()
  const read = useWindowRead<SupplierWindowRead>(`${SUPPLIERS_API}/${encodeURIComponent(id)}/window`)
  const products = useWindowRead<SupplierProducts>(`${SUPPLIERS_API}/${encodeURIComponent(id)}/products-and-costs`)
  const [edits, setEdits] = useState<CostEdits>({})
  const [saving, setSaving] = useState(false)
  const { reload: again } = read; const { reload: againProducts } = products
  const reload = useCallback(() => { again(); againProducts(); onChanged() }, [again, againProducts, onChanged])
  const w = read.data
  const list = products.data
  const changed = list ? changedRows(list.rows, edits) : []
  const unread = list ? unreadEdit(list.rows, edits) : null
  const { ask: confirm, element: confirmWindow } = useActionConfirm()
  /** Typed costs belong to this supplier: they never go to the next one, and never away without a word. */
  const leave = async (go: () => void) => { if ((!changed.length && !unread) || await confirm(leaveQuestion(`${changed.length ? `${plural(changed.length, 'product')} of ${w?.supplier.name ?? 'this supplier'} ${changed.length === 1 ? 'has' : 'have'} numbers that are not saved` : unread}. Press Save to keep them.`))) go() }
  const save = async () => {
    if (!list || !changed.length || unread) return
    setSaving(true)
    try {
      const { undo } = await request<{ undo: unknown[] }>('PUT', `${SUPPLIERS_API}/${id}/products-and-costs`, { rows: toCostRows(list.rows, edits) })
      setEdits({})
      toast(<span className={s.row}>{changed.length === 1 ? 'Saved. It counts for new orders.' : `${changed.length} products saved. They count for new orders.`} <Button size="sm" onClick={() => void request('PUT', `${SUPPLIERS_API}/${id}/products-and-costs`, { rows: undo }).then(reload).catch((e) => toast(wordsOf(e), 'danger'))}>Undo</Button></span>, 'success', { duration: 12_000 })
    } catch (e) { toast(wordsOf(e), 'danger', { duration: 9000 }) } finally { setSaving(false) }
    reload()
  }
  if (!w) return <DetailModal open onClose={onClose} fixedHeight title={row?.name ?? 'Supplier'} nav={{ ids, current: id, onGo, noun: 'supplier' }} loading={!read.error} error={plainWords(read.error) ?? undefined} onRetry={read.reload} />
  const x = w.supplier
  const follow = w.followUps.find((f) => f.status === 'OPEN')
  const phone = x.phone ?? w.contacts.find((c) => c.phone)?.phone ?? null
  const state = row?.state ?? (x.isActive ? 'active' : 'paused')
  const saveWords = `Save ${plural(changed.length, changed.every((c) => c.fields.every((f) => f === 'cost')) ? 'new cost' : 'product')}`
  return (
    <><DetailModal
      open onClose={() => void leave(onClose)} fixedHeight title={<span className={s.windowTitle}>{x.name}</span>}
      subtitle={[x.country, `with us since ${month(x.since)}`, x.contactName ? `${x.contactName} is the contact` : 'no contact person yet'].filter(Boolean).join(' · ')}
      meta={(
        <>
          <SupplierState state={state} size="md" /><Tag>{x.currency}</Tag>{row && <Tag>here in {plural(row.days, 'day')}</Tag>}
          {!!row?.lateByDays && <Tag tone="warning">{plural(row.lateByDays, 'day')} late on average</Tag>}
          {row && <Tag>{plural(row.openOrders.count, 'open order')}</Tag>}
          {follow && <Tag tone={followTone(follow.dueDate) === 'bad' ? 'danger' : daysFromToday(follow.dueDate) === 0 ? 'warning' : undefined}>{relativeDay(follow.dueDate)}: <span className={s.tagWords}>{follow.words}</span></Tag>}
        </>
      )}
      nav={{ ids, current: id, onGo: (to) => void leave(() => onGo(to)), noun: 'supplier' }}
      tabs={[
        { id: 'products', label: 'Products and costs', count: list?.rows.length ?? null }, { id: 'details', label: 'Details and people', count: w.contacts.length }, { id: 'messages', label: 'Messages', count: w.messages.length },
        { id: 'follow', label: 'Follow-ups', count: w.followUps.filter((f) => f.status === 'OPEN').length }, { id: 'orders', label: 'Orders', count: w.orderCount }, { id: 'score', label: 'Score' },
      ]}
      activeTab={tab} onTabChange={(t) => onTab(t as SupplierTab)} tabsLabel="Parts of the supplier"
      footer={(
        <div className={s.foot} data-keeps-words={tab === 'products' ? '' : undefined}>
          <LiveNote updatedAt={read.at} live failed={!!read.error} reading={read.reading} />
          <Button touch={narrow} onClick={() => onTab('messages')}><Mail size={14} aria-hidden /> Message</Button>
          {phone ? <Button touch={narrow} asChild><a href={`tel:${phone.replace(/[^\d+]/g, '')}`}><Phone size={14} aria-hidden /> Call</a></Button> : <Button touch={narrow} heldReason="No phone number yet"><Phone size={14} aria-hidden /> Call</Button>}
          <span className={s.grow} />
          {(changed.length > 0 || unread) && <><Button touch={narrow} onClick={() => setEdits({})}>Undo changes</Button><Button variant="primary" touch={narrow} heldReason={held ?? (saving ? 'Saving…' : unread ?? (changed.length ? null : 'Nothing was changed'))} onClick={() => void save()}><Save size={14} aria-hidden /> <SteadyWords now={saving ? 'Saving…' : saveWords} all={[saveWords, 'Saving…']} /></Button></>}
          <Button variant={changed.length ? 'secondary' : 'primary'} touch={narrow} heldReason={mayOrder ?? (x.isActive ? null : 'This supplier is paused')} onClick={() => onOrder(id)}><ShoppingCart size={14} aria-hidden /> Order from them</Button>
        </div>
      )}
    >
      <div className={s.body}>
        {read.error && <Banner tone="warning" title="Could not refresh this supplier" action={<Button size="sm" onClick={read.reload}>Try again</Button>}>{read.error}</Banner>}
        {tab === 'products' && <ProductsTab key={id} id={id} read={products} edits={edits} onEdits={setEdits} narrow={narrow} held={held} onChanged={reload} />}
        {tab === 'details' && <SupplierDetails key={id} w={w} narrow={narrow} held={held} onChanged={reload} onGone={() => { onClose(); onChanged() }} />}
        {tab === 'messages' && <SupplierMessages key={id} w={w} narrow={narrow} held={held} onChanged={reload} onPo={onPo} />}
        {tab === 'follow' && <SupplierFollowUps key={id} w={w} narrow={narrow} held={held} onChanged={reload} />}
        {tab === 'orders' && <SupplierOrders id={id} name={x.name} narrow={narrow} onPo={onPo} />}
        {tab === 'score' && <SupplierScore id={id} w={w} row={row} narrow={narrow} onPo={onPo} onChanged={reload} />}
      </div>
    </DetailModal>
    {confirmWindow}</>
  )
}
