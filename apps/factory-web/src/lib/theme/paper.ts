/**
 * Paper is light, whatever the screen is: a page printed from a dark screen had pale letters on white paper (a "BLOCKED" tag that nobody
 * reads from two steps away). While the browser prints, `<html>` is not dark; then it is again. The design system's PrintView does the same
 * for the pages in its frame, and the two do not disturb each other: who finds it dark puts it back.
 */
export function lightOnPaper(page: Pick<Window, 'addEventListener' | 'removeEventListener'>, root: { readonly classList: Pick<DOMTokenList, 'contains' | 'add' | 'remove'> }): () => void {
  let wasDark = false
  const before = () => {
    if (!root.classList.contains('dark')) return
    wasDark = true
    root.classList.remove('dark')
  }
  const after = () => {
    if (wasDark) root.classList.add('dark')
    wasDark = false
  }
  page.addEventListener('beforeprint', before)
  page.addEventListener('afterprint', after)
  return () => {
    page.removeEventListener('beforeprint', before)
    page.removeEventListener('afterprint', after)
    after()
  }
}
