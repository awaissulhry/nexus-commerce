'use client'

/**
 * A person's own views of a list and their own columns, kept on the server for the signed-in person (`/orders/views`,
 * `/buyers/views`): the same on every computer. Old views of all people stay in sight; nobody changes or deletes those.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { get, send } from '../../messages/_lib/api'
import { LAYOUT, readColumns, readView, type OwnView, type ViewReader } from './allQuery'

interface Row { id: string; name: string; filters: unknown; legacyShared?: boolean; owned?: boolean }
export interface OwnViews {
  views: OwnView[]
  columns: string[] | null
  add: (name: string, query: Record<string, string>, columns: string[]) => Promise<string | null>
  remove: (view: OwnView) => Promise<string | null>
  saveColumns: (columns: string[]) => Promise<string | null>
}
export function useOwnViews(path: '/orders/views' | '/buyers/views' | '/returns/views', on: boolean, reader: ViewReader): OwnViews {
  const [rows, setRows] = useState<Row[]>([])
  const read = useCallback(async () => { const answer = await get<{ items: Row[] }>(path); if (answer.data) setRows(answer.data.items) }, [path])
  useEffect(() => { if (on) void read() }, [on, read])
  const layout = rows.find((row) => row.name === LAYOUT && row.owned !== false)
  return useMemo(() => ({
    views: rows.filter((row) => row.name !== LAYOUT).map((row) => readView(row, reader)),
    columns: readColumns((layout?.filters as { columns?: unknown } | undefined)?.columns, reader.columns),
    add: async (name, query, columns) => { const answer = await send('POST', path, { name, filters: { query, columns } }); if (!answer.error) await read(); return answer.error },
    remove: async (view) => { const answer = await send('DELETE', `${path}/${encodeURIComponent(view.id)}`); if (!answer.error) await read(); return answer.error },
    saveColumns: async (columns) => {
      setRows((old) => [...old.filter((row) => row !== layout), { ...(layout ?? { id: '', name: LAYOUT, owned: true }), filters: { columns } }])
      const answer = layout?.id ? await send('PATCH', `${path}/${encodeURIComponent(layout.id)}`, { filters: { columns } }) : await send('POST', path, { name: LAYOUT, filters: { columns } })
      await read()
      return answer.error
    },
  }), [rows, layout, path, read, reader])
}
