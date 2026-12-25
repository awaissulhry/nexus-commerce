'use client'

/** The orders behind a line of "Fix first", each with its door. */
import { Modal, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { TaxFix } from '../_lib/answers'
import { count, dayWords, ownMoney, px, roomFor } from '../_lib/words'
import { Unknown } from '../_parts/parts'
import { useInsights } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'
import { orderAddress } from '../../orders/_window/orderTabs'

export function OrdersWindow({ fix, onClose }: { fix: TaxFix; onClose: () => void }) {
  const { narrow } = useInsights()
  return (
    <Modal open onClose={onClose} size="md" sheet title={fix.title} subtitle={fix.detail} footer={<Button onClick={onClose}>Close</Button>}>
      <div className={s.orders}>
        <SummaryTable label={fix.title} density={narrow ? 'roomy' : undefined} columns={narrow ? ['Order', 'Paid'] : ['Day', 'Order', 'Channel', 'Country', 'Paid, with VAT']} align={narrow ? ['left', 'right'] : ['left', 'left', 'left', 'left', 'right']} widths={narrow ? ['64%'] : ['64px', undefined, '84px', '72px', px(roomFor(fix.list.map((o) => (o.paid === null ? '' : ownMoney(o.paid, o.currency))), 110))]}
          rows={fix.list.map((o) => {
            const link = <Link key="o" href={orderAddress(o.id, 'money')} className={s.cut}>{o.number || o.id}</Link>
            const paid = o.paid === null ? <Unknown key="p" /> : <span key="p" className={f.num}>{ownMoney(o.paid, o.currency)}</span>
            return { id: o.id, cells: narrow ? [link, paid] : [dayWords(o.day), link, o.channel, o.country ?? <Unknown key="c" />, paid] }
          })} />
        {fix.orders > fix.list.length && <p className={s.note}>The first {count(fix.list.length)} of {count(fix.orders)}. All of them stand in the file &quot;All orders, one line each&quot;.</p>}
      </div>
    </Modal>
  )
}
