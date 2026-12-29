/**
 * Every door opens: an address that the web, the server (a button, a notice, a mail) or a redirect names leads to a page that is
 * on disk, and a command of the palette that calls the page has a page that listens. A page that moves away without its doors
 * fails here, not in front of a person ("This page is not here").
 *
 * It reads the sources: addresses written as text or as a template. `${…}` between two slashes stands for one part of the path, a
 * `${…}` behind a word for its question (`?…`). An address that is put together somewhere else is not checked.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = __dirname
const ROOT = join(APP, '..', '..', '..', '..')
const load = createRequire(__filename)
const { pathToRegexp } = load('next/dist/compiled/path-to-regexp') as { pathToRegexp: (path: string) => RegExp }

/** Packages, drafts that are not in the repository, the examples of the design system. */
const SKIP = new Set(['node_modules', 'dist', 'proto', '_catalog', 'test-support'])
function files(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (SKIP.has(e.name) ? [] : e.isDirectory() ? files(join(dir, e.name), keep) : keep(e.name) ? [join(dir, e.name)] : []))
}
const source = (name: string) => /\.(ts|tsx)$/.test(name) && !/\.test\.|\.d\.ts$/.test(name)

const HOLE = '\u0000'
const paths = files(APP, (name) => name === 'page.tsx' || name === 'route.ts')
  .map((file) => file.slice(APP.length).replace(/\/(page\.tsx|route\.ts)$/, '').split('/').filter((part) => !/^\(.*\)$/.test(part)).join('/') || '/')
const parts = (path: string) => path.split('/').slice(1)
/** A part of the page or of the address that can be anything fits every part of the other. */
const fits = (page: string, address: string) => {
  const [a, b] = [parts(page), parts(address)]
  const rest = a.findIndex((part) => /^\[\[?\.\.\./.test(part))
  if (rest >= 0 ? b.length < rest : a.length !== b.length) return false
  return a.slice(0, rest >= 0 ? rest : a.length).every((part, i) => part === b[i] || part.startsWith('[') || b[i].includes(HOLE))
}
const onDisk = (path: string) => paths.some((page) => fits(page, path))

type Redirect = { source: string; destination: string }
const redirects = (await (load(join(ROOT, 'apps/web/next.config.js')) as { redirects: () => Promise<Redirect[]> }).redirects()).filter((r) => !r.source.startsWith('/w/'))
const moved = redirects.map((r) => pathToRegexp(r.source))
const opens = (path: string) => onDisk(path) || moved.some((rule) => rule.test(path.split(HOLE).join('x')))

/** `/orders/${id}?tab=x` → `/orders/<hole>`; `/listings${query}` → `/listings`. */
const pathOf = (address: string) => address.replace(/([^/])\$\{(?:[^{}]|\{[^{}]*\})*\}$/, '$1').replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, HOLE).split(/[?#]/)[0].replace(/(.)\/$/, '$1')
/** Not a page: the API (also its papers and the Shopify part, whose callers put `/api` in front) and files. */
const NO_PAGE = /^\/(api|backend|w|products-tabs|shopify-linked)(\/|$)|\.[a-z]{2,4}$/

function doors(dir: string, pattern: RegExp): Array<{ address: string; file: string }> {
  return files(dir, source).flatMap((file) => {
    const text = readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')
    return [...text.matchAll(pattern)].map((m) => ({ address: m[1], file: file.slice(ROOT.length + 1) }))
  })
}
const closed = (list: Array<{ address: string; file: string }>) => list.filter(({ address }) => { const path = pathOf(address); return !NO_PAGE.test(path) && !opens(path) }).map(({ address, file }) => `${address}  ←  ${file}`)

const WEB = /(?:\bhref\s*[=:]\s*\{?\s*|(?:push|replace|assign|redirect|permanentRedirect)\(\s*)[`'"](\/[a-zA-Z](?:[^`'"\s$]|\$\{(?:[^{}]|\{[^{}]*\})*\})*)[`'"]/g
const SERVER = /\b(?:href|link|actionUrl|deepLink|page)\s*:\s*[`'"](\/[a-zA-Z](?:[^`'"\s$]|\$\{(?:[^{}]|\{[^{}]*\})*\})*)[`'"]/g

describe('every door opens', () => {
  it('finds the doors (the search itself works)', () => {
    expect([opens('/orders/all'), opens('/orders/abc'), opens('/fulfillment/replenishment/suppliers/abc'), opens('/channels/mapping/value-maps')]).toEqual([true, true, false, false])
    expect(doors(join(ROOT, 'apps/api/src'), SERVER).length).toBeGreaterThan(60)
    expect(doors(join(ROOT, 'apps/web/src'), WEB).length).toBeGreaterThan(300)
  })
  it('🔴 the web: links and jumps', () => expect(closed(doors(join(ROOT, 'apps/web/src'), WEB))).toEqual([]))
  it('🔴 the server: buttons, notices and mails', () => expect(closed(doors(join(ROOT, 'apps/api/src'), SERVER))).toEqual([]))
  it('🔴 a redirect leads to a page, not to another redirect or to nothing', () => {
    expect(redirects.filter((r) => r.destination.startsWith('/')).map((r) => ({ from: r.source, to: r.destination.split('?')[0].replace(/\/:\w+\*/g, '').replace(/:\w+/g, HOLE) })).filter(({ to }) => !NO_PAGE.test(to) && !opens(to)).map(({ from, to }) => `${from} → ${to.split(HOLE).join('x')}`)).toEqual([])
  })
  it('🔴 a command that calls the page is heard by a page', () => {
    const text = (file: string) => readFileSync(file, 'utf8')
    const all = files(join(ROOT, 'apps/web/src'), source).filter((file) => !file.endsWith('CommandPalette.tsx')).map(text).join('\n')
    const palette = text(join(ROOT, 'apps/web/src/components/CommandPalette.tsx'))
    const calls = [...new Set([...palette.matchAll(/CustomEvent\(\s*'([^']+)'/g)].map((m) => m[1]))]
    expect(calls.length).toBeGreaterThan(3)
    // The "?" window is the palette's own: it hears that call itself.
    expect(calls.filter((name) => !all.includes(name) && !palette.includes(`addEventListener('${name}'`))).toEqual([])
  })
})
