/** Every single setting, so that "Find a setting" finds the field and not only the page. `id` = the field's own place on the page (`id="set-<id>"`). */
import type { SettingsPageId } from './settingsRoutes'

export interface SettingRef { id: string; label: string; page: SettingsPageId; section: string; href: string; words?: string }
type Item = [id: string, label: string, words?: string]
const of = (page: SettingsPageId, href: string, section: string, ...items: Item[]): SettingRef[] => items.map(([id, label, words]) => ({ id, label, page, section, href, words }))
const ME = '/settings/my-account', FIRM = '/settings/company', AI = '/settings/ai', FAMILIES = '/settings/pim/families'

export const SETTINGS_INDEX: readonly SettingRef[] = [
  ...of('account', ME, 'Profile', ['photo', 'Photo', 'avatar picture'], ['my-name', 'Your name', 'display name'], ['my-mail', 'Your e-mail'], ['my-phone', 'Phone'], ['my-language', 'Language and date', 'timezone date format week'], ['my-hours', 'Working hours']),
  ...of('account', ME, 'Sign-in and security', ['password', 'Password'], ['two-step', 'Two-step sign-in', '2fa mfa totp authenticator code'], ['codes', 'Recovery codes'], ['sessions', 'Where you are signed in', 'devices sessions sign out'], ['sign-ins', 'Last sign-ins', 'login history']),
  ...of('account', ME, 'My alerts', ['my-alerts', 'What reaches me, and how', 'notifications mail bell browser desktop'], ['quiet', 'Quiet hours', 'night do not disturb'], ['apps', 'Apps that may use my account', 'claude connected apps oauth']),
  ...of('company', FIRM, 'Name and address', ['name', 'Company name', 'business'], ['street', 'Street', 'address'], ['postcode', 'Postcode', 'cap zip'], ['city', 'City'], ['province', 'Province'], ['country', 'Country'], ['email', 'E-mail of the company'], ['phone', 'Phone of the company'], ['website', 'Website']),
  ...of('company', FIRM, 'Tax', ['vat', 'VAT number', 'p.iva partita iva'], ['taxCode', 'Tax code', 'codice fiscale'], ['sdi', 'SDI code', 'invoice fattura elettronica'], ['pec', 'PEC address', 'certified mail'], ['vatScheme', 'VAT scheme', 'regime forfettario oss ioss'], ['oldTaxNumber', 'Old tax number']),
  ...of('company', FIRM, 'Defaults', ['market', 'Main market', 'primary marketplace'], ['timezone', 'Time zone', 'clock days midnight'], ['currency', 'Currency for reports']),
  ...of('company', FIRM, 'Purchase order approval', ['approval', 'When must somebody say yes', 'po limit amount approve'], ['approver', 'Who says yes', 'approver']),
  ...of('company', FIRM, 'Documents', ['logo', 'Logo'], ['signature', 'Signature'], ['orderText', 'Text on purchase orders', 'po notes'], ['sender', 'Sender of supplier e-mails', 'from factory']),
  ...of('mail', '/settings/mail', 'Mail', ['mail', 'Your mails: key, domain, test', 'resend api key dns lines sender e-mail smtp'], ['buyer-mails', 'Mails to buyers by themselves', 'parcel on its way delivered review request automatic'], ['mailbox', 'Mailbox for the chats', 'amazon etsy shop buyer messages forward']),
  ...of('team', '/settings/team', 'Team', ['members', 'Members'], ['invite', 'Invite a person', 'invitation new user'], ['roles', 'Roles and rights', 'permissions']),
  ...of('businesses', '/settings/businesses', 'Businesses', ['all', 'All businesses', 'new rename archive']),
  ...of('businesses', '/settings/sharing', 'Businesses', ['sharing', 'Shared products and stock', 'assortment lend borrow']),
  ...of('catalog', FAMILIES, 'Catalog set-up', ['families', 'Families']), ...of('catalog', '/settings/pim/attributes', 'Catalog set-up', ['attributes', 'Attributes', 'fields choices options']),
  ...of('catalog', '/settings/pim/workflows', 'Catalog set-up', ['workflows', 'Workflows', 'steps stages']), ...of('catalog', '/settings/terminology', 'Catalog set-up', ['words', 'Word list', 'terminology brand words']),
  ...of('ai', AI, 'AI', ['spend', 'Spend and limit', 'budget cost'], ['models', 'Models', 'provider'], ['prompts', 'Prompts'], ['voices', 'Voices', 'brand voice tone'], ['agents', 'Agents']), ...of('ai', '/settings/ai/claude', 'AI', ['claude', 'Claude: rules and daily limit', 'mcp pause']),
  ...of('alerts', '/settings/alerts', 'Alerts', ['rules', 'Alert rules', 'error rate latency'], ['stock-alerts', 'Low stock: who gets what', 'supply out critical digest quiet hours'], ['my-mails', 'By mail to me', 'new order return failed change sync failure notification']),
  ...of('developer', '/settings/api-keys', 'Developer', ['keys', 'API keys', 'token']), ...of('developer', '/settings/webhooks', 'Developer', ['hooks', 'Outgoing webhooks']),
  ...of('history', '/settings/history', 'Change history', ['changes', 'Who changed what', 'audit undo revert']), ...of('history', '/settings/history?tab=deleted', 'Change history', ['deleted', 'Deleted things', 'recycle bin restore']),
  ...of('privacy', '/settings/privacy', 'Data and privacy', ['export', 'Export my data', 'gdpr'], ['keep', 'How long we keep data', 'retention'], ['consents', 'Consents'], ['requests', 'Requests of buyers', 'gdpr delete a buyer what we hold copy']),
]
export function findSettings(text: string, most = 9): SettingRef[] {
  const words = text.trim().toLowerCase()
  if (words.length < 2) return []
  const rank = (x: SettingRef) => (x.label.toLowerCase().startsWith(words) ? 0 : x.label.toLowerCase().includes(words) ? 1 : 2)
  return SETTINGS_INDEX.filter((x) => `${x.label} ${x.section} ${x.words ?? ''}`.toLowerCase().includes(words)).sort((a, b) => rank(a) - rank(b)).slice(0, most)
}
