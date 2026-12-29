/** Messages › WhatsApp — which number is ours. PURE. */
import { refuse } from '../../refusal.js'

/**
 * Our own number as Meta writes it: only signs 0 to 9, the country first. One Meta app may serve two businesses, and then Meta tells ONE address
 * of the messages of both: only what came for the number a person typed here belongs to this business.
 */
export const numberDigits = (value: unknown): string => String(value ?? '').replace(/\(0\)/g, '').replace(/\D/g, '').replace(/^00/, '')
export function ownNumber(value: unknown): string {
  const typed = typeof value === 'string' ? value.trim() : '', digits = numberDigits(typed)
  if (!/^(?:\+|00)/.test(typed) || digits.length < 8 || digits.length > 15) return refuse('BAD_INPUT', 'Type your WhatsApp number with the number of the country first, like +39 06 1234567.')
  return `+${digits}`
}
