/**
 * owr-s4-f2b (moved word for word from portal/customer/orders/hooks.ts with S2's yes, so lib/order-lines/mockup-big.ts — the office's
 * prices page too — reads it without a portal import).
 */
/** Saves bytes the page read (a document from the store) under their name. */
export function saveBytes(name: string, bytes: Uint8Array, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
