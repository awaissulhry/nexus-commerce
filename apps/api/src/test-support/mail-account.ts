/**
 * A made-up Resend for tests: keys, domains, webhooks and mails, behind `fetch`. The shapes are those of Resend's own SDK (npm `resend`
 * 6.51.2). Everything in it is invented; nothing leaves the machine.
 */
interface Line { record: 'SPF' | 'DKIM' | 'Receiving' | 'Tracking'; name: string; type: string; value: string; ttl: string; status: string; priority?: number }
interface Domain { id: string; name: string; status: string; created_at: string; region: string; capabilities: { sending: string; receiving: string }; records: Line[] }
interface Hook { id: string; endpoint: string; status: string; events: string[]; signing_secret: string; created_at: string }

export class MailAccount {
  domains: Domain[] = []
  hooks: Hook[] = []
  mails: { from: string; to: string[]; subject: string; reply_to?: string; key: string; idempotency: string | null }[] = []
  received = new Map<string, Record<string, unknown>>()
  /** Every call, "METHOD path" with the key it came with. */
  calls: string[] = []
  /** What the next calls answer in place of the truth. */
  fault: null | { status: number; name?: string; message?: string } | 'silent' = null
  connect: null | { name: string; url: string } = null
  private n = 0
  constructor(readonly name: string, public keys: Record<string, 'full' | 'sending'>) {}
  id = () => `${this.name}-${++this.n}`

  line(domain: Domain, record: Line['record']): Line[] { return domain.records.filter((r) => r.record === record) }
  /** The internet has seen the lines: of sending, of receiving. */
  see(name: string, what: { sending?: boolean; receiving?: boolean }): void {
    const domain = this.domains.find((d) => d.name === name)!
    for (const r of domain.records) if (r.record === 'Receiving' ? what.receiving : r.record === 'Tracking' ? false : what.sending) r.status = 'verified'
    const all = domain.records.filter((r) => r.record !== 'Tracking')
    domain.status = all.every((r) => r.status === 'verified') ? 'verified' : all.some((r) => r.status === 'verified') ? 'partially_verified' : domain.status
  }
  add(name: string, receiving = false): Domain {
    const sub = name.split('.').slice(0, -2).join('.'), end = sub ? `.${sub}` : ''
    const domain: Domain = {
      id: this.id(), name, status: 'not_started', created_at: '2026-12-29', region: 'eu-west-1', capabilities: { sending: 'enabled', receiving: receiving ? 'enabled' : 'disabled' },
      records: [
        { record: 'SPF', name: `send${end}`, type: 'MX', value: 'feedback-smtp.eu-west-1.amazonses.com', ttl: 'Auto', status: 'not_started', priority: 10 },
        { record: 'SPF', name: `send${end}`, type: 'TXT', value: '"v=spf1 include:amazonses.com ~all"', ttl: 'Auto', status: 'not_started' },
        { record: 'DKIM', name: `resend._domainkey${end}`, type: 'TXT', value: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDinvented', ttl: 'Auto', status: 'not_started' },
        { record: 'Tracking', name: `links${end}`, type: 'CNAME', value: 'links.invented.example', ttl: 'Auto', status: 'not_started' },
      ],
    }
    if (receiving) this.receive(domain)
    this.domains.push(domain)
    return domain
  }
  private receive(domain: Domain): void {
    domain.capabilities.receiving = 'enabled'
    if (!this.line(domain, 'Receiving').length) domain.records.push({ record: 'Receiving', name: domain.name.split('.').slice(0, -2).join('.') || '@', type: 'MX', value: 'inbound-smtp.eu-west-1.amazonaws.com', ttl: 'Auto', status: 'not_started', priority: 10 })
    if (domain.status === 'verified') domain.status = 'partially_verified'
  }

  answer(method: string, path: string, key: string, body: Record<string, unknown>, headers: Headers): Response {
    const json = (value: unknown, status = 200) => Response.json(value, { status })
    const no = (status: number, name: string, message: string) => json({ statusCode: status, name, message }, status)
    if (this.fault === 'silent') throw new Error('socket hang up')
    if (this.fault) return no(this.fault.status, this.fault.name ?? 'validation_error', this.fault.message ?? 'no')
    if (!(key in this.keys)) return no(401, 'invalid_api_key', `API key ${key} is invalid`)
    const [, area, id, act, more] = path.split('?')[0].split('/')
    if (area === 'emails' && method === 'POST') {
      const at = /@([^>\s]+)/.exec(String(body.from))?.[1]
      const domain = this.domains.find((d) => d.name === at)
      if (!domain || this.line(domain, 'SPF').some((r) => r.status !== 'verified')) return no(403, 'validation_error', `The ${at} domain is not verified. Please, add and verify your domain`)
      // The same idempotency key: the service answers again and sends nothing more.
      const again = headers.get('idempotency-key')
      if (again && this.mails.some((mail) => mail.idempotency === again)) return json({ id: 'again' })
      this.mails.push({ from: String(body.from), to: body.to as string[], subject: String(body.subject), ...(body.reply_to ? { reply_to: String(body.reply_to) } : {}), key, idempotency: headers.get('idempotency-key') })
      return json({ id: this.id() })
    }
    if (this.keys[key] === 'sending') return no(401, 'restricted_api_key', 'This API key is restricted to only send emails')
    if (area === 'emails' && id === 'receiving') { const mail = this.received.get(act); return !mail ? no(404, 'not_found', 'Email not found') : more === 'attachments' ? json({ download_url: 'https://files.example.test/x' }) : json(mail) }
    if (area === 'domains') {
      const domain = this.domains.find((d) => d.id === id)
      if (method === 'GET' && !id) return json({ object: 'list', has_more: false, data: this.domains.map(({ records: _r, ...rest }) => rest) })
      if (method === 'POST' && !id) {
        if (this.domains.some((d) => d.name === body.name)) return no(403, 'validation_error', 'The domain has been registered already.')
        return json(this.add(String(body.name), (body.capabilities as { receiving?: string } | undefined)?.receiving === 'enabled'), 201)
      }
      if (!domain) return no(404, 'not_found', 'Domain not found')
      if (method === 'GET' && act === 'connect-link') return json(this.connect ? { object: 'connect_link', supported: true, dns_provider: this.connect.name, links: [{ purpose: 'mail', url: this.connect.url }] } : { object: 'connect_link', supported: false })
      if (method === 'GET') return json({ object: 'domain', ...domain })
      if (method === 'POST' && act === 'verify') { if (['not_started', 'failed'].includes(domain.status)) domain.status = 'pending'; return json({ object: 'domain', id }) }
      if (method === 'PATCH') { if ((body.capabilities as { receiving?: string } | undefined)?.receiving === 'enabled') this.receive(domain); return json({ object: 'domain', id }) }
    }
    if (area === 'webhooks') {
      const hook = this.hooks.find((h) => h.id === id)
      if (method === 'GET' && !id) return json({ object: 'list', has_more: false, data: this.hooks.map(({ signing_secret: _s, ...rest }) => rest) })
      if (method === 'POST' && !id) { const made: Hook = { id: this.id(), endpoint: String(body.endpoint), status: 'enabled', events: body.events as string[], signing_secret: `whsec_${Buffer.from(`secret of ${this.name} ${this.n}`).toString('base64')}`, created_at: '2026-12-29' }; this.hooks.push(made); return json({ object: 'webhook', id: made.id, signing_secret: made.signing_secret }, 201) }
      if (!hook) return no(404, 'not_found', 'Webhook not found')
      if (method === 'GET') return json({ object: 'webhook', ...hook })
      if (method === 'PATCH') { Object.assign(hook, body); return json({ object: 'webhook', id }) }
      if (method === 'DELETE') { this.hooks = this.hooks.filter((h) => h !== hook); return json({ object: 'webhook', id, deleted: true }) }
    }
    return no(404, 'not_found', 'The requested endpoint does not exist')
  }
}

/** Several accounts behind one address, told apart by the key, as at the real one. */
export function mailWorld(...accounts: MailAccount[]) {
  return async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input)), headers = new Headers(init.headers), key = (headers.get('authorization') ?? '').replace(/^Bearer /, ''), method = init.method ?? 'GET'
    if (url.hostname !== 'api.resend.com') throw new Error(`a test wanted to leave the machine: ${url.hostname}`)
    const account = accounts.find((a) => key in a.keys) ?? accounts[0]
    account.calls.push(`${method} ${url.pathname}`)
    return account.answer(method, url.pathname + url.search, key, init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}, headers)
  }
}
