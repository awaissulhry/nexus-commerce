/**
 * Where the wizard scrolls. On a desk only the step scrolls, between the bar with the product and the bar with Back and Continue; on a
 * phone the whole wizard scrolls and only that last bar stays. `window` never does: the page stands in the shell's own scroll area.
 */
export const WIZARD_SCROLLS = { 'data-wizard-scrolls': '' }

export function wizardToTop(behavior: ScrollBehavior = 'smooth') {
  document.querySelectorAll('[data-wizard-scrolls]').forEach((box) => box.scrollTo({ top: 0, behavior }))
}
