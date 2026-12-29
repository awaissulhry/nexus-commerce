import type { GridApi } from '@nexus/ui/grid'

/**
 * The rows somebody else changed are drawn anew, so that they flash once. Never while a person types: the grid's own redraw, of whatever row, first ends the
 * open editor and writes what is in it, half typed and without a key. The cells show the new values at once all the same; the flash waits until the cell is
 * closed.
 */
export function flashRows<T>(api: GridApi<T>, keys: readonly string[]): void {
  if (api.isDestroyed()) return
  if (api.getEditingCells().length > 0) {
    const closed = () => {
      api.removeEventListener('cellEditingStopped', closed)
      setTimeout(() => flashRows(api, keys), 0)
    }
    return api.addEventListener('cellEditingStopped', closed)
  }
  const nodes = keys.flatMap((key) => api.getRowNode(key) ?? [])
  if (nodes.length > 0) api.redrawRows({ rowNodes: nodes })
}
