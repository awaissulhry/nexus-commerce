'use client'

import { Banner, Card } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import type { BoxAct, Boxes } from '../../../../../lib/box-receipt/api'
import { BOX_NS, type BoxFailure } from '../../../../../lib/box-receipt/model'
import { BoxList } from '../../../../../lib/box-receipt/view/BoxList'
import { useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'

export interface BoxesCardModel {
  /** null: not read yet. */
  readonly boxes: Boxes | null
  readonly failed: boolean
  readonly busy: string | null
  readonly failure: BoxFailure | null
}
export interface BoxesCardActions {
  readonly onRetry: () => void
  readonly onAct: (act: BoxAct) => void
}

/** The shipment record's card "Boxes received" (Design 2: the same list as the portal order's). */
export function BoxesCardView({ model, actions }: { model: BoxesCardModel; actions?: BoxesCardActions }) {
  if (model.boxes?.boxes.length === 0) return null
  return (
    <WithMessages namespaces={[BOX_NS]}>
      {/* The whole row of the tab's card grid: the list needs the width. */}
      <div style={{ gridColumn: '1 / -1', minWidth: 0 }}>
        <Body model={model} actions={actions} />
      </div>
    </WithMessages>
  )
}

function Body({ model, actions }: { model: BoxesCardModel; actions?: BoxesCardActions }) {
  const t = useT(BOX_NS)
  return (
    <Card header={t('card.title')} headingLevel={2} description={t('card.what')}>
      {model.boxes ? (
        <BoxList boxes={model.boxes} door="office" busy={model.busy} failure={model.failure} onAct={actions?.onAct} />
      ) : model.failed ? (
        <Banner tone="danger" title={t('card.failed')} action={<Button size="sm" onClick={() => actions?.onRetry()}>{t('retry')}</Button>} />
      ) : (
        <div aria-busy="true">
          <Skeleton height={44} />
          <p role="status">{t('card.loading')}</p>
        </div>
      )}
    </Card>
  )
}
