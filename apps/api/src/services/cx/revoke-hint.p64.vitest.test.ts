/**
 * P6.4 — a disconnect says what happened AT THE CHANNEL, and where to finish.
 *
 * Plan row: *"Revoke at the channel where it can be done; where not, clear locally and
 * show the channel page link."*
 * Plan §4.1: *"Disconnect calls the channel only for eBay."*
 *
 * ## Measured 2026-09-21
 *
 * | fact | state |
 * |---|---|
 * | channels declaring `revokeUrl` | **1 of 5** — eBay only |
 * | `revokedAtChannel` returned by `POST /accounts/:id/disconnect` | yes, and read by **no web caller** |
 * | a "where to revoke" link anywhere in the tree | **none** |
 * | what the screen said when nothing was revoked | *"Disconnected — the stored grant was removed from Nexus."*, tone **success** |
 *
 * 🔴 So for Amazon SP-API, Amazon Ads, Shopify and Etsy, a disconnect cleared **our
 * copy** of the credentials while the grant **kept existing at the channel** — and the
 * operator was shown a green "Disconnected" with nothing to click. A green for a
 * half-done job is the kind that teaches people the screen is not worth reading.
 *
 * P4.5e found the same class from the other side: the Ads client kept calling Amazon
 * after a disconnect because the legacy row still held a token. This is the part the
 * operator can see.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = import.meta.dirname
const spec = (name: string) => readFileSync(join(HERE, 'connectors', name, 'spec.ts'), 'utf8')

/** Every channel, and whether it can be revoked through an API. */
const CHANNELS = [
  { dir: 'ebay', revokable: true },
  { dir: 'amazon-sp', revokable: false },
  { dir: 'amazon-ads', revokable: false },
  { dir: 'shopify', revokable: false },
  { dir: 'etsy', revokable: false },
  // Google has a revoke endpoint, but it ends the grant for every business on the same login (20261013b).
  { dir: 'google', revokable: false },
] as const

describe('revoke coverage (P6.4)', () => {
  it('exactly one channel has a revoke endpoint — the measured fact this rests on', () => {
    const withUrl = CHANNELS.filter((c) => spec(c.dir).includes('revokeUrl:')).map((c) => c.dir)
    expect(withUrl).toEqual(['ebay'])
  })

  it('every channel that CANNOT be revoked names where a human does it', () => {
    for (const c of CHANNELS.filter((x) => !x.revokable)) {
      const src = spec(c.dir)
      expect(src, `${c.dir} has no revokeHint`).toContain('revokeHint: {')
      expect(src, `${c.dir}'s hint has no url`).toMatch(/revokeHint: \{[\s\S]{0,400}url: 'https:\/\//)
    }
  })

  it('the one channel that CAN be revoked does not need a hint', () => {
    // A hint beside a working revoke would tell the operator to go and redo something
    // already done — the false instruction P6.2 avoided in its alert wording.
    expect(spec('ebay')).not.toContain('revokeHint')
  })

  it('each hint carries a sentence saying what is left, not just a link', () => {
    for (const c of CHANNELS.filter((x) => !x.revokable)) {
      const src = spec(c.dir)
      const at = src.indexOf('revokeHint: {')
      const block = src.slice(at, at + 500)
      expect(block, `${c.dir}`).toContain('label:')
      expect(block, `${c.dir}`).toContain('detail:')
      // The detail must say something about the grant, not repeat the label.
      expect(block.match(/detail: '[^']{40,}'/), `${c.dir}'s detail is too short to be useful`).toBeTruthy()
    }
  })
})

describe('the route (P6.4)', () => {
  const route = readFileSync(join(HERE, '..', '..', 'routes', 'accounts.routes.ts'), 'utf8')

  it('returns the hint', () => {
    expect(route).toContain('const revokeHint = !revokedAtChannel ? (spec?.auth.revokeHint ?? null) : null;')
    expect(route).toContain('revokeHint,')
  })

  it('returns NULL when the channel really did revoke it', () => {
    // Nothing left to do, so nothing to show. The ternary above is the whole rule and
    // this is the arm that would otherwise nag after a successful eBay revoke.
    expect(route).toContain('!revokedAtChannel ?')
  })
})

describe('the sentence an operator sees (P6.4)', () => {
  const web = (...path: string[]) => readFileSync(join(HERE, '..', '..', '..', '..', 'web', 'src', 'app', 'channels', ...path), 'utf8')
  const words = web('_lib', 'words.ts')
  const window = web('_connection', 'DisconnectWindow.tsx')

  it('nothing is left only when the channel took the right away; the words themselves are tested in the web (words.vitest.test.ts)', () => {
    expect(words).toContain('if (gone.revokedAtChannel) return null')
  })

  it('a half-done disconnect is NOT green: the window stays open with a warning', () => {
    expect(window).toContain('const rest = leftAtChannel(data, account.channelName)')
    expect(window).toContain('if (rest) setLeft(rest)')
    expect(window).toContain('<Banner tone="warning" title={left.title}>')
  })

  it('the window renders the link of the hint', () => {
    expect(window).toContain('{left.link && <Button')
    expect(window).toContain('rel="noreferrer noopener"')
  })
})
