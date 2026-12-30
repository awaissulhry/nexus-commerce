'use client'

// It stands in the page's head from the layout on, before the styles of any list. Brought by the table's program after a first page it would stand last there,
// and a list would look one way by its link and another way from Home.
import '@nexus/ui-file/grid/theme/grid.css'
import { useEffect } from 'react'
import { whenQuiet } from '../ahead/when-quiet'
import { tableAhead } from './program'

/** In the layouts of the office and the portal: on a wide screen the table's program comes once the first page stands, so the first list opens with its rows. Draws nothing. */
export function TableLater() {
  useEffect(() => whenQuiet(() => tableAhead()), [])
  return null
}
