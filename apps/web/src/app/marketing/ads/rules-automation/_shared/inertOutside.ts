/**
 * Everything on the page outside `root` made inert — each sibling along its ancestors up to <body> — so the keyboard
 * and a screen reader stay in the builder that covers the screen. Returns the hand-back (once; it restores what each
 * element had). A list portalled to <body> after this ran (a picker's options) is not touched.
 */
export function inertOutside(root: HTMLElement): () => void {
  const changed: Array<[HTMLElement, boolean]> = []
  for (let node: HTMLElement = root; node.parentElement && node !== document.body; node = node.parentElement) {
    for (const sibling of Array.from(node.parentElement.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue
      changed.push([sibling, sibling.inert])
      sibling.inert = true
    }
  }
  let done = false
  return () => {
    if (done) return
    done = true
    for (const [element, was] of changed) element.inert = was
  }
}
