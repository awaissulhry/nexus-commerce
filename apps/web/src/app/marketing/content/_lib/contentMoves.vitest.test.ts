/** Every old address of Content leads to a page that exists, its old folder is gone, and next.config.js holds it plain and with the business prefix. */
import { afterAll, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { CONTENT_AREA, contentCommands } from './contentRoutes'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CONTENT_MOVES } = require('./contentMoves.cjs') as { CONTENT_MOVES: Array<{ source: string; destination: string }> }
const APP = join(__dirname, '..', '..', '..'), WEB = join(APP, '..', '..'), folder = (address: string) => join(APP, ...address.split('?')[0].split('/').filter(Boolean).map(seg => (seg.startsWith(':') ? `[${seg.slice(1)}]` : seg)))
interface Redirect { source: string; destination: string; permanent?: boolean }
const configured = async (workspaces: boolean): Promise<Redirect[]> => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0'); /* eslint-disable-next-line @typescript-eslint/no-require-imports */ return (require(join(WEB, 'next.config.js')) as { redirects(): Promise<Redirect[]> }).redirects() }
afterAll(() => vi.unstubAllEnvs())

it('an old address leads to a page that is there; its own page is gone', () => {
  for (const move of CONTENT_MOVES) { expect([move.destination, existsSync(join(folder(move.destination), 'page.tsx'))]).toEqual([move.destination, true]); expect([move.source, existsSync(join(folder(move.source), 'page.tsx'))]).toEqual([move.source, false]) }
})
it('next.config.js holds each one, plain and under a business; none leads to another redirect', async () => {
  const plain = await configured(false), business = await configured(true)
  for (const { source, destination } of CONTENT_MOVES) { expect(plain).toContainEqual({ source, destination, permanent: true }); expect(business).toContainEqual({ source: `/w/:workspaceId${source}`, destination: `/w/:workspaceId${destination}`, permanent: true }) }
  const sources = new Set(CONTENT_MOVES.map(m => m.source)); for (const r of plain) expect([r.source, sources.has(r.destination.split('?')[0])]).toEqual([r.source, false])
})
it('the four tabs stand on disk, and each has a command', () => {
  expect(CONTENT_AREA.routes.map(r => r.label)).toEqual(['Library', 'A+ content', 'Brand Story', 'Brand kit'])
  for (const r of CONTENT_AREA.routes) expect([r.path, existsSync(join(folder(r.path), 'page.tsx'))]).toEqual([r.path, true])
  const commands = contentCommands(); for (const r of CONTENT_AREA.routes) expect(commands.some(c => c.href === r.path)).toBe(true)
})
