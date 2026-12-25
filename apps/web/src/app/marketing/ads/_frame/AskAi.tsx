'use client'

/**
 * Esc closes Ask AI on the pages of advertising. The panel is shared (`components/AiCopilot.tsx`): it has no Esc of its own, and
 * it begins at the edge of the window, so the top bar covered its head with the button that closes it. `parts.css` starts it
 * under the bar. Both go away when the shared panel does this itself.
 */
import { useEffect } from 'react'

export function AskAiEsc() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      const panel = document.querySelector('[role="dialog"][aria-label$=" copilot"]'), at = document.activeElement
      // Only for a person who is in it, or nowhere (so it opens). A window or a list that is open has its own Esc.
      if (!panel || !(panel.contains(at) || at === document.body) || document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      panel.querySelector<HTMLElement>('[aria-label="Close copilot"]')?.click()
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-nds-fab]')?.focus())
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return null
}
