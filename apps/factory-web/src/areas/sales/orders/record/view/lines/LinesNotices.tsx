'use client'

import type { ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { TypedLine } from '../../../../../../lib/lines-grid/order/typed'
import type { Order } from '../../../api'
import type { OfficeClash } from '../../lines/office-model'
import type { LinesTabActions, LinesTabModel } from '../../lines-tab-model'

/**
 * F-OL-03, Session 2 PR 4 — another person saved this order while something is typed here: who, when, which lines moved (Show goes to the
 * first), and each cell both changed, with the two values and Keep mine / Take theirs. And an ask to the customer that could not be sent
 * after a save (the save stands): Ask again.
 */
export function LinesNotices({ order, tab, actions, words, rows, onShow }: { readonly order: Order; readonly tab: LinesTabModel; readonly actions?: LinesTabActions; readonly words: { readonly row: (clash: OfficeClash) => string; readonly column: (cell: string) => string; readonly mine: (clash: OfficeClash) => string; readonly theirs: (clash: OfficeClash) => string }; readonly rows: readonly TypedLine[]; readonly onShow: (lineId: string) => void }): ReactElement {
  const t = useT('orders')
  const locale = useLocale()
  const { moved } = tab
  const who = { name: moved?.by ?? t('dates.someone'), time: moved ? formatTime(moved.at, { locale }) : '' }
  const name = (lineId: string) => {
    const row = rows.find((entry) => entry.lineId === lineId)
    return row ? t('review.line', { seq: row.seq ?? '', name: row.product?.name ?? '' }) : null
  }
  return (
    <>
      {moved ? (
        <Banner
          tone="info"
          title={moved.lineIds.length > 0 ? t('save.moved', { ...who, lines: moved.lineIds.map(name).filter(Boolean).join(', ') }) : t('save.movedNone', who)}
          action={
            moved.lineIds.length > 0 ? (
              <Button size="sm" variant="quiet" onClick={() => onShow(moved.lineIds[0]!)}>
                {t('save.show')}
              </Button>
            ) : undefined
          }
          onDismiss={() => actions?.onMovedDismiss?.()}
        >
          {moved.gone > 0 ? t('save.gone', { count: moved.gone }) : undefined}
        </Banner>
      ) : null}
      {tab.clashes
        .filter((clash) => rows.some((row) => row.id === clash.rowId && row.typed[clash.cell]))
        .map((clash) => (
          <Banner
            key={`${clash.rowId}:${clash.cell}`}
            tone="warning"
            title={`${words.row(clash)} · ${words.column(clash.cell)}: ${t('lines.clash', { mine: words.mine(clash) || '—', name: who.name, theirs: words.theirs(clash) || '—' })}`}
            action={
              <>
                <Button size="sm" variant="primary" onClick={() => actions?.onKeepMine?.(clash)}>
                  {t('lines.keepMine')}
                </Button>{' '}
                <Button size="sm" onClick={() => actions?.onTakeTheirs?.(clash)}>
                  {t('lines.takeTheirs')}
                </Button>
              </>
            }
          />
        ))}
      {tab.askFailed ? (
        <Banner
          tone="warning"
          title={t('save.askFailed', { customer: order.party?.legalName ?? '' })}
          action={
            <Button size="sm" heldReason={tab.askAgainBusy ? t('held.busy') : null} onClick={() => actions?.onAskAgain?.()}>
              {t('save.askAgain')}
            </Button>
          }
          onDismiss={() => actions?.onAskDismiss?.()}
        />
      ) : null}
    </>
  )
}
