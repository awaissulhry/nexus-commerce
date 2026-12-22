import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { approvalMailUrl } from '@nexus/factory-domain/approvals-out/rules'
import { publicDocPath } from '@nexus/factory-domain/compliance/public-doc/code'
import { privacyNoticeUrl } from '@nexus/factory-domain/email/footer'
import { portalEmailSettingsUrl, portalHomeUrl, portalRecordUrl } from '@nexus/factory-domain/portal/home/links'
import { unsubscribeUrl } from '@nexus/factory-domain/portal/notifications/mail'
import { exportLink } from '@nexus/factory-domain/views/export/mail'

/**
 * Every address a mail (or a link given by hand) of the API carries has a page in this app: the paths are read from the API's and the
 * domain's own source, so a new kind of mail with an address nobody built fails here, not at the reader's.
 */

const APP = fileURLToPath(new URL('.', import.meta.url))
const ROOT = join(APP, '../../../..')
const WEB = 'https://factory.example.com'

const files = (folder: string, ends: (name: string) => boolean): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'testing' ? [] : files(path, ends)
    return ends(name) ? [path] : []
  })

/** The app's pages and handlers as patterns: `(group)` folders fall away, `[param]` takes one part, `[...rest]` any. */
const ROUTES = files(APP, (name) => name === 'page.tsx' || name === 'route.ts').map((path) => {
  const parts = path.slice(APP.length).split(sep).slice(0, -1).filter((part) => !/^\(.*\)$/.test(part))
  const pattern = parts.map((part) => (/^\[\[?\.\.\..+\]\]?$/.test(part) ? '.+' : /^\[.+\]$/.test(part) ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')
  return new RegExp(`^/${pattern}/?$`)
})
const hasPage = (path: string): boolean => ROUTES.some((route) => route.test(path))

/** The path of an address, its values (`${…}`) as one made-up word, without what follows `?` or `#`. */
const pathOf = (address: string): string => address.replace(/\$\{[^}]*\}/g, 'x').split(/[?#]/)[0]!.replace(/(?!^)\/+$/, '')

const SOURCES = ['apps/factory-api/src', 'packages/factory-domain/src'].flatMap((folder) => files(join(ROOT, folder), (name) => name.endsWith('.ts') && !name.includes('.test.')))
const written = new Set<string>()
for (const file of SOURCES) {
  const text = readFileSync(file, 'utf8')
  // auth.link('/reset-password', token) and the constants given to it.
  for (const [, path] of text.matchAll(/\.link\(\s*'(\/[^']+)'/g)) written.add(pathOf(path!))
  for (const [, path] of text.matchAll(/\b(?:HAND_LINK|WELCOME)_PATH\s*=\s*'(\/[^']+)'/g)) written.add(pathOf(path!))
  // `${webOrigin}/l#token=…`, `${origin}/w/${company}/…`
  for (const [, rest] of text.matchAll(/`\$\{[^}]*[oO]rigin[^}]*\}(\/[^`\s]*)`/g)) if (pathOf(rest!) !== '/') written.add(pathOf(rest!))
}

describe('the links of our mails', () => {
  it('are found in the source (the reading below is not empty)', () => {
    for (const known of ['/l', '/reset-password', '/accept-invitation', '/p/signin', '/p/signin/continue', '/p/welcome', '/p/unsubscribe']) expect([...written], known).toContain(known)
  })

  it('each open a page of this app', () => {
    expect([...written].filter((path) => !hasPage(path)).sort()).toEqual([])
  })

  it('and so do those built by the domain', () => {
    const built = [
      unsubscribeUrl(WEB, 'pu1.x'),
      portalHomeUrl(WEB, 'SEED-MOTO'),
      portalRecordUrl(WEB, 'SEED-MOTO', 'SalesOrder', 'x', null),
      portalEmailSettingsUrl(WEB, 'SEED-MOTO'),
      privacyNoticeUrl(WEB, 'x'),
      approvalMailUrl(WEB, 'x'),
      exportLink(WEB, 'DEMO', '/sales/orders', 'x'),
      `${WEB}${publicDocPath('7K3QM2XA')}`,
    ]
    expect(built.map((address) => pathOf(address.slice(WEB.length))).filter((path) => !hasPage(path))).toEqual([])
  })
})
