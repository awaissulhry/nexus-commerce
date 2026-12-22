import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EVENT_DEFINITIONS } from '@nexus/factory-domain/events/catalogue'

/**
 * A page that listens for a change nobody sends looks right and stays old. So every name these pages listen for is the front of a real change
 * that reaches an open page.
 */
const LIVE = (EVENT_DEFINITIONS as readonly { readonly type: string; readonly live?: unknown }[]).filter((event) => event.live).map((event) => event.type)
const FOLDERS = [__dirname, join(__dirname, '../../purchasing/buying')]
const filesIn = (folder: string): string[] => readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? filesIn(join(folder, name)) : /\.tsx?$/.test(name) && !name.includes('.test.') ? [join(folder, name)] : []))
const listenedIn = (source: string): string[] => [
  ...[...source.matchAll(/const EVENTS = \[([^\]]*)\]/g)].flatMap((found) => [...found[1]!.matchAll(/'([^']+)'/g)].map((name) => name[1]!)),
  ...[...source.matchAll(/change\.type(?:\.startsWith\(| === )'([^']+)'/g)].map((found) => found[1]!),
]

describe('what the pages of Stock and Buying listen for', () => {
  const heard = FOLDERS.flatMap(filesIn).flatMap((file) => listenedIn(readFileSync(file, 'utf8')).map((name) => [file.replace(join(__dirname, '../../'), ''), name] as const))
  it('is a change that is really sent to an open page', () => {
    expect(heard.length).toBeGreaterThan(20)
    expect(heard.filter(([, name]) => !LIVE.some((type) => type.startsWith(name)))).toEqual([])
  })
  it('the numbers on the tabs hear a count that waits for a second person', () => {
    const tabs = listenedIn(readFileSync(join(__dirname, 'use-counts.ts'), 'utf8'))
    for (const type of ['inventory.count_changed', 'inventory.count_applied', 'inventory.receipt_posted']) expect(tabs.some((name) => type.startsWith(name)), type).toBe(true)
  })
})
