import { createHash, randomBytes } from 'node:crypto'
import type { FastifyReply } from 'fastify'
import { PRINT_AT_OPEN, PRINT_AT_PRESS } from './paper-prints.js'

const callbackNonces = new WeakMap<object, string>()
const ownPapers = new WeakSet<object>()
const DEFAULT_POLICY = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"

/**
 * Our own papers, address by address: the invoice and its draft, the packing slip of an order, of many orders and of a parcel, the
 * customs paper, and the page that says why a label did not open. They carry their look in the page itself. Until 25 December 2026 the
 * browser threw it away: bare words, and two packing slips on one sheet.
 */
const PAPER_ADDRESS = /^\/api\/(?:orders\/(?:[^/]+\/(?:invoice|packing-slip)|bulk-packing-slips)\.html|fulfillment\/shipments\/(?:[^/]+\/(?:pack-slip|customs-declaration)\.html|labels\.pdf))$/
const fingerprint = (line: string): string => `'sha256-${createHash('sha256').update(line).digest('base64')}'`
/** Style, and our own two print lines. No other script, no picture, no form, no call to anywhere: a paper has none of them. */
const PAPER_POLICY = `${DEFAULT_POLICY}; style-src 'unsafe-inline'; script-src 'unsafe-hashes' ${fingerprint(PRINT_AT_PRESS)} ${fingerprint(PRINT_AT_OPEN)}; form-action 'none'`

/** Only a callback handler can opt its own response into executable HTML. */
export function oauthCallbackNonce(reply: object): string {
  const nonce = randomBytes(24).toString('base64')
  callbackNonces.set(reply, nonce)
  return nonce
}

/** Only a handler can call its own answer a paper: a page that Nexus wrote itself, with every foreign word escaped. */
export function sendPaper(reply: FastifyReply, html: string, status = 200): FastifyReply {
  ownPapers.add(reply)
  return reply.code(status).header('Content-Type', 'text/html; charset=utf-8').header('Cache-Control', 'no-store').send(html)
}
const isPaper = (path: string, reply: object, method: string | undefined): boolean => {
  const type = (reply as { getHeader?: (name: string) => unknown }).getHeader?.('content-type')
  return method === 'GET' && ownPapers.has(reply) && PAPER_ADDRESS.test(path) && typeof type === 'string' && type.startsWith('text/html')
}

export function apiContentSecurityPolicy(url: string, reply: object, method?: string): string {
  const path = url.split('?')[0]
  const nonce = callbackNonces.get(reply)
  if (nonce && /^\/api\/cx\/callback\/[a-z_-]+\/?$/i.test(path)) {
    return `${DEFAULT_POLICY}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action 'none'`
  }
  if (path === '/api/advertising/digest/weekly/preview') {
    return `${DEFAULT_POLICY}; style-src 'unsafe-inline'`
  }
  return isPaper(path, reply, method) ? PAPER_POLICY : DEFAULT_POLICY
}
