/** The browser's file window, for a button that is not a drop area (an empty slot, "Upload to Common"). Nothing chosen = []. */
export function chooseFiles({ multiple = false, accept = 'image/jpeg,image/png,image/webp,image/avif,image/gif' }: { multiple?: boolean; accept?: string } = {}): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'; input.accept = accept; input.multiple = multiple; input.hidden = true
    const done = (files: File[]) => { input.remove(); resolve(files) }
    input.addEventListener('change', () => done([...input.files ?? []]))
    input.addEventListener('cancel', () => done([]))
    document.body.append(input)
    input.click()
  })
}
