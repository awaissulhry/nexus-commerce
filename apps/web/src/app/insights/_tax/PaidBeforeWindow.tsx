'use client'

/**
 * Money that went back before Nexus could prove it, without a credit note number. The version before 25 December 2026 called a
 * refund paid at once; now it has the true day, and no number by itself: a number of today for money of months ago would stand in
 * the wrong period. The accountant decides; a row goes when a person takes the number. What Amazon wrote can be without the VAT,
 * so the two amounts stand beside each other and are never subtracted.
 */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { orderAddress } from '../../orders/_window/orderTabs'
import type { TaxAnswer } from '../_lib/answers'
import { saveFile, tabPath } from '../_lib/api'
import { ownMoney, plural, px, rangeWords, roomFor } from '../_lib/words'
import { useInsights } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'

export function PaidBeforeWindow({ rows, words, query, heldExport, onClose }: { rows: TaxAnswer['paidBefore']; words: string; query: Record<string, string>; heldExport: string | null; onClose: () => void }) {
  const { narrow } = useInsights()
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const save = async () => { setSaving(true); setProblem(await saveFile(tabPath('/tax/export/paid-before', query), 'paid-back-before.csv')); setSaving(false) }
  const day = (d: string) => rangeWords(d, d, { year: true })
  const money = (cents: number, currency: string) => <span className={f.num}>{ownMoney(cents, currency)}</span>
  return (
    <Modal open onClose={onClose} size="lg" sheet title="Paid back before, without a number" subtitle={`${words}, ${plural(rows.length, 'refund')}`}
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={heldExport ?? (saving ? 'Making the file…' : null)} onClick={() => void save()}><Download size={14} aria-hidden /> <SteadyWords now={saving ? 'Making the file…' : 'Download for the accountant'} all={['Download for the accountant', 'Making the file…']} /></Button></>}>
      <div className={s.orders}>
        {problem && <Banner tone="danger" title="The file was not made">{problem}</Banner>}
        <p className={s.note}>This money went back on the day beside it. It has no credit note number, and Nexus gives it none by itself. Ask your accountant. When you take the number in the return, the line goes.</p>
        <SummaryTable label="Paid back before, without a number" density={narrow ? 'roomy' : undefined} columns={narrow ? ['Refund', 'Written, and by Amazon'] : ['Day', 'Order', 'Return', 'Channel', 'A person wrote', 'Amazon says']} align={narrow ? ['left', 'right'] : ['left', 'left', 'left', 'left', 'right', 'right']} widths={narrow ? ['56%'] : ['96px', undefined, '132px', '84px', px(roomFor(rows.map((r) => ownMoney(r.amountCents, r.currencyCode)), 104)), px(roomFor(rows.map((r) => ownMoney(r.amazonCents ?? 0, r.currencyCode)), 104))]}
          rows={rows.map((r) => {
            const order = r.orderId ? <Link key="o" href={orderAddress(r.orderId, 'money')} className={s.cut}>{r.orderNumber ?? 'Open'}</Link> : 'No order'
            const amazon = r.amazonCents === null ? <span className={f.quiet}>—</span> : money(r.amazonCents, r.currencyCode)
            return { id: r.refundId, cells: narrow ? [<span key="n">{order}<span className={f.small}>{day(r.day)} · {r.channel}</span></span>, <span key="m">{money(r.amountCents, r.currencyCode)}<br />{amazon}</span>] : [day(r.day), order, r.rmaNumber ?? '—', r.channel, money(r.amountCents, r.currencyCode), amazon] }
          })} />
        <p className={s.note}>Amazon can write its amount without the VAT. So the two can differ, and that alone is no mistake.</p>
      </div>
    </Modal>
  )
}
