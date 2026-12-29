import { NexusGrid as DsNexusGrid, type NexusGridProps } from '@nexus/ui/grid'
import { useGridText } from '../i18n/grid-parts'

export { numericEditor } from '@nexus/ui/grid'

/** `#table` in the tests (vitest.config.ts): the table at once, so a test draws a list as a page draws it when the table's program is here. table.vitest.test.ts tests the way there. */
export function NexusGrid<T>(props: NexusGridProps<T>) {
  return <DsNexusGrid<T> {...props} localeText={useGridText(props)} />
}
export const useTableHere = (): boolean => true
