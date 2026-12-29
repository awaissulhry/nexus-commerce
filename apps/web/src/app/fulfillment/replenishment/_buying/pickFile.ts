/** Asks the person for one file. Null when they close the window without one. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((done) => {
    const field = document.createElement('input')
    field.type = 'file'; field.accept = accept; field.hidden = true
    // In the page while the window is open: some browsers forget a field that is nowhere.
    document.body.append(field)
    const end = (file: File | null) => { field.remove(); done(file) }
    field.addEventListener('change', () => end(field.files?.[0] ?? null))
    field.addEventListener('cancel', () => end(null))
    field.click()
  })
}
