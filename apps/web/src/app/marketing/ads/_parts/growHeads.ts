/** The arrow of the sort never cuts the name of its column: the column gets the few pixels that its head lacks. */
import type { GridApi } from '@/design-system/grid'

export function growHeads<T>(api: GridApi<T>) {
  if (api.isDestroyed()) return
  const heads = document.querySelectorAll<HTMLElement>(`[grid-id="${CSS.escape(api.getGridId())}"] [role="columnheader"][col-id]`)
  const wider = [...heads].flatMap((h) => { const words = h.querySelector<HTMLElement>('[data-ref="eText"]'), key = h.getAttribute('col-id')!, now = api.getColumn(key)?.getActualWidth(), lack = words ? words.scrollWidth - words.clientWidth : 0; return now && lack > 0 && lack < 40 ? [{ key, newWidth: now + lack + 1 }] : [] })
  if (wider.length) api.setColumnWidths(wider, true)
}
