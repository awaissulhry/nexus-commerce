/** Every old address of Drafts, the AI list, Gap analysis and the old editors leads to a page that exists; its old page is gone; Cmd+K knows the new places only. */
import { afterAll, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

interface Move { source: string; destination: string; has?: Array<{ key: string; value: string }>; permanent?: boolean }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { TABS_MOVES } = require('./tabsMoves.cjs') as { TABS_MOVES: Move[] }
const APP = join(__dirname, '..', '..'), WEB = join(APP, '..', '..'), folder = (address: string) => join(APP, ...address.split('?')[0].split('/').filter(Boolean).map((part) => (part === ':id' ? '[id]' : part)))
const configured = async (workspaces: boolean): Promise<Move[]> => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0'); /* eslint-disable-next-line @typescript-eslint/no-require-imports */ return (require(join(WEB, 'next.config.js')) as { redirects(): Promise<Move[]> }).redirects() }
afterAll(() => vi.unstubAllEnvs())

it('🔴 an old address leads to a page that is there; its own page is gone', () => {
  for (const { source, destination } of TABS_MOVES) {
    expect([destination, existsSync(join(folder(destination), 'page.tsx'))]).toEqual([destination, true])
    expect([source, existsSync(join(folder(source), 'page.tsx'))]).toEqual([source, false])
  }
})
it('next.config.js holds each one, plain and under a business; none leads to another redirect', async () => {
  const plain = await configured(false), business = await configured(true)
  for (const move of TABS_MOVES) {
    expect(plain).toContainEqual({ ...move, permanent: true })
    expect(business).toContainEqual({ ...move, source: `/w/:workspaceId${move.source}`, destination: `/w/:workspaceId${move.destination}`, permanent: true })
  }
  const sources = new Set(TABS_MOVES.map((m) => m.source))
  for (const r of plain) expect([r.source, sources.has(r.destination.split('?')[0])]).toEqual([r.source, false])
})
it('a link that names a market comes before the plain one', () => {
  const gaps = TABS_MOVES.filter((m) => m.source === '/listings/ebay/gaps')
  expect(gaps.map((m) => !!m.has)).toEqual([true, false])
})
it('Cmd+K leads to the new places only', () => {
  const palette = readFileSync(join(WEB, 'src/components/CommandPalette.tsx'), 'utf8')
  for (const { source } of TABS_MOVES) expect([source, palette.includes(`href: '${source}'`)]).toEqual([source, false])
})
