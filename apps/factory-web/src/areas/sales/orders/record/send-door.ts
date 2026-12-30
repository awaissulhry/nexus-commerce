/**
 * `?tab=changes&send=confirmation` on an order's page: the window that sends our confirmation is open on arrival, once, and the word leaves the
 * address (a reload or Back never opens it again). Nobody of the customer reads the portal: the message after Confirm leads here.
 *
 *   open   the page's own "Send" is live for this person
 *   drop   anything else (no right, no prices, a cancelled order, a letter that waits for something): the tab only, where the card says why
 *   null   not asked, or still reading
 */
export const SEND_TERM = 'send'

export const sendConfirmationHref = (prefix: string, orderId: string): string => `${prefix}/sales/orders/${orderId}?tab=changes&${SEND_TERM}=confirmation`

export function sendDoorOf(
  asked: string | null,
  read: { readonly tab: string; readonly order: { readonly status: string } | null; readonly can: { readonly manage: boolean; readonly price: boolean }; /** What holds the send; undefined: still reading; null: nothing. */ readonly held: unknown },
): 'open' | 'drop' | null {
  if (asked === null) return null
  if (asked !== 'confirmation' || !read.can.manage || !read.can.price) return 'drop'
  if (!read.order) return null
  if (read.tab !== 'changes' || read.order.status === 'CANCELLED') return 'drop'
  if (read.held === undefined) return null
  return read.held === null ? 'open' : 'drop'
}

/** The address without the word; every other term and the hash kept as they are. */
export function withoutSendTerm(href: string): string {
  const url = new URL(href, 'http://local')
  url.searchParams.delete(SEND_TERM)
  return `${url.pathname}${url.search}${url.hash}`
}
