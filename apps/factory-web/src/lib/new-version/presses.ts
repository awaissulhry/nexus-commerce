/** The second press of a double click must not answer a question nobody has read. */
const READ_MS = 1_000
const LATER_MS = 60 * 60_000

/**
 * The presses of the line "There is a new version" (lib/i18n/WordsLine.tsx has no program of its own; `<html data-asked>` and `<html data-later>` say what it
 * shows). Load: at once when nothing would be lost, else the line asks first and the next press loads. Later: away for an hour.
 */
export function hearPresses(page: DOMStringMap, wouldLose: () => boolean, clock: () => number = Date.now): { readonly press: (event: MouseEvent) => void; readonly stop: () => void } {
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const press = (event: MouseEvent) => {
    const on = (what: string) => (event.target as Partial<Element> | null)?.closest?.(what) != null
    if (on('[data-words-later]')) {
      page.later = ''
      clearTimeout(timer)
      timer = setTimeout(() => void delete page.later, LATER_MS)
      return
    }
    if (!on('[data-words-load]')) {
      // Something else was done since: the question is asked anew.
      delete page.asked
      return
    }
    if ('asked' in page) {
      if (clock() - asked < READ_MS) event.preventDefault()
      return
    }
    if (!wouldLose()) return
    event.preventDefault()
    page.asked = ''
    asked = clock()
  }
  return { press, stop: () => clearTimeout(timer) }
}
