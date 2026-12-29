/**
 * The account of a business at the mail service (Resend): its domains and its webhooks. Settings › Mail works with it; mails go by
 * transport.ts and are read by messages/sources/mail/resend-read.ts.
 *
 * WHAT WAS READ, 29 December 2026. The pages https://resend.com/docs/api-reference/{domains,webhooks,errors} could not be opened from the
 * machine this was built on. Read in their place: the types and the calls of Resend's own SDK (npm `resend` 6.51.2: every path, field and
 * status below stands there), and the extracts a search gave of these pages:
 *   docs/api-reference/domains/create-domain      `capabilities` { sending, receiving }: 'enabled' | 'disabled'
 *   docs/api-reference/domains/verify-domain      starts a check; the domain says "pending" while it runs
 *   docs/dashboard/domains/manage-domains         "failed" = the lines were not found within 72 hours; "partially_verified" = one of the two
 *   docs/dashboard/receiving/custom-domains       a subdomain when the domain has mailboxes already: only the lowest MX gets the mails
 *   docs/webhooks/verify-webhooks-requests        svix-id, svix-timestamp, svix-signature over the raw body, secret "whsec_…"
 *   docs/dashboard/api-keys/permissions           a key "Sending access" gets 401 `restricted_api_key` everywhere else
 *   docs/api-reference/rate-limit                 10 calls a second for a team, then 429
 * NOT proven with a real account yet. So every field is read with care, and a missing one is "not known", never a guess.
 *
 * The key goes into the header of the call and nowhere else: not into an error, a log or an answer.
 */
import { isHeaderSafe } from './mail-service.js'

const API = 'https://api.resend.com'
const TIMEOUT_MS = 20_000

export type AccountProblem = 'none' | 'key' | 'only-sends' | 'busy' | 'refused'
export class AccountError extends Error {
  constructor(readonly problem: AccountProblem, /** What the service said, short; '' = nothing. Never the key. */ readonly said = '') {
    super(WORDS[problem])
    this.name = 'AccountError'
  }
}
const WORDS: Record<AccountProblem, string> = {
  none: 'Resend gave no answer. Try again in some minutes.',
  key: 'Resend does not take this key. Copy it again, or make a new one there.',
  'only-sends': 'This key can only send. Nexus also has to set things up there. Make a new key at Resend and choose “Full access”.',
  busy: 'Resend asks us to wait a moment. Try again in a minute.',
  refused: 'Resend said no.',
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : []).map(record)
/** Their sentence for a person, without anything that looks like a key. */
const said = (body: Record<string, unknown>): string => text(body.message).replace(/\b(?:re|whsec)_[\w+/=-]+/g, '…').replace(/\s+/g, ' ').slice(0, 200)

/** One call. A 404 is `null`: the thing is not there. */
async function call(key: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<Record<string, unknown> | null> {
  if (!isHeaderSafe(key)) throw new AccountError('key')
  let response: Response
  try {
    response = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch { throw new AccountError('none') }
  const answer = record(await response.json().catch(() => null))
  if (response.ok) return answer
  const name = text(answer.name)
  // The pages of Resend do not agree on 400, 401 or 403 for a wrong key: the name and the words decide, then the number.
  if (name === 'restricted_api_key' || /restricted to only send/i.test(text(answer.message))) throw new AccountError('only-sends')
  if (/^(?:invalid|missing|suspended)_api_key$/.test(name) || response.status === 401 || /api key is invalid/i.test(text(answer.message))) throw new AccountError('key')
  if (response.status === 404) return null
  if (response.status === 429) throw new AccountError('busy')
  if (response.status >= 500) throw new AccountError('none')
  throw new AccountError('refused', said(answer))
}
const id = (value: string): string => encodeURIComponent(value)

// ── Domains ─────────────────────────────────────────────────────────

export type LineState = 'OK' | 'OPEN'
/** One line a person puts in where the domain lives. */
export interface DnsLine {
  /** SPF and DKIM let us send; RECEIVE brings the mails in. */
  kind: 'SEND' | 'RECEIVE'
  type: string
  name: string
  value: string
  priority: number | null
  state: LineState
}
export interface MailDomain {
  id: string
  name: string
  /** Their own word: not_started, pending, verified, partially_verified, partially_failed, failed. */
  status: string
  receives: boolean
  lines: DnsLine[]
  /** Every line for sending was seen. */
  sendingOk: boolean
  /** The line for the mails that come in was seen. */
  receivingOk: boolean
}

function domainOf(row: Record<string, unknown>): MailDomain {
  const status = text(row.status), capabilities = record(row.capabilities)
  // Lines about counting opens and clicks ("Tracking") are nothing Nexus needs.
  const lines = list(row.records).filter((r) => ['SPF', 'DKIM', 'Receiving'].includes(text(r.record))).map((r): DnsLine => ({
    kind: text(r.record) === 'Receiving' ? 'RECEIVE' : 'SEND', type: text(r.type), name: text(r.name), value: text(r.value), priority: typeof r.priority === 'number' ? r.priority : null, state: text(r.status) === 'verified' ? 'OK' : 'OPEN',
  })).filter((line) => line.type && line.value)
  const all = (kind: DnsLine['kind']) => { const mine = lines.filter((line) => line.kind === kind); return mine.length > 0 && mine.every((line) => line.state === 'OK') }
  return {
    id: text(row.id), name: text(row.name).toLowerCase(), status, receives: text(capabilities.receiving) === 'enabled' || lines.some((line) => line.kind === 'RECEIVE'), lines,
    // The list of domains brings no lines: then only their one word for the whole domain counts.
    sendingOk: lines.length ? all('SEND') : status === 'verified', receivingOk: all('RECEIVE'),
  }
}

/** At most 100 (theirs is the limit of one page); nobody here has more. */
export const listDomains = async (key: string): Promise<MailDomain[]> => list((await call(key, 'GET', '/domains?limit=100'))?.data).map(domainOf).filter((domain) => domain.id && domain.name)
export const readDomain = async (key: string, domainId: string): Promise<MailDomain | null> => { const row = await call(key, 'GET', `/domains/${id(domainId)}`); return row && domainOf(row) }

/** The domain of this name: the one that is there, else a new one. Pressed twice, it is the same one. */
export async function makeOrFindDomain(key: string, name: string, wants: { receiving?: boolean } = {}): Promise<MailDomain> {
  const there = (await listDomains(key)).find((domain) => domain.name === name)
  let found = there?.id
  if (!found) {
    try {
      const made = await call(key, 'POST', '/domains', { name, region: 'eu-west-1', capabilities: { sending: 'enabled', receiving: wants.receiving ? 'enabled' : 'disabled' } })
      found = text(made?.id)
    } catch (error) {
      // Somebody pressed at the same moment and was first: then it stands there now. Else the no of the service is said.
      found = (await listDomains(key)).find((domain) => domain.name === name)?.id
      if (!found) throw error
    }
  }
  const domain = found ? await readDomain(key, found) : null
  if (!domain) throw new AccountError('refused', 'the domain was not made')
  return wants.receiving && !domain.receives ? receiveAt(key, domain.id) : domain
}
/** Mails to every address of this domain come in from now on (one more line to put in). */
export async function receiveAt(key: string, domainId: string): Promise<MailDomain> {
  await call(key, 'PATCH', `/domains/${id(domainId)}`, { capabilities: { receiving: 'enabled' } })
  const domain = await readDomain(key, domainId)
  if (!domain?.receives) throw new AccountError('refused', 'the domain does not take mails in')
  return domain
}
/** Ask the service to look at the lines now. The answer comes later: read the domain again. */
export const checkDomain = async (key: string, domainId: string): Promise<void> => { await call(key, 'POST', `/domains/${id(domainId)}/verify`) }

/** The company that holds the domain can put the lines in by itself, after one press there. Null = not with this company. */
export async function connectLink(key: string, domainId: string): Promise<{ name: string; url: string } | null> {
  const answer = await call(key, 'GET', `/domains/${id(domainId)}/connect-link`)
  if (answer?.supported !== true) return null
  const url = text(list(answer.links).find((link) => text(link.purpose) === 'mail')?.url), name = text(answer.dns_provider)
  return /^https:\/\//.test(url) && name ? { name: name.slice(0, 60), url } : null
}

// ── The webhook that says "a mail came in" ──────────────────────────

const WEBHOOK_EVENTS = ['email.received', 'email.bounced'] as const
export interface MailHook { id: string; signingSecret: string }
/** One webhook for this address: the one that is there, else a new one. */
export async function makeOrFindHook(key: string, endpoint: string): Promise<MailHook> {
  const there = list((await call(key, 'GET', '/webhooks?limit=100'))?.data).find((hook) => text(hook.endpoint) === endpoint)
  if (there) {
    const hook = await call(key, 'GET', `/webhooks/${id(text(there.id))}`), secret = text(hook?.signing_secret)
    if (hook && secret) {
      const events = Array.isArray(hook.events) ? hook.events : []
      if (text(hook.status) === 'disabled' || WEBHOOK_EVENTS.some((event) => !events.includes(event))) await call(key, 'PATCH', `/webhooks/${id(text(there.id))}`, { events: WEBHOOK_EVENTS, status: 'enabled' })
      return { id: text(there.id), signingSecret: secret }
    }
  }
  const made = await call(key, 'POST', '/webhooks', { endpoint, events: WEBHOOK_EVENTS })
  const hook = { id: text(made?.id), signingSecret: text(made?.signing_secret) }
  if (!hook.id || !hook.signingSecret) throw new AccountError('refused', 'the webhook was not made')
  return hook
}
export const dropHook = async (key: string, hookId: string): Promise<void> => { await call(key, 'DELETE', `/webhooks/${id(hookId)}`) }
