/**
 * A person's own phone greets them and asks only the PIN. The office may give the phone to somebody else, or take the PIN back, while it stands there:
 * the page learns it with its next read of the names (./fresh-names.ts), and what it holds must be of the same person as what it says.
 */
export interface OwnPerson {
  readonly id: string
  readonly name: string
}

/** `greet`: the new person's name and PIN; `badge`: the phone is nobody's now; both begin the page again. Null: nothing to do (the same person, or somebody is in the middle of a badge). */
export function afterOwnPerson(was: string | null, now: OwnPerson | null, at: { readonly kind: string; readonly workerId?: string | undefined; readonly badgeCode?: string | undefined }): 'greet' | 'badge' | null {
  if (was === (now?.id ?? null)) return null
  const greeted = at.kind === 'pin' && was !== null && at.workerId === was
  if (!now) return greeted ? 'badge' : null
  return greeted || (at.kind === 'badge' && !at.badgeCode) ? 'greet' : null
}
