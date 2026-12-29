/**
 * Phase S3 — map a nav href to the page permission it requires, and filter
 * the nav tree so only permitted links render. Prefixes mirror the API
 * route→permission manifest + the permission registry. Unknown hrefs map to
 * null (always shown) — filtering only ever HIDES a link we can prove the
 * user lacks, never breaks navigation on an unrecognised route.
 */

// href prefix → page permission (longest prefix wins).
const NAV_PERMS: Array<[string, string]> = [
  // ACR.6 — /marketing/advertising is retired to two parked Analytics pages, but the mapping
  // stays: they are still ads surfaces, and dropping it would fall through to the '/marketing'
  // prefix below and gate them on pages.marketing instead. Longest prefix wins, so this must
  // precede '/marketing/ads' — otherwise '/marketing/advertising' matches neither exactly.
  // NAF.SB.7 — the Agent Fleet moved out of /marketing/ads to /fleet. Unmapped
  // hrefs fall through to null (always shown), so without this row the whole
  // section would be ungated. `pages.advertising` is the honest permission
  // TODAY — every charter is an ads analyst — and will be wrong the moment
  // catalog or pricing agents exist. Split it then, not before.
  ['/fleet', 'pages.advertising'],
  ['/marketing/advertising', 'pages.advertising'],
  ['/marketing/ads', 'pages.advertising'],
  // A review automation opens in the rules builder (Reviews › Settings › Automations › Edit): a Reviews page there.
  ['/marketing/ads/rules-automation/builder/review-automation', 'pages.reviews'],
  ['/marketing/reviews', 'pages.reviews'],
  ['/marketing', 'pages.marketing'],
  ['/products', 'pages.products'],
  ['/catalog', 'pages.products'],
  ['/inventory', 'pages.products'],
  ['/listings', 'pages.listings'],
  ['/reconciliation', 'pages.listings'],
  ['/orders', 'pages.orders'],
  ['/messages', 'pages.messages'],
  ['/fulfillment', 'pages.fulfillment'],
  ['/pricing', 'pages.pricing'],
  ['/insights', 'pages.insights'],
  ['/analytics', 'pages.analytics'],
  ['/reports', 'pages.analytics'],
  ['/orders/buyers', 'pages.customers'],
  ['/customers', 'pages.customers'],
  ['/bulk-operations', 'pages.bulkOperations'],
  ['/sync-logs', 'pages.syncLogs'],
  ['/inbox', 'pages.syncLogs'],
  ['/performance', 'pages.performance'],
  ['/admin', 'pages.admin'],
  ['/settings', 'pages.settings'],
  // Change history (the old Audit Log): the right that the API asks for it.
  ['/settings/history', 'audit.view'],
  ['/channels', 'pages.syncLogs'],
  // The right that the API asks for it, so an Operations Manager opens the page too.
  ['/channels/mapping', 'pim.manage'],
  ['/channels/listing-presets', 'pages.listings'],
]

// Self-service settings any signed-in user may reach (their own profile,
// notifications, security/2FA) — never gated by role permission.
const SELF_SERVICE = ['/settings/profile', '/settings/profiles', '/settings/notifications', '/settings/security']
function isSelfService(href: string): boolean {
  return SELF_SERVICE.some((p) => href === p || href.startsWith(p + '/'))
}

export function navPagePermission(href: string): string | null {
  if (isSelfService(href)) return null // self-service → any authenticated user
  let best: string | null = null
  let bestLen = -1
  for (const [prefix, perm] of NAV_PERMS) {
    if ((href === prefix || href.startsWith(prefix + '/') || href.startsWith(prefix)) && prefix.length > bestLen) {
      best = perm
      bestLen = prefix.length
    }
  }
  return best
}

// Finer per-item permissions for the settings sub-rail (more specific than
// the coarse page-level map above). null = self-service (always shown).
const SETTINGS_NAV_PERMS: Array<[string, string]> = [
  ['/settings/team', 'users.manage'],
  ['/settings/account', 'settings.workspace.edit'],
  ['/settings/company', 'settings.workspace.edit'],
  ['/settings/mail', 'settings.workspace.edit'],
  ['/settings/terminology', 'settings.workspace.edit'],
  ['/settings/pim', 'pim.manage'],
  // AE — assortments read at products.view; shares and copies need settings.workspace.edit (the API checks both).
  ['/settings/sharing', 'settings.workspace.edit'],
  ['/settings/dam', 'assets.manage'],
  ['/settings/channels', 'settings.integrations.manage'],
  ['/settings/mappings', 'settings.integrations.manage'],
  ['/channels/mapping', 'pim.manage'],
  ['/settings/advertising', 'settings.integrations.manage'],
  ['/settings/ai', 'settings.integrations.manage'],
  // MCP full control C9 — Claude's rules and activity are read with ai.view (the API's own rule).
  ['/settings/ai/claude', 'ai.view'],
  ['/settings/api-keys', 'settings.apikeys.manage'],
  ['/settings/webhooks', 'settings.webhooks.manage'],
  ['/settings/audit', 'audit.view'],
  ['/settings/privacy', 'settings.privacy.manage'],
]

export function settingsNavPermission(href: string): string | null {
  if (isSelfService(href)) return null
  let best: string | null = null
  let bestLen = -1
  for (const [prefix, perm] of SETTINGS_NAV_PERMS) {
    if ((href === prefix || href.startsWith(prefix + '/')) && prefix.length > bestLen) {
      best = perm
      bestLen = prefix.length
    }
  }
  return best
}

interface NavLike {
  href?: string
  children?: NavLike[]
}

/**
 * Filter a nav tree by permission. Keeps an item when its href needs no
 * known permission OR the user has it; a parent with no own permission is
 * kept if any child survives.
 */
export function filterNavByPermission<T extends NavLike>(items: T[], has: (perm: string) => boolean): T[] {
  const out: T[] = []
  for (const item of items) {
    const kids = item.children ? filterNavByPermission(item.children, has) : undefined
    const perm = item.href ? navPagePermission(item.href) : null
    const selfAllowed = perm === null || has(perm)
    if (selfAllowed || (kids && kids.length > 0)) {
      out.push(kids ? ({ ...item, children: kids } as T) : item)
    }
  }
  return out
}
