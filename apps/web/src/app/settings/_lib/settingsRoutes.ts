/**
 * Settings — the ONE route table: the list at the left, the page titles, the tabs of a page and the Cmd+K commands. Twelve lines
 * in place of twenty-one; a page with tabs keeps an address for each tab, so every old address still opens its page.
 * Framework-free: Node tests import it.
 */
import { Bell, Bot, Building2, History, KeyRound, ListTree, Mail, Megaphone, ShieldCheck, Store, User, Users } from 'lucide-react'
import { areaTable, type AreaDef } from '../../fulfillment/_area/areaRoutes'

export type SettingsPageId = 'account' | 'company' | 'mail' | 'team' | 'businesses' | 'catalog' | 'ai' | 'alerts' | 'advertising' | 'developer' | 'history' | 'privacy'
export type SettingsGroupId = 'me' | 'business' | 'work' | 'system'
export const HOME = '/settings/my-account'
/** The same page without a business in the address: for somebody who has no business yet, or no right to open Settings. */
export const PERSONAL = '/settings/profile'

export const SETTINGS_AREA: AreaDef<SettingsPageId, SettingsGroupId> = {
  key: 'settings', root: '/settings', title: 'Settings', subtitle: 'You, your business, and how Nexus works', band: 'low', bandTabs: false,
  groups: [{ id: 'me', label: 'Me', hideLabel: false, crumb: false }, { id: 'business', label: 'Business', hideLabel: false, crumb: false }, { id: 'work', label: 'Work', hideLabel: false, crumb: false }, { id: 'system', label: 'System', hideLabel: false, crumb: false }],
  routes: [
    { id: 'account', label: 'My account', path: HOME, group: 'me', icon: User, frame: 'sheet', permission: 'pages.settings', live: true, palette: { label: 'Settings: my account', keywords: 'profile name photo password two-step 2fa recovery codes sessions sign out logout alerts notifications browser quiet hours connected apps security' } },
    { id: 'company', label: 'Company', path: '/settings/company', group: 'business', icon: Building2, frame: 'sheet', permission: 'settings.workspace.edit', live: true, palette: { label: 'Settings: company', keywords: 'business name address vat p.iva partita iva codice fiscale sdi pec logo signature purchase order approval primary market' } },
    { id: 'mail', label: 'Mail', path: '/settings/mail', group: 'business', icon: Mail, frame: 'sheet', permission: 'settings.workspace.edit', live: true, palette: { label: 'Settings: mail', keywords: 'mail e-mail send resend key domain dns lines sender mailbox chats buyers parcel review smtp' } },
    { id: 'team', label: 'Team and access', path: '/settings/team', group: 'business', icon: Users, frame: 'sheet', permission: 'users.manage', live: true, palette: { label: 'Settings: team and access', keywords: 'members invite roles rights permissions staff' } },
    { id: 'businesses', label: 'Businesses', path: '/settings/businesses', group: 'business', icon: Store, frame: 'sheet', permission: '', live: true, palette: { label: 'Settings: businesses', keywords: 'profiles workspace new business rename archive' } },
    { id: 'catalog', label: 'Catalog set-up', path: '/settings/pim/families', group: 'work', icon: ListTree, frame: 'sheet', permission: 'pim.manage', live: true, subPages: [{ match: '/[id]', label: 'Family' }], palette: { label: 'Settings: catalog set-up', keywords: 'families attributes workflows terminology word list pim' } },
    { id: 'ai', label: 'AI', path: '/settings/ai', group: 'work', icon: Bot, frame: 'sheet', permission: 'settings.integrations.manage', live: true, palette: { label: 'Settings: AI', keywords: 'ai prompts brand voices usage spend budget models agents provider' } },
    { id: 'alerts', label: 'Alerts', path: '/settings/alerts', group: 'work', icon: Bell, frame: 'sheet', permission: 'pages.settings', live: true, palette: { label: 'Settings: alerts', keywords: 'alert rules error rate latency low stock digest mail webhook notify' } },
    { id: 'advertising', label: 'Advertising', path: '/settings/advertising', group: 'work', icon: Megaphone, frame: 'sheet', permission: 'settings.integrations.manage', live: true, palette: { label: 'Settings: advertising', keywords: 'amazon ads writes sandbox production switch' } },
    { id: 'developer', label: 'Developer', path: '/settings/api-keys', group: 'system', icon: KeyRound, frame: 'sheet', permission: 'settings.apikeys.manage', live: true, palette: { label: 'Settings: developer', keywords: 'api keys token webhooks outgoing' } },
    { id: 'history', label: 'Change history', path: '/settings/history', group: 'system', icon: History, frame: 'sheet', permission: 'audit.view', live: true, palette: { label: 'Settings: change history (who changed what, Undo)', keywords: 'audit log undo revert event log' }, morePalette: [{ id: 'deleted', label: 'Deleted things: bring back or delete for good', query: { tab: 'deleted' }, keywords: 'recycle bin trash restore purge' }] },
    { id: 'privacy', label: 'Data and privacy', path: '/settings/privacy', group: 'system', icon: ShieldCheck, frame: 'sheet', permission: 'settings.privacy.manage', live: true, palette: { label: 'Settings: data and privacy', keywords: 'export gdpr retention consent delete' } },
  ],
}

export interface SettingsTab { href: string; label: string; /** The right the API asks for the page's own read; empty = everybody. */ permission: string }
/** The tabs of a page. The first is the page itself. */
export const TABS: Partial<Record<SettingsPageId, readonly SettingsTab[]>> = {
  businesses: [{ href: '/settings/businesses', label: 'All businesses', permission: '' }, { href: '/settings/sharing', label: 'Shared products and stock', permission: 'settings.workspace.edit' }],
  catalog: [{ href: '/settings/pim/families', label: 'Families', permission: 'pim.manage' }, { href: '/settings/pim/attributes', label: 'Attributes', permission: 'pim.manage' }, { href: '/settings/pim/workflows', label: 'Workflows', permission: 'pim.manage' }, { href: '/settings/terminology', label: 'Word list', permission: 'settings.workspace.edit' }],
  ai: [{ href: '/settings/ai', label: 'AI in Nexus', permission: 'settings.integrations.manage' }, { href: '/settings/ai/claude', label: 'Claude', permission: 'ai.view' }],
  developer: [{ href: '/settings/api-keys', label: 'API keys', permission: 'settings.apikeys.manage' }, { href: '/settings/webhooks', label: 'Outgoing webhooks', permission: 'settings.webhooks.manage' }],
}
const under = (href: string, path: string) => path === href || path.startsWith(`${href}/`)
const allowed = (permission: string, has?: (p: string) => boolean) => !has || permission === '' || has(permission)

/** The page that owns a (workspace-free) address, and its open tab (the longest address that fits). */
export function settingsAt(path: string): { page: SettingsPageId | null; tab: SettingsTab | null } {
  const at = path.split(/[?#]/)[0]
  if (at === PERSONAL) return { page: 'account', tab: null }
  let best: { page: SettingsPageId; tab: SettingsTab | null; length: number } | null = null
  for (const r of SETTINGS_AREA.routes) {
    for (const t of TABS[r.id] ?? []) if (under(t.href, at) && t.href.length > (best?.length ?? 0)) best = { page: r.id, tab: t, length: t.href.length }
    if (under(r.path, at) && r.path.length > (best?.length ?? 0)) best = { page: r.id, tab: null, length: r.path.length }
  }
  return { page: best?.page ?? null, tab: best?.tab ?? null }
}
export const tabsFor = (page: SettingsPageId, has?: (p: string) => boolean): SettingsTab[] => (TABS[page] ?? []).filter((t) => allowed(t.permission, has))
/** Where a page of the list leads for this person: its first tab they may open. Null = nothing of it. */
export function hrefFor(page: SettingsPageId, has?: (p: string) => boolean): string | null {
  const tabs = TABS[page]
  if (tabs) return tabsFor(page, has)[0]?.href ?? null
  const route = SETTINGS_AREA.routes.find((r) => r.id === page)!
  return allowed(route.permission, has) ? route.path : page === 'account' ? PERSONAL : null
}
export const settingsCommands = areaTable(SETTINGS_AREA).commands
