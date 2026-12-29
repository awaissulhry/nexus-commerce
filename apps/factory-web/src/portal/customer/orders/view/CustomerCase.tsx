'use client'

import { ReadingAskProvider, type ReadingAsk } from '../../../../lib/order-waits/reading'
import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale } from '../../../../lib/i18n/provider'
import { ORDER_PAGE_NS } from '../page-words'
import { BOX_NS } from '../../../../lib/box-receipt/model'
import { WithMessages } from '../../../../record-panels/i18n'
import { PortalShellView, type PortalShellViewModel } from '../../../shell/view/PortalShellView'
import { ThreadView, type ThreadViewModel } from '../../../shell/view/ThreadView'
import { ChatPanelView } from '../../../shell/chat/view/ChatPanelView' // owb-f1d
import { NS } from '../model'
import { OrderRecordView, type OrderRecordActions, type OrderRecordViewModel } from './OrderRecordView'
import { OrdersListView, type OrdersListViewModel } from './OrdersListView'
import { NotInAccess } from './parts'
import { RequestOrderView, type RequestOrderActions, type RequestOrderViewModel } from './RequestOrderView'

/**
 * SCR-184 as one case of the design review (B-W2b-191): the portal frame (B-W2b-173's PortalShellView, its band filled as the
 * live page fills it) around the customer's Orders & tracking list or one order, with made-up data. The live
 * pages compose the same views.
 */
export type CustomerCaseBody =
  | { kind: 'list'; model: OrdersListViewModel }
  | { kind: 'record'; model: OrderRecordViewModel; thread: ThreadViewModel | null; /* owb-po-lm4: the doors a case shows (a door is drawn only with its action) */ actions?: OrderRecordActions; /** A press is still reading this question: its buttons say "Reading…". */ reading?: ReadingAsk }
  | { kind: 'noAccess'; admins: readonly string[] }
  // owb-po5.2: a Draft or Sent order (a request) in the order's frame; owr-portal-fb: the doors a case shows (a door is drawn only with its action).
  | { kind: 'request'; model: RequestOrderViewModel; actions?: RequestOrderActions }

export interface CustomerCaseModel {
  shell: PortalShellViewModel
  body: CustomerCaseBody
}

/** A case is drawn in the page's language: its made-up words come in both. */
export type CustomerCaseBuilder = (locale: Locale) => CustomerCaseModel

export function CustomerCase({ model: build }: { model: CustomerCaseBuilder }) {
  const locale = useLocale()
  const model = build(locale)
  const body = model.body
  return (
    <WithMessages namespaces={[NS, ORDER_PAGE_NS /* owb-po5 */, BOX_NS, 'ds-words', 'portal', 'shell', 'lists']}>
      <PortalShellView model={model.shell}>
        {body.kind === 'list' ? (
          <OrdersListView model={body.model} />
        ) : body.kind === 'record' ? (
          <>
            {/* owb-po6.4 / owb-f1d: no docked conversation — a case about the conversation draws the top bar's Chat panel open at the order. */}
            <ReadingAskProvider value={body.reading ?? null}>
              <OrderRecordView model={body.model} actions={body.actions} />
            </ReadingAskProvider>
            {body.thread ? (
              <ChatPanelView model={{ open: true, record: { type: 'SalesOrder', id: body.model.record?.order.id ?? 'order', label: model.shell.band?.title ?? null }, state: 'ready', rows: [] }}>
                <ThreadView model={body.thread} />
              </ChatPanelView>
            ) : null}
          </>
        ) : body.kind === 'request' ? (
          <RequestOrderView model={body.model} actions={body.actions} />
        ) : (
          <NotInAccess admins={body.admins} homeHref={model.shell.prefix} />
        )}
      </PortalShellView>
    </WithMessages>
  )
}
