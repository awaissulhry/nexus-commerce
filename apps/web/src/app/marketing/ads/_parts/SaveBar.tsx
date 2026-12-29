'use client'

/**
 * The bar of what is picked in a list and not saved yet, close to the hand that works with the keyboard: Tab on a changed
 * cell goes to the bar, not through every cell of the table that is left; Shift and Tab goes back to that cell. The other
 * cells keep their own Tab, and the arrows walk through the table as before.
 */
import { useEffect, useRef, type ComponentProps } from 'react'
import { EditModeBar } from '@/design-system/patterns'

export function SaveBar({ column, rows, ...bar }: ComponentProps<typeof EditModeBar> & { /** The column that is changed in the list. */ column: string; /** The rows with a change. */ rows: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null), from = useRef<HTMLElement | null>(null), now = useRef({ column, rows }); now.current = { column, rows }
  useEffect(() => {
    // Before the table hears the key: it would walk to its next cell.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return
      const at = document.activeElement as HTMLElement | null, cell = at?.closest<HTMLElement>('.ag-cell'), buttons = [...(box.current?.querySelectorAll<HTMLElement>('button') ?? [])]
      if (!e.shiftKey && cell?.getAttribute('col-id') === now.current.column && now.current.rows.includes(cell.closest('.ag-row')?.getAttribute('row-id') ?? '')) {
        const to = buttons.at(-1)
        if (!to) return
        from.current = cell; e.preventDefault(); e.stopPropagation(); to.focus()
      } else if (e.shiftKey && at && at === buttons[0] && from.current?.isConnected) { e.preventDefault(); e.stopPropagation(); from.current.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])
  return <div ref={box} className="ads-savebar"><EditModeBar {...bar} /></div>
}
