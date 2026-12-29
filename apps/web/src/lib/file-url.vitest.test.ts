import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fileUrl } from './file-url'

const SRC = join(__dirname, '..')
/** The ads pages belong to another piece of work: their plain links are known and repaired there. */
const NOT_OURS = [/^app\/marketing\/(ads|advertising)\//, /^app\/proto\//, /^app\/settings\/advertising\//]

/**
 * The addresses of the API a file opens in the browser without `fileUrl`. A name that holds `getBackendUrl()` is followed through
 * the file (`const api = …`, `const report = api(…)`), up to the link, the new tab or the photo. EventSource and fetch are fine:
 * install-fetch.ts gives both the business. A link that writes `workspaceId` itself is fine too.
 */
function plainLinks(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  const names = new Set<string>()
  const holds = (text: string) => /getBackendUrl\(/.test(text) || [...names].some((name) => new RegExp(String.raw`(?<![\w$.'"/-])${name}(?![\w$'"/:-])`).test(text))
  const made = [...code.matchAll(/\bconst (\w+)(?:: \w+)? = (?!await|useState|useRef|useMemo|new )([^\n]*(?:\n\s+(?!\s|const |let |return\b|if |function |export |[})])[^\n]*)?)/g)].filter(([, , value]) => !/\bfetch\(|fileUrl\(|new EventSource|request\(/.test(value))
  for (let more = true; more;) { more = false; for (const [, name, value] of made) if (!names.has(name) && holds(value)) { names.add(name); more = true } }
  const opened = [
    ...[...code.matchAll(/\b(?:href|src|poster)=\{([^\n]*?)\}[\s/>]/g)].map((m) => m[1]), ...[...code.matchAll(/\bhref: ((?:\((?:[^()\n]|\([^()\n]*\))*\)|[^,\n}(])+)/g)].map((m) => m[1]),
    ...[...code.matchAll(/window\.open\(\s*([\s\S]{0,200}?)(?:, '_blank'|,\s*\n|\))/g)].map((m) => m[1]), ...[...code.matchAll(/\.href = ([^\n]+)/g)].map((m) => m[1]),
  ].filter((value) => !/fileUrl\(|\bworkspaceId\b/.test(value) && holds(value))
  // A helper for a link that other files use: its name says so.
  const lent = made.filter(([, name]) => /(Href|Link)$|^fileUrl$/.test(name) && names.has(name) && code.includes(`export const ${name} `)).map(([, name]) => `export ${name}`)
  return [...opened, ...lent].map((x) => x.trim())
}
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name)
  return entry.isDirectory() ? files(path) : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
})

describe('the address of a file of the API', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
  const at = (pathname: string) => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1'); vi.stubGlobal('window', { location: { pathname, origin: 'https://nexus.example.test' } }) }

  it('🔴 the business of the page stands in it, once, beside the words that are there', () => {
    at('/w/business_one/orders/all')
    expect(fileUrl('/api/orders/1/invoice.html')).toBe('https://nexus.example.test/backend/api/orders/1/invoice.html?workspaceId=business_one')
    expect(fileUrl('/api/insights/customers?format=csv')).toBe('https://nexus.example.test/backend/api/insights/customers?format=csv&workspaceId=business_one')
  })
  it('a page without a business asks as before, and an address that is not ours stays as it is', () => {
    at('/orders/all')
    expect(fileUrl('/api/orders/1/invoice.html')).toBe('https://nexus.example.test/backend/api/orders/1/invoice.html')
    at('/w/business_one/orders/all')
    for (const other of ['https://labels.example.test/1.pdf', '/apiary.pdf', 'blob:https://nexus.example.test/1', 'data:text/plain,x']) expect(fileUrl(other)).toBe(other)
  })
  it('the finder sees the ways it was written', () => {
    for (const line of [
      '<a href={`${getBackendUrl()}/api/orders/1/export.json`} download>', "const api = (p: string) => `${getBackendUrl()}/api${p}`\n<a href={api('/x.pdf')} download>", "const api = (p: string) => `${getBackendUrl()}/api${p}`\nwindow.open(api('/x'), '_blank')",
      "const size = 'sm'\n  const api = (p: string) => `${getBackendUrl()}/api${p}`\n  <a href={api('/x.pdf')} download>", "const api = (p: string) => `${getBackendUrl()}/api${p}`\nconst reportHref = api('/r.pdf')\nconst menu = [{ href: reportHref }]", 'window.open(\n      `${getBackendUrl()}/api/insights/customers?x`,\n      \'_blank\',\n    )', "const api = (p: string) => `${getBackendUrl()}/api${p}`\nexport const slipsHref = (id: string) => api(`/s/${id}`)",
    ]) expect({ line, seen: plainLinks(line).length }).toEqual({ line, seen: 1 })
    for (const line of ["<a href={fileUrl('/api/x.pdf')} download>", "fetch(`${getBackendUrl()}/api/x`)", 'new EventSource(`${getBackendUrl()}/api/events`)', '<Link href={ordersHref}>', 'const base = getBackendUrl()\nconst menu = [{ href: exportHref(base, workspaceId) }]', "const api = (p: string) => fileUrl(`/api${p}`)\n<a href={api('/x')} download>"]) expect({ line, seen: plainLinks(line) }).toEqual({ line, seen: [] })
  })
  it('🔴 no page opens a file of the API without its business', () => {
    const found = Object.fromEntries(files(SRC).map((path) => [relative(SRC, path), plainLinks(readFileSync(path, 'utf8'))] as const).filter(([path, links]) => links.length > 0 && !NOT_OURS.some((one) => one.test(path))))
    expect(found, 'use fileUrl (lib/file-url.ts)').toEqual({})
  }, 60_000)
})
