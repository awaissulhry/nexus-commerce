/**
 * A page of ours that leads to Commerce names the place where the thing stands now, not an address that only sends on: each press would
 * load two pages, and one day the old address goes. The lists of moved addresses are the ones that `next.config.js` reads.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const need = createRequire(import.meta.url), ADS = join(__dirname, '..'), APP = join(ADS, '..', '..')
const { pathToRegexp } = need('next/dist/compiled/path-to-regexp') as { pathToRegexp: (source: string) => RegExp }
const files = (dir: string, fits: (name: string) => boolean): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), fits) : fits(e.name) ? [join(dir, e.name)] : []))
const moved = files(APP, (n) => n.endsWith('Moves.cjs')).flatMap((f) => Object.values(need(f) as Record<string, unknown>).flatMap((x) => (Array.isArray(x) ? (x as Array<{ source: string }>) : []))).map((m) => ({ source: m.source, fits: pathToRegexp(m.source) }))
/** What stands in quotes and looks like an address, without what is typed into it. */
const addresses = (text: string): string[] => [...text.matchAll(/(["'`])(\/[a-z][^"'`\s]*)\1/g)].map((m) => m[2]!.replace(/\$\{[^}]*\}/g, 'x').split(/[?#]/)[0]!)

describe('our links to Commerce', () => {
  it('the lists of moved addresses are read', () => { expect(moved.length).toBeGreaterThan(40); expect(moved.some((m) => m.fits.test('/settings/channels/google'))).toBe(true) })
  it('none of them names an address that only sends on', () => {
    const old = files(ADS, (n) => /\.tsx?$/.test(n) && !n.includes('.test.')).flatMap((f) => addresses(readFileSync(f, 'utf8')).filter((a) => !a.startsWith('/marketing/ads') && moved.some((m) => m.fits.test(a))).map((a) => `${relative(ADS, f)} ${a}`))
    expect([...new Set(old)]).toEqual([])
  })
})
