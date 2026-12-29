/** Every old address of the log pages, Connections, the two logs, the recycle bin and Settings leads to a page that exists; its old page is gone; the sign-in return address of eBay never moves. */
import { afterAll, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { channelsCommands } from './channelsRoutes'
import { settingsCommands } from '../../settings/_lib/settingsRoutes'

interface Move { source: string; destination: string; has?: unknown; permanent?: boolean }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CHANNELS_MOVES } = require('./channelsMoves.cjs') as { CHANNELS_MOVES: Move[] }
const APP = join(__dirname, '..', '..'), WEB = join(APP, '..', '..'), folder = (address: string) => join(APP, ...address.split('?')[0].split('/').filter(Boolean))
const configured = async (workspaces: boolean): Promise<Move[]> => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0'); /* eslint-disable-next-line @typescript-eslint/no-require-imports */ return (require(join(WEB, 'next.config.js')) as { redirects(): Promise<Move[]> }).redirects() }
afterAll(() => vi.unstubAllEnvs())

it('an old address leads to a page that is there; its own page is gone', () => {
  for (const { source, destination } of CHANNELS_MOVES) {
    expect([destination, existsSync(join(folder(destination), 'page.tsx'))]).toEqual([destination, true])
    if (!source.includes(':')) expect([source, existsSync(join(folder(source), 'page.tsx'))]).toEqual([source, false])
  }
})
it('next.config.js holds each one, plain and under a business; none leads to another redirect', async () => {
  const plain = await configured(false), business = await configured(true)
  for (const move of CHANNELS_MOVES) {
    expect(plain).toContainEqual({ ...move, permanent: true })
    expect(business).toContainEqual({ ...move, source: `/w/:workspaceId${move.source}`, destination: `/w/:workspaceId${move.destination}`, permanent: true })
  }
  const sources = new Set(CHANNELS_MOVES.map((m) => m.source))
  for (const r of plain) expect([r.source, sources.has(r.destination.split('?')[0])]).toEqual([r.source, false])
})
it('the address that eBay sends a person back to stays where it is', () => {
  expect(existsSync(join(folder('/settings/channels/ebay-callback'), 'page.tsx'))).toBe(true)
  const type = CHANNELS_MOVES.find((m) => m.source.startsWith('/settings/channels/:type'))!
  const pattern = new RegExp(`^${type.source.replace(/:type\((.*)\)$/, '($1)')}$`)
  expect([pattern.test('/settings/channels/google'), pattern.test('/settings/channels/ebay-callback')]).toEqual([true, false])
})
it('Cmd+K leads to the new places only', () => {
  const sources = new Set(CHANNELS_MOVES.map((m) => m.source))
  for (const c of [...channelsCommands(), ...settingsCommands()]) expect([c.id, sources.has(c.href.split('?')[0])]).toEqual([c.id, false])
})
