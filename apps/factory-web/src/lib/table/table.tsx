'use client'

// First of all, as the table itself has it: the design system's cells, tick boxes and the frame of a list have their look there too, also on a phone's card.
import '@nexus/ui-file/grid/theme/grid.css'
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { rowHeightFor, useGridDensity, type NexusGridProps, type numericEditor as RealNumericEditor } from '@nexus/ui/grid'
import { gridDensity } from '@nexus/ui/tokens/grid'
import { DidNotCome } from '../ahead/later-part'
import { useGridWords } from '../i18n/grid-parts'
import { FirstDraw } from '../stand-still/FirstDraw'
import { bringTable, tableAhead, tableProgram, useTableHere } from './program'
import './table.css'

export { useTableHere }

// As the programs of a page with a list begin, while the page asks for its rows.
if (typeof window !== 'undefined') tableAhead()

/** The design system's number editor for a column; nothing while the table's program is on its way (`useTableHere` says when to make the columns anew). */
export const numericEditor = (options?: Parameters<typeof RealNumericEditor>[0]): ReturnType<typeof RealNumericEditor> | Record<never, never> => tableProgram()?.numericEditor(options) ?? {}

/**
 * The design system's table (packages/ui grid/NexusGrid), its program fetched where a table is drawn. Every list of the factory takes it from here
 * (`#table`), in the page's language (i18n/grid-parts.tsx), never from `@nexus/ui/grid`: that would put the program into the page itself (lib/ui-files/doors.vitest.test.ts). Until it is here grey rows
 * stand in its place, as high as the table will be (rows of several lines are a guess: only the table can measure them). A table tells its page when it is
 * ready (`onGridReady`): what a page asked of it before, it asks again there.
 */
export function NexusGrid<T>(props: NexusGridProps<T>) {
  const there = useTableHere()
  const [missed, setMissed] = useState(false)
  const ask = useCallback(() => {
    setMissed(false)
    bringTable().catch(() => setMissed(true))
  }, [])
  useEffect(() => {
    if (there) return
    // A list that has not measured its room yet draws a table for one moment, also on a phone. It is gone before this.
    const timer = setTimeout(ask, 0)
    window.addEventListener('online', ask)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', ask)
    }
  }, [there, ask])
  const words = useGridWords(props)
  const program = there ? tableProgram() : null
  if (program) return <program.NexusGrid<T> {...props} {...words} />
  return missed ? <DidNotCome onAgain={ask} /> : <TableComes {...props} />
}

/** The most rows that are drawn grey: more than a screen shows. */
const MOST = 24
function TableComes<T>({ rows = 'text', density: asked, fill = false, height = 640, plain = false, plainMaxHeight = 480, className, domLayout, rowHeight, headerHeight, rowData }: NexusGridProps<T>) {
  const around = useGridDensity()
  const density = asked ?? around
  const tier = gridDensity[density]
  const row = rowHeight ?? rowHeightFor(rows, density)
  const head = headerHeight ?? tier.header
  const asHighAsRows = head + row * Math.min(MOST, Math.max(1, rowData?.length ?? 1))
  const high = fill ? undefined : domLayout === 'autoHeight' ? asHighAsRows : plain ? Math.min(asHighAsRows, plainMaxHeight) : height
  return <div className={['fw-table-comes', fill ? 'nds-ag-fill' : '', className].filter(Boolean).join(' ')} aria-busy="true" style={{ height: high, '--fw-row': `${row}px`, '--fw-head': `${head}px` } as CSSProperties}><FirstDraw /></div>
}
