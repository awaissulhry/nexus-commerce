import { BUTTON_LIKE, CHECKBOX } from '@nexus/ui/grid/readGridKeys'

/** Enter presses a link or a button, Space a button: the browser does it by itself. A box stays the row's (Space ticks the row). */
export function pressesItself(key: string, target: { closest(selector: string): { matches(selector: string): boolean } | null } | null): boolean {
  const control = target?.closest(`.ag-cell :is(a[href], ${BUTTON_LIKE})`) ?? null
  if (!control || control.matches(CHECKBOX)) return false
  return key === 'Enter' || (key === ' ' && !control.matches('a[href]'))
}

/**
 * The setting of every column that says nothing of its own (`suppressKeyboardEvent`): true, the grid leaves the key alone. A key on a button inside a
 * cell is the button's. The grid took it too: Enter on a row's ⋯ drew the cell again, and the button was gone before its click; Space ticked the row.
 * While a cell is being typed in the keys are the grid's.
 */
export const buttonsKeepTheirKeys = (params: { readonly event: KeyboardEvent; readonly editing: boolean }): boolean =>
  !params.editing && pressesItself(params.event.key, params.event.target as HTMLElement | null)
