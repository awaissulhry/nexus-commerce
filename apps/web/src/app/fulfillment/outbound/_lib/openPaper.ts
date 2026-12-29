/**
 * Opens a paper (a label, a pack slip) in a new tab, and says honestly if a tab came.
 *
 * `window.open(address, '_blank', 'noopener')` always answers null, also when the tab is there: the pages said "0 labels opened"
 * beside an open label. So the tab is opened empty, inside the press, and gets its address then.
 */
import { fileUrl } from '@/lib/file-url'

/** The labels of these parcels as one PDF (api services/fulfillment/label-file.service.ts). */
export const labelHref = (parcels: string | readonly string[]) => fileUrl(`/api/fulfillment/shipments/labels.pdf?ids=${[parcels].flat().map(encodeURIComponent).join(',')}`)

export function emptyTab(): Window | null {
  const tab = window.open('', '_blank')
  if (tab) tab.opener = null
  return tab
}
/** False = the browser let no tab through. */
export function openPaper(address: string): boolean {
  const tab = emptyTab()
  if (tab) tab.location.href = address
  return !!tab
}
