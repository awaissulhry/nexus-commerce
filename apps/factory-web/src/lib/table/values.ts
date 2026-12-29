import type { ColDef, GridRowTone } from '@nexus/ui/grid'

/**
 * Two small values that stand in the same file as the table (packages/ui grid/NexusGrid.tsx). Who needs one of them brought the table along. The build takes
 * them from here (lib/ui-files), and values.vitest.test.ts holds that they say what the design system says.
 */
export const numericColumn = {
  type: 'rightAligned',
  cellClass: ['nds-ag-cell', 'nds-ag-num'],
  headerClass: 'nds-ag-head-num',
} satisfies Partial<ColDef>

export const rowToneClass = (tone: GridRowTone): string | undefined => (tone === 'group' ? 'nds-row-group' : tone === 'dim' ? 'nds-row-dim' : undefined)
