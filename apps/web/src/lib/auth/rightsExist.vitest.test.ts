/**
 * A right that is asked for has to exist. 25 December 2026: Today asked for `outbound.view` and `messages.reply`, two names nobody
 * holds, so only the owner saw what to ship and only the owner could answer a buyer there. Web and server, every place that names a
 * right in quotes; better still is the name from @nexus/shared/permissions. (The rights of Meta's and Google's own API are not ours.)
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ALL_PERMISSIONS } from '@nexus/shared/permissions'
import { expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..', '..', '..', '..')
const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (['node_modules', 'generated', 'proto'].includes(e.name) ? [] : files(`${dir}/${e.name}`)) : /\.tsx?$/.test(e.name) && !/\.test\.|\.d\.ts$|^(meta|google)-ads/.test(e.name) ? [`${dir}/${e.name}`] : []))
// The first word has two letters or more: `params.has('f.plan')` asks an address, not a right.
const NAME = "'([a-z][A-Za-z]+(?:\\.[A-Za-z]+)+)'"
const ASKS = [new RegExp(`\\b(?:has|can|may|need|usePermission|requirePermission|requireWebPermission|assertRequestPermission)\\(\\s*(?:\\w+,\\s*)?${NAME}`, 'g'), new RegExp(`\\b(?:permission|right)\\??:\\s*${NAME}`, 'g'), /permission="([a-z][A-Za-z]*(?:\.[A-Za-z]+)+)"/g]

it('🔴 every right that the code asks for is in the registry', () => {
  const known = new Set(ALL_PERMISSIONS)
  const found = ['apps/web/src', 'apps/api/src'].flatMap(files).flatMap((file) => { const text = readFileSync(join(ROOT, file), 'utf8'); return ASKS.flatMap((ask) => [...text.matchAll(ask)].map((m) => ({ file, right: m[1] }))) })
  expect(found.length, 'the search finds the places').toBeGreaterThan(200)
  expect(found.filter(({ right }) => !known.has(right)).map(({ file, right }) => `${file}: ${right}`)).toEqual([])
})
