/**
 * The part of a field's key that says "the server did not take it": then the field is made anew, with the value that is stored, and the mark beside it says
 * why. A field with a value of its own (`defaultValue`) keeps what was typed as long as its key stays; a refusal changes neither the row nor its version, so
 * without this the refused value stood there as if it were stored, and asked the server again each time somebody went through it with Tab.
 */
export function notTaken(mark: string | { readonly state: string } | null | undefined): string {
  const state = typeof mark === 'string' ? mark : mark?.state
  return state && state !== 'saving' && state !== 'saved' ? `|${state}` : ''
}
