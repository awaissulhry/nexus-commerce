/**
 * Put one saved change of the settings back (Settings › Change history › Undo, and the older POST /api/settings/audit/:id/revert).
 * Only the fields that the change touched go back. `settingsChangedSince` says which of them hold another value by now: then the
 * page asks before it writes over it.
 */
import prisma from '../../db.js'
import { currentProfileUser } from '../../lib/auth/current-user.js'
import type { SettingsAuditKey } from '../../utils/settings-audit.js'
import { forgetPlace } from '../numbers/period.js'
import { restoreNotificationSettings } from './notification-revert.service.js'

export const KNOWN_KEYS: ReadonlyArray<SettingsAuditKey> = [
  'account',
  'profile',
  'profile.password',
  'notifications',
  'api-keys',
  'company',
  'terminology',
  'meta-conversions-api',
  'meta-customer-lists',
  'paper-rule',
]

/** Settings of one person, not of the business: nobody else puts them back. */
export const PERSONAL_KEYS: ReadonlyArray<SettingsAuditKey> = ['profile', 'profile.password', 'notifications']

/**
 * Per-key revert dispatcher. Each settings page that supports
 * revert has its own entry — we apply ONLY the fields present in
 * the `before` snapshot, so a revert is precise: if the user
 * changed only "currency" and reverts, only currency rolls back.
 *
 * Returns the new (before, after) snapshot so the audit row for
 * the revert itself diffs cleanly.
 */
export async function applySettingsRevert(
  key: SettingsAuditKey,
  before: Record<string, unknown>,
): Promise<{
  ok: boolean
  code?: number
  error?: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
}> {
  switch (key) {
    case 'account': {
      const row = await (prisma as any).accountSettings.findFirst()
      if (!row) {
        return { ok: false, code: 404, error: 'AccountSettings row not found' }
      }
      const beforeSnapshot: Record<string, unknown> = {}
      for (const k of Object.keys(before)) beforeSnapshot[k] = row[k] ?? null
      const updated = await (prisma as any).accountSettings.update({
        where: { id: row.id },
        data: before,
      })
      forgetPlace()
      const afterSnapshot: Record<string, unknown> = {}
      for (const k of Object.keys(before)) afterSnapshot[k] = updated[k] ?? null
      return { ok: true, before: beforeSnapshot, after: afterSnapshot }
    }
    case 'profile': {
      const row = await currentProfileUser()
      if (!row) {
        return { ok: false, code: 404, error: 'UserProfile row not found' }
      }
      // We never write to passwordHash via revert — that's password.* events.
      const safe: Record<string, unknown> = {}
      const beforeSnapshot: Record<string, unknown> = {}
      for (const k of Object.keys(before)) {
        if (k === 'passwordHash') continue
        safe[k] = before[k]
        beforeSnapshot[k] = row[k] ?? null
      }
      const updated = await (prisma as any).userProfile.update({
        where: { id: row.id },
        data: safe,
      })
      const afterSnapshot: Record<string, unknown> = {}
      for (const k of Object.keys(safe)) afterSnapshot[k] = updated[k] ?? null
      return { ok: true, before: beforeSnapshot, after: afterSnapshot }
    }
    case 'notifications': {
      const user = await currentProfileUser()
      if (!user) {
        return { ok: false, code: 404, error: 'UserProfile row not found' }
      }
      return { ok: true, ...(await restoreNotificationSettings(user, before)) }
    }
    case 'company': {
      // One save of the form writes two tables (`company.service.ts`): each field goes back where it stands.
      const [account, brand] = await Promise.all([prisma.accountSettings.findFirst(), prisma.brandSettings.findFirst()])
      if (!brand) return { ok: false, code: 404, error: 'BrandSettings row not found' }
      const fields = Object.keys(before)
      const part = (names: string[]) => Object.fromEntries(names.map((k) => [k, before[k]]))
      const inBrand = fields.filter((k) => k in brand), inAccount = fields.filter((k) => !(k in brand) && !!account && k in account)
      const [one, two] = await prisma.$transaction(async (tx) => [
        inAccount.length ? await tx.accountSettings.update({ where: { id: account!.id }, data: part(inAccount) }) : account,
        inBrand.length ? await tx.brandSettings.update({ where: { id: brand.id }, data: part(inBrand) }) : brand,
      ] as const)
      forgetPlace()
      const pick = (row: object) => Object.fromEntries([...inAccount, ...inBrand].map((k) => [k, (row as Record<string, unknown>)[k] ?? null]))
      return { ok: true, before: pick({ ...account, ...brand }), after: pick({ ...one, ...two }) }
    }
    // Meta step 33 review F7 — buyers' hashed data leaves Nexus while it is on: only a person with settings.security.manage
    // turns it on or off (Settings › Channels › Meta), never a revert of the history (settings.workspace.edit).
    case 'meta-conversions-api':
      return {
        ok: false,
        code: 400,
        error: 'The "Send sales to Meta" switch is turned on or off only in Settings › Channels › Meta, by a person who manages the business\'s security; the history never reverts it.',
      }
    // Meta consent PR 2 — buyers' hashed e-mails go to Meta while it is on: the same rule as "Send sales to Meta".
    case 'meta-customer-lists':
      return {
        ok: false,
        code: 400,
        error: 'The "Upload customer lists to Meta" switch is turned on or off only in Settings › Channels › Meta, by a person who manages the business\'s security; the history never reverts it.',
      }
    // Changing it back is a press of its own: takings change again only from the next day on (insights/paper-rule-switch.ts).
    case 'paper-rule':
      return {
        ok: false,
        code: 400,
        error: 'What new invoices and takings count is changed only in Insights, Tax: there you see first from which day on.',
      }
    case 'buyer-privacy':
      return { ok: false, code: 400, error: 'What a buyer asked to delete does not come back.' }
    case 'terminology':
    case 'api-keys':
    case 'profile.password':
      // These pages have row-identity (terminology by id, api-keys by
      // id, password is a write-only event). Reverting them would
      // need per-row resurrect / unrevoke logic that's out of scope
      // for Phase B. Surfaced as 400 so the UI can hide the revert
      // button for these keys.
      return {
        ok: false,
        code: 400,
        error: `Revert is not supported for the "${key}" page (yet).`,
      }
    default:
      return { ok: false, code: 400, error: `Unknown key: ${key}` }
  }
}

/** What the fields of a saved change hold now; null when Nexus cannot tell (then the page asks before it writes). */
export async function settingsNow(key: SettingsAuditKey, fields: readonly string[]): Promise<Record<string, unknown> | null> {
  const row = (key === 'account' ? await prisma.accountSettings.findFirst() : key === 'company' ? { ...await prisma.accountSettings.findFirst(), ...await prisma.brandSettings.findFirst() } : key === 'profile' ? await currentProfileUser() : null) as Record<string, unknown> | null
  return row ? Object.fromEntries(fields.map((f) => [f, row[f] ?? null])) : null
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
/** The fields that somebody changed again after this change. Null = not known. */
export async function settingsChangedSince(key: SettingsAuditKey, after: Record<string, unknown> | null): Promise<string[] | null> {
  if (!after) return null
  const now = await settingsNow(key, Object.keys(after))
  return now ? Object.keys(after).filter((f) => !same(JSON.parse(JSON.stringify(now[f] ?? null)), after[f])) : null
}
