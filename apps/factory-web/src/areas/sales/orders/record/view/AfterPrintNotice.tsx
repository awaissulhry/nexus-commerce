'use client'

import { useState } from 'react'
import { Check, Printer, TriangleAlert } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { orderFilesOf } from '../../../../../lib/record-thread/files-view/model'
import { FILES_VIEW_NS } from '../../../../../lib/record-thread/files-view/view/FilesView'
import { afterPrintNoticeOf, type AfterPrintChange } from '../../../../../lib/record-thread/files-view/tiles'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { Order } from '../../api'
import { printAgainShownOf } from '../print/model'
import { PrintAgainWindow } from '../print/PrintAgainWindow'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'

/**
 * s3-files (N31; contract § 5; picture 14): the customer changed a file after the print — ONE notice above "Waiting for files", office
 * only: "<customer> replaced <file> after the print. Check the papers." [Print again…] (today's window, only where Print again… is
 * offered) [Seen] (`see`: the container's `POST /sales/orders/:orderId/file-change-seen`, only where it is given; then `onSeen`: the order
 * is read again and the notice goes). No change: nothing. A view: it fetches nothing itself (check-view-boundaries).
 */
export function AfterPrintNotice({ change, orderId, companyId, customer, files, mayPrintAgain, see, onSeen }: { change: AfterPrintChange | null | undefined; orderId: string; companyId: string; customer: string | null; files: readonly { readonly id: string; readonly name: string }[] | null; mayPrintAgain: boolean; see?: (() => Promise<unknown>) | undefined; onSeen?: (() => void) | undefined }) {
  const t = useT(FILES_VIEW_NS)
  const [again, setAgain] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [seenAt, setSeenAt] = useState<string | null>(null)
  const notice = afterPrintNoticeOf(change, files, customer ?? t('tiles.after.customer'))
  if (!notice || !change || seenAt === change.at) return null
  const seen = () => {
    if (busy || !see) return
    setBusy(true)
    setFailed(false)
    see()
      .then(() => {
        setSeenAt(change.at)
        onSeen?.()
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false))
  }
  return (
    <section className="fw-of-after" aria-label={t('tiles.after.label')}>
      <Banner
        tone="warning"
        icon={<TriangleAlert size={18} aria-hidden />}
        title={t(notice.key, notice.params)}
        action={
          <span className="fw-of-after-acts">
            {mayPrintAgain ? (
              <Button size="sm" aria-haspopup="dialog" onClick={() => setAgain(true)}>
                <Printer size={14} aria-hidden /> {t('tiles.after.printAgain')}
              </Button>
            ) : null}
            {see ? (
              <Button size="sm" heldReason={busy ? t('acts.held.busy') : null} onClick={seen}>
                <Check size={14} aria-hidden /> {t('tiles.after.seen')}
              </Button>
            ) : null}
          </span>
        }
      >
        {t('tiles.after.check')}
        {failed ? <span role="alert"> {t('tiles.after.seenFailed')}</span> : null}
      </Banner>
      {mayPrintAgain ? <PrintAgainWindow open={again} onClose={() => setAgain(false)} companyId={companyId} orderId={orderId} /> : null}
    </section>
  )
}

/**
 * s3-after-print (plan § 2, N11 "after Print"): the order page's ONE mount of the notice — the same on Files and at the top of Overview:
 * the order read's change, Print again… by the door's own rule, the one [Seen]; then the order is read again and it goes on both.
 */
export function OrderAfterPrintNotice({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions | undefined }) {
  if (!order.customerFileChangedAfterPrint) return null
  return (
    <WithMessages namespaces={[FILES_VIEW_NS]}>
      <AfterPrintNotice
        change={order.customerFileChangedAfterPrint}
        orderId={order.id}
        companyId={order.companyId}
        customer={order.party ? customerNameOf(order.party) : null}
        files={model.files?.read ? orderFilesOf(model.files.read) : null}
        mayPrintAgain={printAgainShownOf({ status: order.status, printedAt: order.chain.printedAt }, !!model.can.printStart)}
        see={actions?.files?.onFileChangeSeen}
        onSeen={actions?.onReload}
      />
    </WithMessages>
  )
}
