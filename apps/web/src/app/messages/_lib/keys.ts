/**
 * Messages — the keys of the Chats page, in one place: the page listens with `keyAction`; the "?" of the list and the "?"
 * window of the app (`@/lib/page-keys`) show `KEY_HINTS`. A key never fires while a person types, or while a window is open. Pure.
 */
export type KeyAction = 'next' | 'previous' | 'write' | 'done' | 'nothing' | 'snooze' | 'copy' | 'tick' | 'undo' | 'search'

export interface Pressed { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }
export function keyAction(event: Pressed): KeyAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null
  switch (event.key.length === 1 ? event.key.toLowerCase() : event.key) {
    case 'j': return 'next'
    case 'k': return 'previous'
    case 'r': case 'Enter': return 'write'
    case 'e': return 'done'
    case 'n': return 'nothing'
    case 's': return 'snooze'
    case 'c': return 'copy'
    case 'x': return 'tick'
    case 'z': return 'undo'
    case '/': return 'search'
    default: return null
  }
}
export const KEY_HINTS = [
  { keyLabel: 'J / K', label: 'next / previous chat' }, { keyLabel: 'R', label: 'write' }, { keyLabel: 'Ctrl+Enter', label: 'send' }, { keyLabel: 'C', label: 'copy chat for AI' },
  { keyLabel: 'E', label: 'done' }, { keyLabel: 'N', label: 'nothing to do' }, { keyLabel: 'S', label: 'snooze' }, { keyLabel: 'Z', label: 'undo' }, { keyLabel: 'X', label: 'tick' }, { keyLabel: '/', label: 'search' },
]
