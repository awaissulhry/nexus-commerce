/**
 * Esc in the outbound order drawer. A dialog opened from the drawer (the DS Modal, e.g. "Edit ship-to address")
 * answers Esc first on `document` and marks the key handled (`preventDefault`); the drawer listens on `window`, so it
 * sees the same key after the dialog. A handled Esc closes only the dialog; the drawer closes on an Esc no one took.
 */
export function drawerClosesOnEscape(event: Pick<KeyboardEvent, 'key' | 'defaultPrevented'>): boolean {
  return event.key === 'Escape' && !event.defaultPrevented
}
