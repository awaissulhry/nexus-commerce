/** An address that a new tab may be sent to: http or https, nothing else. A typed or imported address can be any text. */
export function webAddress(address: string | null | undefined): string | null {
  const text = address?.trim() ?? ''
  return /^https?:\/\/\S+$/i.test(text) ? text : null
}
