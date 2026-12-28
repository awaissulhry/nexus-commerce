/** Words of the Confirm buttons (ReconciliationClient.tsx), as pure functions. */

const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay' }
export const channelWord = (channel: string): string => CHANNEL[channel] ?? channel

/** The server's reason without its code: "RECON_UNMATCHED: this row has no product." → "This row has no product." */
export function reasonWords(error: unknown): string {
  const text = typeof error === 'string' ? error.replace(/^[A-Z][A-Z_]+:\s*/, '').trim() : ''
  return text ? text[0].toUpperCase() + text.slice(1) : 'Nexus did not answer. Try again.'
}

export interface BulkAnswer { succeeded: number; failed: number; errors?: Array<{ id: string; error: string }> }

/** "Confirmed 12. 3 not: This row has no product. (2) · Connect it first. (1)" — each different reason once, with its number. */
export function bulkWords(answer: BulkAnswer): string {
  const done = `Confirmed ${answer.succeeded}.`
  if (answer.failed === 0) return `✓ ${done}`
  const reasons = new Map<string, number>()
  for (const { error } of answer.errors ?? []) reasons.set(reasonWords(error), (reasons.get(reasonWords(error)) ?? 0) + 1)
  const said = [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([reason, n]) => (reasons.size === 1 ? reason : `${reason} (${n})`)).join(' · ')
  return `${done} ${answer.failed} not${said ? `: ${said}` : '.'}`
}
