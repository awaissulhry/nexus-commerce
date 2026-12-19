/** `PasswordInput`'s words (ds-controls PR-A, 2026-12-19). English by default; a host passes the words it translates. */
export interface PasswordInputLabels {
  /**
   * The show/hide button's name. It is a toggle (`aria-pressed`): pressed = the password is shown. The name stays the
   * same in both states, as a toggle's must ("Show password, pressed"); a name that flipped to "Hide password" would be
   * read as "Hide password, pressed" — the opposite of what is on screen.
   */
  show: string
}

export const PASSWORD_INPUT_LABELS: PasswordInputLabels = {
  show: 'Show password',
}
