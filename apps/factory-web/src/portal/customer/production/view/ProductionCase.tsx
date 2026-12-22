'use client'

import { useMemo, useState } from 'react'
import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { PortalShellView, type PortalShellViewModel } from '../../../shell/view/PortalShellView'
import type { OrderAct } from '../../orders/acts/model'
import { OrderActsMenu } from '../../orders/acts/view/RowActs'
import { NS as ORDERS_NS } from '../../orders/model'
import type { ProductionBoard } from '../api'
import { ProductionBoardView } from '../board/view/ProductionBoardView'
import { NS } from '../model'
import { ReportProblemDialog, type ReportProblemModel } from '../problem/view/ReportProblemDialog'
import { AskManyReview, type AskManyReviewModel } from './AskManyReview'
import { BulkReview, type BulkReviewModel } from './BulkReview'
import { UrgentOrderDialog, type UrgentOrderDialogModel } from './UrgentOrderDialog'

/**
 * "Where it is" and the windows of its acts as cases of the design review: the portal frame around the board, with made-up data. A card's
 * menu opens the window the live page opens, and Esc or Cancel closes it again. Nothing is sent from here.
 */
export interface ProductionCaseModel {
  readonly shell: PortalShellViewModel
  readonly board: ProductionBoard | null
  readonly acts: readonly OrderAct[]
  readonly packagesHref: string | null
  readonly prefix: string
  /** The window open at first. */
  readonly open: 'review' | 'done' | 'ask' | 'problem' | 'dialog' | null
  readonly windows: { readonly review: BulkReviewModel; readonly done: BulkReviewModel; readonly ask: AskManyReviewModel; readonly problem: ReportProblemModel; readonly dialog: UrgentOrderDialogModel }
}

/** A case is drawn in the page's language: its made-up words come in both. */
export type ProductionCaseBuilder = (locale: Locale) => ProductionCaseModel

export function ProductionCase({ model: build }: { model: ProductionCaseBuilder }) {
  const locale = useLocale()
  const built = useMemo(() => build(locale), [build, locale])
  return (
    <WithMessages namespaces={[NS, ORDERS_NS, 'portal-order-acts', 'ds-words', 'portal', 'shell', 'lists']}>
      <CaseState key={locale} built={built} />
    </WithMessages>
  )
}

function CaseState({ built }: { built: ProductionCaseModel }) {
  const [open, setOpen] = useState(built.open)
  const close = { onClose: () => setOpen(null) }
  const { windows } = built
  return (
    <PortalShellView model={built.shell}>
      <ProductionBoardView
        model={{ board: built.board, prefix: built.prefix, updates: 0, pictures: null, packagesHref: built.packagesHref }}
        actions={{ onOpen: () => undefined }}
        menuOf={(_row, name) => <OrderActsMenu name={name} acts={built.acts} onAct={(id) => setOpen(id === 'SOONER' ? 'review' : id === 'WAIT' ? 'ask' : id === 'WRONG' ? 'problem' : null)} />}
      />
      {open === 'review' || open === 'done' ? <BulkReview model={windows[open]} actions={close} /> : null}
      {open === 'ask' ? <AskManyReview model={windows.ask} actions={close} /> : null}
      {open === 'problem' ? <ReportProblemDialog model={windows.problem} actions={close} /> : null}
      {open === 'dialog' ? <UrgentOrderDialog model={windows.dialog} rows={built.board?.items ?? []} actions={close} /> : null}
    </PortalShellView>
  )
}
