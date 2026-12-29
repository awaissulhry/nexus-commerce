/**
 * The global "Ask AI" launcher (`.nds-fab`, styles/components.css) says on `<html>` that it is on the page, so the
 * surfaces that keep clear of it (the shell's page end, the sticky action bar, a sheet's hint line) read one attribute:
 *
 *   <button ref={fabOnPage} data-nds-fab="" className="nds-fab">     :root[data-nds-fab-on-page] .my-bar { … }
 *
 * WHY not `:root:has([data-nds-fab])`, as those rules were written until 2026-12-24: it hangs a question on `<html>`
 * itself. Whatever came or went anywhere on the page, the browser worked out the style of the root again — in dark mode
 * with some four hundred colour values that every element inherits. Measured: the start of a dark page with a big table
 * spent 13.9 s on style with those rules and 0.5 s without them.
 *
 * A ref, not an effect: it runs in the same step as the button's own appearance, before the browser paints, and it
 * leaves with the button (closed for its drawer, another route, an unmount). Several launchers at once count as one
 * until the last is gone; React's strict mode attaches and detaches in pairs. The server draws no attribute.
 */
export const FAB_ON_PAGE = 'data-nds-fab-on-page'

const shown = new Set<HTMLElement>()

function tell(root: HTMLElement): void {
  let on = false
  for (const button of shown) if (button.ownerDocument.documentElement === root) on = true
  if (on !== root.hasAttribute(FAB_ON_PAGE)) root.toggleAttribute(FAB_ON_PAGE, on)
}

/** The launcher's `ref`. Returns its clean-up (React 19). */
export function fabOnPage(button: HTMLElement | null): (() => void) | undefined {
  if (!button) return undefined
  const root = button.ownerDocument.documentElement
  shown.add(button)
  tell(root)
  return () => {
    shown.delete(button)
    tell(root)
  }
}
