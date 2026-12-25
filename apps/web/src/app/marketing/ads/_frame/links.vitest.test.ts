/**
 * A link inside the platform goes straight to its page: never to an address that only sends on. Old addresses go on working for what
 * people saved, and the menu names them as its own (`also`), so that their row is marked.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ADS_ROOT } from './menu'

const ADS = join(__dirname, '..')
const files: string[] = []
const walk = (dir: string) => { for (const n of readdirSync(dir)) { const f = join(dir, n); if (statSync(f).isDirectory()) walk(f); else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(f) } }
walk(ADS)
/** Pages that send every visitor on. One that sends on only for an old question (`if (…)`) is still a page. */
const movedOn = files.filter((f) => f.endsWith('/page.tsx') && !f.includes('[')).filter((f) => { const s = readFileSync(f, 'utf8'); return /^ {2}(return movedTo|redirect)\(/m.test(s) && !/<[A-Z]\w+/.test(s) }).map((f) => relative(ADS, f).replace(/\/page\.tsx$/, ''))

describe('links', () => {
  it('knows the old addresses', () => { expect(movedOn).toEqual(expect.arrayContaining(['dashboard', 'ebay', 'portfolios', 'ebay/change-log', 'campaign-builder', 'bulk'])); expect(movedOn).not.toContain('ebay/automation') })
  it('none leads to an address that only sends on', () => {
    const old = new RegExp(`['"\`](?:${ADS_ROOT}|\\$\\{ADS(?:_ROOT|_BASE)?\\})/(${movedOn.map((x) => x.replace(/[-/]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|')})(?=['"\`?#])`)
    const wrong = files.filter((f) => !f.endsWith('_frame/menu.ts')).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((line, i) => { const at = /^\s*(\*|\/\/|\/\*)/.test(line) ? null : old.exec(line); return at ? [`${relative(ADS, f)}:${i + 1} ${at[1]}`] : [] }))
    expect(wrong).toEqual([])
  })
})
