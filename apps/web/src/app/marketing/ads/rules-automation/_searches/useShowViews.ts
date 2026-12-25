'use client'

/**
 * The saved views of a list that also has chips: a view knows its columns and the chip that was pressed. The views a person
 * saved on the page before are the same ones (`views`); what this browser remembers of the new list starts new (`surface`).
 */
import { useMemo, useRef } from 'react'
import { useGridState, type GridStateKey } from '@/design-system/grid'
import { getBackendUrl } from '@/lib/backend-url'

export const KEEP: readonly GridStateKey[] = ['columnSizing', 'columnOrder', 'columnVisibility', 'sort']
export function useShowViews<S extends string>({ surface, views: name, land = true, show, shows, onShow }: { surface: string; views: string; /** Open on the person's own view. */ land?: boolean; show: S; /** The words of now; a view of before may hold another one. */ shows: readonly S[]; onShow: (s: S) => void }) {
  const state = useRef<{ show?: string }>({}), restoring = useRef(false); state.current = { show }
  const views = useGridState<{ show?: string }>({
    surface, viewsSurface: name, landOnLateDefault: land, baseUrl: getBackendUrl(), persistKeys: KEEP, getPageState: () => state.current,
    applyPageState: (g) => { const s = shows.find((x) => x === g?.show); if (!restoring.current && s && s !== state.current.show) onShow(s) },
  })
  const saved = useMemo(() => ({ initialState: views.initialState, bind: (api: Parameters<typeof views.bind>[0]) => { restoring.current = true; views.bind(api); restoring.current = false } }), [views])
  return { views, saved }
}
