/** The question before eBay listings are planned: how many products, which cannot be sent, and what they lack. Pure. */

/** One product of the server's plan (`POST /api/ebay/phase3/plan`). A family is one product. */
export interface EbayPlanLine { id: string; sku: string; name: string; sizes: number; wizardId: string | null; missing: string[]; planned: boolean }
export interface EbayPlan { marketplace: string; ready: EbayPlanLine[]; notReady: EbayPlanLine[]; sendingOn: boolean }

const products = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'product' : 'products'}`

export function planTitle(plan: EbayPlan, market: string): string {
  const asked = plan.ready.length + plan.notReady.length
  if (plan.ready.length > 0) return `Plan ${products(plan.ready.length)} on eBay ${market}?`
  return asked === 1 ? 'This product cannot be planned' : `None of these ${products(asked)} can be planned`
}

/** Why one product is not planned. The words are about its eBay draft: the product itself may well have a title and a price. */
export function lineReason(line: EbayPlanLine): string {
  if (line.planned) return 'Planned already'
  if (!line.wizardId) return 'No eBay draft yet, so no title, no price and no eBay category to send'
  return `The eBay draft has no ${line.missing.map((m) => m.replace(/^an? /, '')).join(', no ')}`
}

export function planLines(plan: EbayPlan): string[] {
  const sizes = [...plan.ready, ...plan.notReady].reduce((n, l) => n + l.sizes, 0)
  const lines: string[] = []
  if (sizes > 0) lines.push(`A product counts once. Its sizes (${sizes.toLocaleString('en-GB')}) go with it.`)
  const lacking = plan.notReady.filter((l) => !l.planned).length
  if (lacking > 0) lines.push(`${products(lacking)} cannot be sent, because the eBay draft is not complete. Nexus does not plan ${lacking === 1 ? 'it' : 'them'}. Publish from the product studio instead.`)
  if (plan.ready.length > 0 && !plan.sendingOn) lines.push('Planned sending is switched off for this Nexus. A planned listing waits until it is switched on.')
  return lines
}

/** What the page says after the press. */
export function plannedWords(done: { totalScheduled: number; dailyLimit: number; startDate: string; endDate: string; refused?: unknown[] }): string {
  if (done.totalScheduled === 0) return 'Nothing was planned.'
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const left = done.refused?.length ?? 0
  return `Planned ${products(done.totalScheduled)}, ${done.dailyLimit} a day at most, from ${day(done.startDate)} to ${day(done.endDate)}.${left ? ` ${products(left)} not planned.` : ''}`
}
