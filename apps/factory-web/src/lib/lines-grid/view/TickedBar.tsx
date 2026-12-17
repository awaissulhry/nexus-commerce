'use client'

import type { ReactElement } from 'react'
import { Copy, Trash2, Undo2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { GridSelectionActions, SelectionLabel } from '@nexus/ui/grid'
import { useT } from '../../i18n/provider'
import { LINES_GRID_NS, type GridRow, type GridRowActions } from '../model'

/**
 * The bar of the ticked rows, in the grid and over a phone's cards: "Copy 3", "Take out 3", and "Put back 2" for those taken out here and
 * not sent yet — so no press does nothing. Each press takes the ticks away.
 */
export function TickedBar<R>({ rows, actions, untick }: { readonly rows: readonly GridRow<R>[]; readonly actions: GridRowActions<R>; readonly untick: () => void }): ReactElement {
  const t = useT(LINES_GRID_NS)
  const { onCopyMany: copies, onTakeOutMany: takesOut, out } = actions
  const areOut = out ? rows.filter(out.is) : []
  const areIn = rows.filter((row) => !areOut.includes(row))
  const press = (act: () => void) => () => {
    untick()
    act()
  }
  return (
    <GridSelectionActions>
      {copies && areIn.length > 0 ? (
        <Button size="sm" variant="secondary" onClick={press(() => copies(areIn))}>
          <Copy size={14} aria-hidden />
          <SelectionLabel>{t('bar.copy', { count: areIn.length })}</SelectionLabel>
        </Button>
      ) : null}
      {takesOut && areIn.length > 0 ? (
        <Button size="sm" variant="secondary" onClick={press(() => takesOut(areIn))}>
          <Trash2 size={14} aria-hidden />
          <SelectionLabel>{t('bar.takeOut', { count: actions.takeOutCount?.(areIn) ?? areIn.length })}</SelectionLabel>
        </Button>
      ) : null}
      {out && areOut.length > 0 ? (
        <Button size="sm" variant="secondary" onClick={press(() => out.putBack(areOut))}>
          <Undo2 size={14} aria-hidden />
          <SelectionLabel>{t('bar.putBack', { count: areOut.length })}</SelectionLabel>
        </Button>
      ) : null}
      <Button size="sm" variant="link" onClick={untick}>
        {t('bar.untick')}
      </Button>
    </GridSelectionActions>
  )
}
