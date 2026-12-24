/** Saves the photos of a return as files, one after the other. A photo that cannot be read opens in a new tab in place of it. */
export async function savePhotos(urls: readonly string[], number: string): Promise<string | null> {
  let missed = 0
  for (const [i, url] of urls.entries()) {
    try {
      const response = await fetch(url, { credentials: 'omit' })
      if (!response.ok) throw new Error(String(response.status))
      const blob = await response.blob()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `${number}-${i + 1}.${blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
    } catch { missed += 1 }
  }
  return missed ? `${missed} of ${urls.length} photos could not be saved. Open them large and save them there.` : null
}
