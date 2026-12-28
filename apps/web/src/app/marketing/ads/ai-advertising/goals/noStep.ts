/** The line of all goals has no step. The cell of every other line stays the shared one: the cards of a phone draw a column with a renderer of its own by hand, and that one needs what only the grid has. */
import type { ColDef } from '@/design-system/grid'

const Nothing = () => null
export const noStepFor = <T>(has: (row: T) => boolean): NonNullable<ColDef<T>['cellRendererSelector']> => (x) => (x.data && !has(x.data) ? { component: Nothing } : undefined)
