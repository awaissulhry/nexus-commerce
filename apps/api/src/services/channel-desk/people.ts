/** Who did something, as a name a person can read: "Anna", "You", "Claude, asked by Anna", "Nexus". Never a code. */
import prisma from '../../db.js'

/** A sale of the page Prices sets and ends its prices itself (`services/pricing/sales/sale-write.ts`). */
const SALE = 'sale:'

/** Stored ids → names. An id that names nobody is left out. */
export async function namesOf(ids: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))]
  if (wanted.length === 0) return new Map()
  const sales = wanted.filter((id) => id.startsWith(SALE)).map((id) => id.slice(SALE.length))
  const soldBy = sales.length ? await prisma.priceSale.findMany({ where: { id: { in: sales } }, select: { id: true, name: true } }) : []
  const rows = await prisma.userProfile.findMany({ where: { OR: [{ id: { in: wanted } }, { email: { in: wanted } }] }, select: { id: true, email: true, displayName: true } })
  const out = new Map<string, string>(soldBy.map((sale) => [`${SALE}${sale.id}`, `Sale “${sale.name}”`]))
  for (const row of rows) {
    const name = row.displayName.trim() || row.email
    out.set(row.id, name)
    out.set(row.email, name)
  }
  return out
}

export type WhoKind = 'person' | 'claude' | 'rule' | 'order' | 'nexus'
export interface Who { kind: WhoKind; name: string }

/** Labels that a screen wrote in place of the person: a person did it there, Nexus does not know who. */
const SCREENS: Record<string, string> = {
  'products-grid-location-edit': 'Somebody, in Products', 'products-next-inventory-editor': 'Somebody, in Products', 'products-grid': 'Somebody, in Products',
  'bulk-override': 'Somebody, in Pricing', 'bulk-upload': 'Somebody, with a file', operator: 'Somebody', user: 'Somebody',
}
const JOBS = /^(system|nexus|cron|worker|scheduler|auto|repricer|promo-scheduler|channel-sync|.*-(cron|job|sync|sweep|scheduler))$/i

/** One actor, as a page shows it. `viewer` = the person who reads: their own changes say "You". */
export function whoOf(input: { actor: string | null; source?: string | null; rule?: string | null; order?: string | null }, names: ReadonlyMap<string, string>, viewer: string | null): Who {
  const name = input.actor ? (input.actor === viewer ? 'You' : names.get(input.actor)) : undefined
  if (input.source === 'claude' || input.actor === 'claude') return { kind: 'claude', name: name ? `Claude, asked by ${name === 'You' ? 'you' : name}` : 'Claude' }
  if (input.rule) return { kind: 'rule', name: `Rule “${input.rule}”` }
  if (input.actor?.startsWith(SALE)) return { kind: 'rule', name: name ?? 'A sale' }
  if (name) return { kind: 'person', name }
  if (input.order) return { kind: 'order', name: `Order ${input.order}` }
  if (input.actor && SCREENS[input.actor]) return { kind: 'person', name: SCREENS[input.actor] }
  if (!input.actor || JOBS.test(input.actor)) return { kind: 'nexus', name: 'Nexus' }
  return { kind: 'person', name: 'Somebody' }
}
