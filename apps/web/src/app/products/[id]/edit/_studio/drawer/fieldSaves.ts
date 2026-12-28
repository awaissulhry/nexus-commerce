import type { CellSaveEntry } from '@/design-system/grid'
import type { RecordWriteResult } from './types'

/**
 * What a field says about its save. The sheet's write path answers on the CELL, a moment after the drawer handed the value over:
 * without the cell's own mark a refused value stood in the drawer as if it were saved, under "every change saves by itself".
 */
export function fieldSave(cell: CellSaveEntry | undefined, own: RecordWriteResult | undefined): RecordWriteResult | undefined {
  if (!cell) return own
  switch (cell.state) {
    case 'saving':
    case 'waiting': return { state: 'saving' }
    case 'saved': return { state: 'saved', message: cell.warning }
    case 'refused': return { state: 'refused', message: cell.reason }
    case 'unknown': return { state: 'refused', message: cell.reason ?? 'No answer came. Reload the sheet to see if it was saved.' }
  }
}
