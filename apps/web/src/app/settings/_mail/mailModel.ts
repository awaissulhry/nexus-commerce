/** Settings › Mail — what the page says, without React. The server knows the step (apps/api/src/services/settings/mail/). Node tests import it. */
import type { SourceView } from '@nexus/shared/messages'

export type MailStep = 'KEY' | 'DOMAIN' | 'LINES' | 'TEST' | 'ON'
export interface LineView { kind: 'SEND' | 'RECEIVE'; type: string; name: string; whole: string; value: string; priority: number | null; state: 'OK' | 'OPEN' }
export interface BoxView { step: 'FIRST' | 'START' | 'LINES' | 'READY'; held: string | null; domain: string | null; failed: boolean; lines: LineView[]; connect: { name: string; url: string } | null; accounts: { all: number; open: number } | null }
export interface MailView {
  step: MailStep; stopped: boolean; server: { sends: boolean; from: string | null }; key: { set: boolean; refused: boolean }
  domain: string | null; address: string | null; status: string | null; failed: boolean; lines: LineView[]; connect: { name: string; url: string } | null
  lookedAt: string | null; lookError: string | null; looksUntil: string | null; suggestion: string | null; testTo: string | null; startedAt: string | null
  buyers: { on: boolean; since: string | null; held: string | null; byLine: boolean }
  box: BoxView
}

export const STEPS: ReadonlyArray<{ key: MailStep; label: string }> = [{ key: 'KEY', label: 'Key' }, { key: 'DOMAIN', label: 'Domain' }, { key: 'LINES', label: 'Lines' }, { key: 'TEST', label: 'Test' }]
/** 4 = everything is done. */
export const stepIndex = (step: MailStep): number => (step === 'ON' ? STEPS.length : STEPS.findIndex((s) => s.key === step))
/** Nexus looks by itself, so the page asks again too. */
export const waitsForLines = (mail: MailView): boolean => mail.step === 'LINES' || mail.box.step === 'LINES'

/** The one sentence on top: can mails leave today, and by whom? */
export function topWords(mail: MailView): { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; words: string } {
  if (mail.stopped) return { tone: 'warning', title: 'The server lets no mail out', words: 'The person who looks after the server switched all mails off. You can set everything up here; nothing leaves until they allow it.' }
  if (mail.key.refused) return { tone: 'danger', title: 'No mail leaves now', words: 'Resend does not take our key any more. Make a new key there and paste it below.' }
  if (mail.step === 'ON') return { tone: 'success', title: 'Your mails work', words: `They come from ${mail.address}.` }
  if (mail.server.sends) return { tone: 'info', title: 'Mails leave by the server', words: `They come from ${mail.server.from ?? 'the address of the server'}. When you set up your own here, they come from your own address.` }
  return { tone: 'warning', title: 'No mail can leave yet', words: 'Orders to suppliers, papers, alerts and invitations wait for this. Four steps, about 10 minutes, one time.' }
}

/** What the lines say of themselves while nobody can do anything. */
export function linesWords(lines: readonly LineView[], failed: boolean): { title: string; words: string } {
  const open = lines.filter((line) => line.state === 'OPEN').length
  if (!lines.length) return { title: 'Resend shows no lines yet', words: 'Press “Look now” in a moment.' }
  if (!open) return { title: 'All lines are right', words: '' }
  if (failed) return { title: `The internet did not find ${open === 1 ? 'one line' : `${open} lines`}`, words: 'Look at the lines one more time: is each one copied whole, with nothing before or after it? Then press “Look now”.' }
  const seen = lines.length - open
  return { title: seen ? `${seen} of ${lines.length} lines are seen` : `The internet has not seen the ${lines.length === 1 ? 'line' : 'lines'} yet`, words: 'This can take some hours. Nexus looks again by itself, and rings the bell when it is done. You can close this page.' }
}
/** "post.shop.co.uk" → "shop.co.uk": what a person bought, and looks for at that company. */
export function boughtDomain(domain: string): string {
  const parts = domain.split('.'), two = parts.length > 2 && parts[parts.length - 1].length === 2 && ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu'].includes(parts[parts.length - 2])
  return parts.slice(two ? -3 : -2).join('.')
}
/** "Line 2 of 3" with what a person has to choose there. */
export const lineTitle = (line: LineView, at: number, of: number): string => `${of === 1 ? 'The line' : `Line ${at + 1} of ${of}`}: type ${line.type}`

/** A key is a secret: only its form is looked at here; the server asks Resend. Null = it can be one. */
export function keyFault(typed: string): string | null {
  const key = typed.replace(/\s+/g, '')
  if (!key) return 'Paste the key first'
  return key.startsWith('re_') ? null : 'The key must start with re_'
}

// ── The mailbox: one account after the other ────────────────────────

export type SourceStep = NonNullable<SourceView['steps']>[number]
export interface NextAccount { source: SourceView; /** Null: it has no address yet. */ step: SourceStep | null; at: number; of: number }
const isMail = (source: SourceView): boolean => source.kind.endsWith('_MAIL') && source.isOn
const openStep = (source: SourceView): SourceStep | undefined => source.steps?.find((step) => !step.done)
export const mailAccounts = (sources: readonly SourceView[]): SourceView[] => sources.filter(isMail)
/** The account that is next, with its next step; null = all are done. One that only waits for its first mail stands behind the others. */
export function nextAccount(sources: readonly SourceView[]): NextAccount | null {
  const mine = mailAccounts(sources), todo = mine.filter((source) => source.action?.kind === 'SETUP' || openStep(source))
  const waits = (source: SourceView) => !!source.testAskedAt && !source.testOkAt && openStep(source)?.by === 'NEXUS'
  const source = todo.find((one) => !waits(one)) ?? todo[0]
  if (!source) return null
  const step = openStep(source) ?? null
  // Amazon must also know our own address, so it has one step more; its address is the first step of each.
  return { source, step, at: step ? (source.steps ?? []).indexOf(step) + 2 : 1, of: (source.steps?.length || (source.kind === 'AMAZON_MAIL' ? 3 : 2)) + 1 }
}
export const accountTitle = (source: SourceView): string => [{ AMAZON: 'Amazon', SHOPIFY: 'Your own shop', ETSY: 'Etsy' }[source.channel ?? ''] ?? source.label, source.channel === 'AMAZON' ? source.place : source.label].filter(Boolean).join(' · ')
export function accountState(source: SourceView): string {
  if (source.action?.kind === 'SETUP') return 'No address yet'
  const step = openStep(source)
  return !step ? 'Works' : step.by === 'NEXUS' && source.testAskedAt && !source.testOkAt ? 'Waits for the first mail' : 'Not done yet'
}
