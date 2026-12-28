/**
 * The address of a file or a paper of the API, for everything the BROWSER opens by itself: a link, a new tab, a photo. Such a
 * request carries no headers (install-fetch.ts adds them to a fetch only), so the business stands in the address: a person with
 * two businesses would read "Select a business profile" instead of the invoice.
 *
 * The business in the address is a wish, never a right: the API looks at the membership of the signed-in person each time
 * (apps/api/src/lib/workspace-hook.ts). `file-url.vitest.test.ts` finds a link that goes past this function.
 */
import { getBackendUrl } from './backend-url'
import { browserWorkspaceId } from './workspaces/paths'

/** `/api/orders/1/invoice.html` → the address to open. Any other address (a carrier's label, a photo of the shop) stays as it is. */
export function fileUrl(href: string): string {
  if (!/^\/api\//.test(href)) return href
  const business = browserWorkspaceId()
  return `${getBackendUrl()}${href}${business ? `${href.includes('?') ? '&' : '?'}workspaceId=${encodeURIComponent(business)}` : ''}`
}
