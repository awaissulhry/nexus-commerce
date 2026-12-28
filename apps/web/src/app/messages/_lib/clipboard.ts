/** Copies a text inside a press. False = the browser refused (the caller then shows the text to copy by hand). */
export async function copyWords(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true }
  } catch { /* No right to the clipboard: the old way below may still work. */ }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:-9999px'
    const back = document.activeElement as HTMLElement | null
    document.body.appendChild(area)
    area.select()
    const done = document.execCommand('copy')
    area.remove()
    back?.focus({ preventScroll: true })
    return done
  } catch { return false }
}
