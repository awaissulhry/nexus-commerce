'use client'

import type { OwnColumn, OwnValue } from '../../../../../lib/order-lines/schema'
import { OwnChips } from '../../../../../lib/order-lines/own-columns/OwnChips'
import { StateChip } from '../../../../../lib/order-cells/view/StateChip'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { WaitChip } from '../model'
import { useT } from '../../../../../lib/i18n/provider'
import type { OrdersSheetOrder } from '../../../../../lib/orders-sheet/model'
import type { OrderAct, WaitingButton } from '../../acts/model'
import { OrderActsMenu, WaitsButton } from '../../acts/view/RowActs'
import { LookSwitch } from '../../view/LookSwitch'
import { PortalListView } from '../../view/PortalListView'
import { PORTAL_SHEET_FILTERS, tabHolds } from '../adapter'
import { PictureButton, SentLine, SHEET_NS, WaitsChips, WithdrawnChip, type SentLineModel } from './SheetParts'

/**
 * owb-po7.4 — the design index's lab of the orders sheet's own parts (the gallery pattern of `view/CustomerCase.tsx`): the line after Send, the Withdrawn chip, and a few rows with their picture button, life word, Waits · news and Details. Draws only
 * what it is given (made-up data in `../fixtures.ts`).
 */
export interface SheetLabModel {
  readonly sent: SentLineModel | null
  /** The page's List: its rows, each with the button that waits and its menu. */
  readonly list?: readonly { readonly order: OrdersSheetOrder; readonly waits: WaitingButton | null; readonly acts: readonly OrderAct[]; readonly late?: boolean; readonly refused?: boolean }[]
  readonly withdrawn: { readonly count: number; readonly shown: boolean }
  readonly columns: readonly OwnColumn[]
  readonly rows: readonly {
    readonly id: string
    readonly title: string
    readonly life: OrderLife
    readonly waits: readonly WaitChip[]
    readonly lines: readonly Readonly<Record<string, OwnValue['value']>>[]
    readonly picture: boolean
  }[]
}

export function SheetLab({ model }: { model: SheetLabModel }) {
  const t = useT(SHEET_NS)
  if (model.list) return <ListLab list={model.list} />
  return (
    <div className="fw-pos-top">
      {model.sent ? <SentLine model={model.sent} /> : null}
      <span className="fw-pos-bar">
        <WithdrawnChip count={model.withdrawn.count} shown={model.withdrawn.shown} />
      </span>
      <ul className="fw-pos-top">
        {model.rows.map((row) => (
          <li key={row.id} className="fw-pos-bar">
            {row.picture ? <PictureButton picture={<span className="fw-pos-quiet">{row.title.slice(0, 2)}</span>} label={t('ordersSheet.picture')} onPress={() => undefined} /> : null}
            <strong>{row.title}</strong>
            <StateChip life={row.life} />
            <WaitsChips chips={row.waits} />
            <OwnChips columns={model.columns} lines={row.lines} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The List as the page draws it, without a server behind it: a press does nothing. */
function ListLab({ list }: { list: NonNullable<SheetLabModel['list']> }) {
  const t = useT(SHEET_NS)
  const by = new Map(list.map((row) => [row.order.key, row]))
  return (
    <PortalListView
      orders={list.map((row) => row.order)}
      factsOf={(key) => ({ lastNews: null, late: by.get(key)?.late ?? false, refused: by.get(key)?.refused ?? false })}
      filters={{ items: PORTAL_SHEET_FILTERS.map((id) => ({ id, words: t(`ordersSheet.filter.${id}`), count: list.filter((row) => tabHolds(id, row.order.life)).length })), active: 'ALL', onPick: () => undefined }}
      filtersEnd={<LookSwitch look="list" looks={['where', 'list', 'sheet']} onPick={() => undefined} />}
      bulk={[]}
      lateWord={t('ordersSheet.waits.LATE')}
      refusedWord={t('ordersSheet.refused')}
      loading={false}
      onOpen={() => undefined}
      actsOf={(order, touch) => {
        const row = by.get(order.key)!
        const name = order.number ?? t('ordersSheet.noSubject')
        return (
          <span className="fw-oact">
            <WaitsButton name={name} waits={row.waits} onPress={() => undefined} />
            <OrderActsMenu name={name} acts={row.acts} onAct={() => undefined} touch={touch} />
          </span>
        )
      }}
    />
  )
}
