/**
 * "What is left to set up" (Today, only for owners): ONE next step with one button. It reads what the pages themselves read, so it cannot
 * say something else than they do. "Later" hides it for a week, for the person who pressed. Nothing left = no card.
 *
 * The order: first what is broken, then what the next thing needs. A company without a name and an address may write to nobody; without
 * mails nothing can be sent; the mailbox needs the mails.
 */
import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../../db.js'
import { workspaceIdForQuery, workspaceKey } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { companyIdentity } from '../business-identity.service.js'
import { mailService } from '../email/mail-service.js'
import { SIGN_IN_ENDED } from '../messages/source-health.js'
import { mailDomain } from '../messages/sources/mail/own-box.js'
import { readMailSetup } from '../settings/mail/mail-setup.service.js'

export const LATER_MS = 7 * 24 * 3600_000
export interface SetupStep { id: string; title: string; words: string; button: { label: string; href: string } }
export interface SetupLeft { next: SetupStep | null; /** How many things are open, this one included. */ left: number }

type Look = () => Promise<SetupStep[]>
const step = (id: string, title: string, words: string, label: string, href: string): SetupStep => ({ id, title, words, button: { label, href } })
const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/** An account whose sign-in ended: nothing comes in or goes out there. Its own accounts only: a lent one is signed in by its owner. */
const signIns: Look = async () => (await prisma.channelConnection.findMany({ where: { workspaceId: workspaceIdForQuery(), isActive: true, authStatus: { in: SIGN_IN_ENDED } }, orderBy: [{ channelType: 'asc' }, { createdAt: 'asc' }], select: { id: true, channelType: true, accountLabel: true, displayName: true } }))
  .map((row) => step(`signin-${row.id}`, `Sign in at ${channelLabel(row.channelType)} again`, `The sign-in of ${row.accountLabel?.trim() || row.displayName?.trim() || 'your account'} ended. Nothing comes in or goes out there until then.`, 'Sign in', '/channels'))

const company: Look = async () => {
  const firm = await companyIdentity()
  const gaps = [!firm.name && 'the name', !firm.email && 'the e-mail', firm.postalLines.length < 2 && 'the address'].filter((gap): gap is string => !!gap)
  return gaps.length ? [step('company', 'Say who your company is', `${listed(gaps).replace(/^./, (c) => c.toUpperCase())} ${gaps.length > 1 ? 'are' : 'is'} missing. Buyers and suppliers must see who writes.`, 'Fill it in', '/settings/company')] : []
}

/** The mails, and the mailbox after them. A server whose own lines send needs neither page. */
const mails: Look = async () => {
  const page = await readMailSetup({ id: null, email: null }), href = '/settings/mail', out: SetupStep[] = []
  if (page.stopped) return []
  if (!(await mailService()).leaves) {
    out.push(page.step === 'KEY' ? page.key.refused ? step('mail', 'Paste the key of your mails again', 'The mail service does not take the old key any more, so no mail leaves.', 'Open Mail', href)
        : step('mail', 'Let Nexus send your mails', 'Orders to suppliers, papers and alerts cannot leave yet. It takes about 10 minutes, one time.', 'Set it up', href)
      : page.step === 'DOMAIN' ? step('mail', 'Say where your mails come from', 'The key is in. Now Nexus needs the domain of your shop.', 'Go on', href)
        : page.step === 'LINES' ? step('mail', 'Put the mail lines in', 'The internet has not seen them yet. When they are in, this can take some hours. Nexus looks again by itself.', 'Show the lines', href)
          : step('mail', 'Try your mails', 'Everything is right. Send one test to yourself, and your mails work.', 'Send a test', href))
  }
  const { accounts, step: box, held } = page.box
  // Nobody needs the mailbox who has no account that brings its chats by mail.
  if (accounts?.open && !held?.startsWith('The server')) {
    const ready = (await mailDomain()) !== null, many = accounts.open === 1 ? 'one account' : `${accounts.open} accounts`
    out.push(ready ? step('mailbox', 'Let the words of your buyers in', `Give ${many} ${accounts.open === 1 ? 'its' : 'their'} own address, one step at a time.`, 'Go on', `${href}#mailbox`)
      : box === 'LINES' ? step('mailbox', 'Put the line of the mailbox in', 'The internet has not seen it yet. Nexus looks again by itself.', 'Show the line', `${href}#mailbox`)
        : step('mailbox', 'Let the words of your buyers in', 'Amazon, your shop and Etsy bring them only by e-mail. Nexus makes a mailbox for them.', 'Set it up', `${href}#mailbox`))
  }
  return out
}

const LOOKS: Record<string, Look> = { signIns, company, mails }

export async function setupLeft(userId: string | null, now = new Date()): Promise<SetupLeft> {
  const later = userId ? await prisma.dashboardLayout.findUnique({ where: { workspace_userId: workspaceKey({ userId }) }, select: { setupLaterUntil: true } }) : null
  if (later?.setupLaterUntil && later.setupLaterUntil > now) return { next: null, left: 0 }
  const open: SetupStep[] = []
  for (const [name, read] of Object.entries(LOOKS)) {
    // One part that cannot be read takes nothing from the others.
    try { open.push(...(await read())) } catch (error) { logger.warn('[setup-left] a part could not be read', { part: name, kind: error instanceof Error ? error.name : 'unknown' }) }
  }
  return { next: open[0] ?? null, left: open.length }
}

export async function setupLater(userId: string, now = new Date()): Promise<{ until: string }> {
  const setupLaterUntil = new Date(now.getTime() + LATER_MS)
  await prisma.dashboardLayout.upsert({ where: { workspace_userId: workspaceKey({ userId }) }, create: { userId, setupLaterUntil }, update: { setupLaterUntil } })
  return { until: setupLaterUntil.toISOString() }
}
