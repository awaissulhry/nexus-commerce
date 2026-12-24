/** Opens the browser's own window to choose one file. Our button is the control; nothing stands in the page. Null = nothing chosen. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((answer) => {
    const input = document.createElement('input')
    input.type = 'file'; input.accept = accept
    input.addEventListener('change', () => answer(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => answer(null), { once: true })
    input.click()
  })
}
