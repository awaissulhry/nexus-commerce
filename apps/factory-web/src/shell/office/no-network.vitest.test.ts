import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createApiClient } from '../../lib/api/client'
import type { Locale } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { liveNoticeOf } from './network'
import { OfficeShellView } from './view/OfficeShellView'

/**
 * owr-b-86 (G528; build/notes/w2b-f6-floor-offline-tabs.md § Gaps "The Office has no hold words"): with no network the office said
 * nothing. Now the shell's ONE live notice (owr-b-3 W12: the same element in a list head, a record band and a window's bar) says it in
 * TRUE words — every word proven here: "No network — nothing can be saved until it is back" (a request with no network fails at once and
 * nothing is kept to send later: the client case below). With a network but the live stream lost, the old words stay.
 */

vi.mock('./chat/use-chat-count', () => ({ useChatCount: () => null }))

const model = (id: string) => designScreen.cases.find((entry) => entry.id === id)!.model
function draw(id: string, locale: Locale = 'en'): string {
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, createElement(OfficeShellView, { model: model(id) })))
}
const head = (html: string) => html.slice(html.indexOf('<div class="nds-workspace-subheader">'), html.indexOf('<main id="main-content"'))
const topBar = (html: string) => html.slice(html.indexOf('<header'), html.indexOf('</header>'))

describe('which words the live notice says', () => {
  it('no network wins; the stream lost with a network keeps the old words; live or connecting: nothing', () => {
    expect(liveNoticeOf('offline', 'offline')).toBe('noNetwork')
    expect(liveNoticeOf('live', 'offline')).toBe('noNetwork')
    expect(liveNoticeOf('offline', 'online')).toBe('paused')
    expect(liveNoticeOf('offline', undefined)).toBe('paused')
    expect(liveNoticeOf('live', 'online')).toBeNull()
    expect(liveNoticeOf('connecting', 'online')).toBeNull()
  })
})

describe('the shell says it where a click waits: a list head and a window bar (en + it)', () => {
  it('no network: the true words, with their tip, in the same notice element', () => {
    const html = head(draw('no-network'))
    expect(html).toContain('No network — nothing can be saved until it is back')
    expect(html).toContain('title="Nothing reads or saves until the network is back."')
    expect(html).toContain('class="fw-live fw-live-offline" role="status"')
    expect(html).not.toContain('Updates paused')
    expect(head(draw('no-network', 'it'))).toContain('Nessuna rete — non si può salvare nulla finché non torna')
    expect(topBar(draw('window-no-network'))).toContain('No network — nothing can be saved until it is back')
  })

  it('a network, the stream lost: the old words; live: no notice at all', () => {
    expect(head(draw('live-offline'))).toContain('Updates paused — reconnecting…')
    expect(head(draw('live-offline'))).not.toContain('No network')
    expect(draw('live')).not.toContain('fw-live-offline')
  })
})

describe('the words are true', () => {
  it('a save with no network fails at once and nothing is kept to send later (one try, no queue)', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch') // what a browser with no network answers
    })
    const api = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
    await expect(api.post('/sales/orders', { body: { note: 'made up' } })).rejects.toMatchObject({ kind: 'unavailable', code: 'network' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('the shell reads the browser network (navigator.onLine + its events) and hands it to the view', () => {
    const hook = readFileSync(new URL('./use-network.ts', import.meta.url), 'utf8')
    expect(hook).toContain('useSyncExternalStore(subscribe, browserNetwork, () => \'online\')')
    expect(hook).toContain("window.addEventListener('online', onChange)")
    expect(hook).toContain("window.addEventListener('offline', onChange)")
    expect(hook).toContain("navigator.onLine ? 'online' : 'offline'")
    const shell = readFileSync(new URL('./OfficeShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('const network = useBrowserNetwork()')
    expect(shell).toMatch(/live,\s*\n\s*network,/)
  })
})
