import type { KeyboardEvent } from 'react'

/**
 * The keys of the design system's search field (Combobox), which filters as one types and was picked from with the mouse alone: the arrows walk
 * through what it found, Enter takes the one that is marked (or the only one there is), Tab goes on. The cursor stays in the field. With several
 * found and none marked, Enter marks the first and takes nothing: which one it is, is never guessed.
 */
const AT = 'active' // the design system's own look of a marked choice (.nds-combo-pop button.active)

/** Where a key leads among `count` choices; `at` -1: none is marked. null: the key is not for the list. */
export function comboStep(key: string, at: number, count: number): { readonly mark: number } | { readonly take: number } | null {
  if (count === 0) return null
  if (key === 'ArrowDown') return { mark: at < 0 ? 0 : Math.min(at + 1, count - 1) }
  if (key === 'ArrowUp') return { mark: at < 0 ? count - 1 : Math.max(at - 1, 0) }
  if (key === 'Enter') return at >= 0 ? { take: at } : count === 1 ? { take: 0 } : { mark: 0 }
  return null
}

export function comboKeys(event: KeyboardEvent<HTMLElement>): void {
  const input = event.target
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || !(input instanceof HTMLInputElement) || !input.classList.contains('nds-combo-in')) return
  const list = document.querySelector('.nds-combo-pop[role="listbox"]')
  if (!list) {
    // Closed by Esc: an arrow opens it again (the field opens as it takes the cursor).
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      input.blur()
      input.focus()
    }
    return
  }
  const choices = [...list.querySelectorAll<HTMLButtonElement>('button[role="option"]')]
  const step = comboStep(event.key, choices.findIndex((choice) => choice.classList.contains(AT)), choices.length)
  if (!step) return
  // Enter that answers the list never sends the form around it.
  event.preventDefault()
  event.stopPropagation()
  for (const choice of choices) choice.classList.remove(AT)
  if ('mark' in step) {
    const choice = choices[step.mark]!
    choice.classList.add(AT)
    choice.id ||= `${input.getAttribute('aria-labelledby') ?? 'combo'}-choice-${step.mark}`
    input.setAttribute('aria-activedescendant', choice.id)
    choice.scrollIntoView({ block: 'nearest' })
    return
  }
  input.removeAttribute('aria-activedescendant')
  choices[step.take]!.click()
  // What was taken stands marked in the field: the next letter begins a new search, it is never added to the name.
  requestAnimationFrame(() => input.select())
}
