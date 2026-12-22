/**
 * A PDF the API made, shown in a new tab. The tab opens on the press itself (a browser blocks one opened after a wait) and takes the PDF
 * when it comes; where no tab may open, the PDF downloads instead.
 */
export async function openPdfWhenMade(make: () => Promise<Uint8Array>, fileName: string): Promise<void> {
  const tab = window.open('', '_blank')
  try {
    const url = URL.createObjectURL(new Blob([(await make()) as BlobPart], { type: 'application/pdf' }))
    if (tab && !tab.closed) tab.location.replace(url)
    else {
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = fileName
      anchor.click()
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (error) {
    tab?.close()
    throw error
  }
}
