'use client'

/**
 * Full-width rows between the rows of a fulfilment table whose content is a picture, not values (a SKU's Why, what Approve
 * does): `usePanelRows(tree.gridProps, isPanel, draw)`, spread on `NexusGrid` in place of `tree.gridProps`. The rows
 * themselves come from the page's own child list, so a panel stands exactly under its row. Each panel is measured, and its
 * row is as tall as its content. `isPanel` must be stable; `draw` may change (`PanelDraw` hands it to the rows).
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ComponentType, type ReactNode } from 'react'
import { rowHeightFor, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'

type Base<T> = Pick<NexusGridProps<T>, 'rowData' | 'getRowId' | 'isFullWidthRow' | 'fullWidthCellRenderer' | 'fullWidthCellRendererParams' | 'getRowClass'>

const Draw = createContext<(id: string) => ReactNode>(() => null)
/** Around the grid: what a panel draws, by its row id. */
export const PanelDraw = Draw.Provider

/** The row rule under the panel. */
const RULE = 1

function Panel({ node, api, heights }: ICellRendererParams & { heights: Map<string, number> }) {
  const draw = useContext(Draw)
  const ref = useRef<HTMLDivElement>(null)
  const id = node.id ?? ''
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let frame = 0
    const measure = () => {
      const height = el.offsetHeight + RULE
      if (height <= RULE || heights.get(id) === height) return
      heights.set(id, height)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const row = api.isDestroyed() ? undefined : api.getRowNode(id)
        if (!row) return
        row.setRowHeight(height)
        api.onRowHeightChanged()
      })
    }
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(el)
    return () => { seen.disconnect(); cancelAnimationFrame(frame) }
  }, [id, api, heights])
  return <div ref={ref}>{draw(id)}</div>
}

/** `heightOf` (stable): the height of a row that needs more than two lines; undefined = the table's own row. */
export function usePanelRows<T>(base: Base<T>, isPanel: (row: T) => boolean, heightOf?: (row: T) => number | undefined): Base<T> & Pick<NexusGridProps<T>, 'getRowHeight'> {
  const heights = useRef(new Map<string, number>()).current
  const latest = useRef(base)
  latest.current = base
  const renderer = useCallback((p: ICellRendererParams<T>) => {
    if (p.data != null && isPanel(p.data)) return <Panel {...p} heights={heights} />
    const Note = latest.current.fullWidthCellRenderer as ComponentType<ICellRendererParams<T>>
    return <Note {...p} />
  }, [isPanel, heights])
  const fixed = useMemo(() => ({
    isFullWidthRow: (p: Parameters<NonNullable<NexusGridProps<T>['isFullWidthRow']>>[0]) =>
      (p.rowNode.data != null && isPanel(p.rowNode.data)) || !!latest.current.isFullWidthRow?.(p),
    fullWidthCellRenderer: renderer,
    getRowHeight: (p: { data?: T; node: { id?: string } }) =>
      (p.data == null ? undefined : isPanel(p.data) ? heights.get(p.node.id ?? '') : heightOf?.(p.data)) ?? rowHeightFor('two-line', 'compact'),
  }), [isPanel, heightOf, renderer, heights])
  return useMemo(() => ({ ...base, ...fixed }), [base, fixed])
}
