/** The names of our pages and of the rights they ask, in English and Italian, for "You cannot open …" and the owner's Yes. Pure. */
import { navPagePermission, settingsNavPermission } from '@/lib/auth/nav-permissions'
import type { TeamLang } from './languages'

type Words = Record<TeamLang, string>
const w = (en: string, it: string): Words => ({ en, it })

/** The longest address that fits names the page. */
const PAGES: ReadonlyArray<[string, Words]> = [
  ['/messages', w('Messages', 'Messaggi')], ['/products', w('Products', 'Prodotti')], ['/catalog', w('Products', 'Prodotti')], ['/inventory', w('Products', 'Prodotti')], ['/bulk-operations', w('Bulk operations', 'Modifiche in blocco')], ['/listings', w('Listings', 'Inserzioni')],
  ['/fulfillment', w('Fulfillment', 'Logistica')], ['/fulfillment/stock', w('Stock', 'Magazzino')], ['/fulfillment/inbound', w('Inbound', 'Arrivi')], ['/fulfillment/outbound', w('Outbound', 'Spedizioni')], ['/fulfillment/returns', w('Returns', 'Resi')],
  ['/fulfillment/replenishment', w('Replenishment', 'Riordino')], ['/fulfillment/replenishment/purchase-orders', w('Purchase orders', 'Ordini di acquisto')], ['/fulfillment/replenishment/suppliers', w('Suppliers', 'Fornitori')],
  ['/orders', w('Orders', 'Ordini')], ['/orders/buyers', w('Buyers', 'Chi compra')], ['/customers', w('Buyers', 'Chi compra')], ['/pricing', w('Pricing', 'Prezzi')], ['/insights', w('Insights', 'Numeri')], ['/analytics', w('Insights', 'Numeri')], ['/reports', w('Reports', 'Rapporti')],
  ['/marketing', w('Marketing', 'Marketing')], ['/marketing/ads', w('Advertising', 'Pubblicità')], ['/marketing/content', w('Content', 'Contenuti')], ['/marketing/reviews', w('Reviews', 'Recensioni')], ['/marketing/calendar', w('Calendar', 'Calendario')], ['/fleet', w('Agents', 'Agenti')],
  ['/channels', w('Channels', 'Canali')], ['/channels/mapping', w('Field mapping', 'Campi dei canali')], ['/settings', w('Settings', 'Impostazioni')], ['/settings/team', w('Team', 'Squadra')], ['/settings/company', w('Company', 'Azienda')], ['/settings/sharing', w('Sharing', 'Condivisione')], ['/settings/ai', w('AI', 'AI')], ['/settings/privacy', w('Privacy', 'Privacy')],
]
export function pageName(path: string | null, lang: TeamLang): string | null {
  const bare = (path ?? '').split(/[?#]/)[0]
  let best: [string, Words] | null = null
  for (const page of PAGES) if ((bare === page[0] || bare.startsWith(`${page[0]}/`)) && page[0].length > (best?.[0].length ?? 0)) best = page
  return best?.[1][lang] ?? null
}

const RIGHTS: Record<string, Words> = {
  'pages.dashboard': w('See Today', 'Vedere Oggi'), 'pages.products': w('See products', 'Vedere i prodotti'), 'pages.listings': w('See listings', 'Vedere le inserzioni'), 'pages.orders': w('See orders', 'Vedere gli ordini'), 'pages.messages': w('See messages of buyers', 'Vedere i messaggi di chi compra'),
  'pages.fulfillment': w('See stock, parcels and purchase orders', 'Vedere magazzino, pacchi e ordini di acquisto'), 'pages.pricing': w('See prices', 'Vedere i prezzi'), 'pages.insights': w('See the numbers', 'Vedere i numeri'), 'pages.analytics': w('See the reports', 'Vedere i rapporti'), 'pages.marketing': w('See marketing', 'Vedere il marketing'),
  'pages.advertising': w('See advertising', 'Vedere la pubblicità'), 'pages.reviews': w('See reviews', 'Vedere le recensioni'), 'pages.customers': w('See buyers', 'Vedere chi compra'), 'pages.bulkOperations': w('See bulk operations', 'Vedere le modifiche in blocco'), 'pages.syncLogs': w('See the channel log', 'Vedere il registro dei canali'), 'pages.performance': w('See performance', 'Vedere le prestazioni'), 'pages.settings': w('See the settings', 'Vedere le impostazioni'),
  'products.view': w('read products', 'leggere i prodotti'), 'listings.view': w('read listings', 'leggere le inserzioni'), 'orders.view': w('read orders', 'leggere gli ordini'), 'messages.view': w('read chats with buyers', 'leggere le chat con chi compra'), 'inventory.view': w('read stock', 'leggere il magazzino'), 'returns.view': w('read returns', 'leggere i resi'),
  'po.view': w('read purchase orders', 'leggere gli ordini di acquisto'), 'suppliers.view': w('read suppliers', 'leggere i fornitori'), 'replenishment.view': w('read what to order again', 'leggere cosa riordinare'), 'pricing.view': w('read prices', 'leggere i prezzi'), 'insights.view': w('read the numbers', 'leggere i numeri'), 'analytics.view': w('read the reports', 'leggere i rapporti'),
  'marketing.view': w('read marketing', 'leggere il marketing'), 'ads.view': w('read advertising', 'leggere la pubblicità'), 'reviews.view': w('read reviews', 'leggere le recensioni'), 'customers.view': w('read buyers', 'leggere chi compra'), 'settings.view': w('read the settings', 'leggere le impostazioni'),
}
export const rightWords = (right: string, lang: TeamLang): string | null => RIGHTS[right]?.[lang] ?? null

/** The right a page asks for: the same maps the menu and the server's door read (never a second list). */
export const rightOf = (path: string | null): string | null => (path ? settingsNavPermission(path.split(/[?#]/)[0]) ?? navPagePermission(path.split(/[?#]/)[0]) : null)

/** Where to go instead: the first page of daily work this person may open; Today is open to everybody. */
const FIRST = ['/fulfillment/outbound', '/orders', '/products', '/messages', '/listings', '/pricing', '/insights', '/marketing/reviews', '/marketing/content']
export function firstPage(permissions: readonly string[]): string {
  const has = new Set(permissions)
  const holds = (right: string | null) => right !== null && (has.has('*') || has.has(right))
  // The ship queue asks for more than its place in the menu: a Viewer was sent from one closed page to the next.
  return FIRST.find((page) => holds(navPagePermission(page)) && (page !== '/fulfillment/outbound' || holds('outbound.manage'))) ?? '/'
}
