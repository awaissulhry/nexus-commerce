'use client'

import { forwardRef } from 'react'
import type { SelectPanelEditorParams } from '@nexus/ui/grid'
import { tableProgram } from './program'

/**
 * The design system's list editor of a cell, drawn from the table's program. Its columns (`actionsColumn` stands in the same file, packages/ui
 * grid/columns/presets.ts) name it, and brought the table's program to every page with a "⋯". The build puts this in its place there (lib/ui-files).
 */
export const SelectPanelEditor = forwardRef<unknown, SelectPanelEditorParams>(function SelectPanelEditor(props, ref) {
  const Editor = tableProgram()?.SelectPanelEditor
  return Editor ? <Editor {...props} ref={ref} /> : null
})
