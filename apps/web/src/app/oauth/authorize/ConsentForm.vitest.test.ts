/**
 * MCP.5 — the consent form says who is asking, where it returns, which business and what it may
 * do; and it cannot be submitted without a business the person may connect and a 6-digit code.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ConsentForm, type ConsentFormProps, type ConsentView } from './ConsentForm'
import { CONSENT } from './consentWords'

const view: ConsentView = {
  clientName: 'Claude',
  redirectHost: 'claude.ai',
  loopback: false,
  scopes: ['nexus.read', 'nexus.write'],
  mfaEnrolled: true,
  businesses: [
    { id: 'w1', name: 'Xavia', canConnect: true },
    { id: 'w2', name: 'Other shop', canConnect: false },
  ],
  lockedWorkspaceId: null,
}

const noop = () => undefined
function render(overrides: Partial<ConsentFormProps> = {}, viewOverrides: Partial<ConsentView> = {}) {
  return renderToStaticMarkup(createElement(ConsentForm, {
    view: { ...view, ...viewOverrides },
    workspaceId: 'w1', allowWrite: true, allowRun: false, code: '', busy: false, error: null,
    onWorkspace: noop, onAllowWrite: noop, onAllowRun: noop, onCode: noop, onApprove: noop, onDeny: noop,
    ...overrides,
  }))
}

/** Held with its reason (never silently grey): it keeps its focus and says why. */
const connectDisabled = (html: string) => /<button(?=[^>]*aria-disabled="true")[^>]*>(?:Connect|Connecting…)<\/button>/.test(html) && !/<button[^>]*type="submit"/.test(html)

describe('MCP.5 — consent form', () => {
  it('names the app and where it returns', () => {
    const html = render()
    expect(html).toContain('Connect Claude to Nexus')
    expect(html).toContain('claude.ai')
    expect(html).not.toContain('program on this computer')
  })

  it('warns when it returns to a program on this computer', () => {
    expect(render({}, { loopback: true, redirectHost: 'localhost:53682' })).toContain('program on this computer')
  })

  it('offers only businesses the person may connect', () => {
    const html = render()
    expect(html).toMatch(/<option value="w1"[^>]*>Xavia<\/option>/)
    expect(html).toMatch(/<option value="w2" disabled=""[^>]*>Other shop — needs ai.run<\/option>/)
  })

  it('offers "ask for changes" only when the app asked for it', () => {
    expect(render()).toContain('Ask for changes')
    expect(render({}, { scopes: ['nexus.read'] })).not.toContain('Ask for changes')
  })

  it('Connect waits for a 6-digit code', () => {
    expect(connectDisabled(render({ code: '12345' }))).toBe(true)
    expect(connectDisabled(render({ code: '123456' }))).toBe(false)
  })

  it('without two-factor authentication there is no form, only the way to turn it on', () => {
    const html = render({}, { mfaEnrolled: false })
    expect(html).toContain('Turn on two-factor authentication')
    expect(html).toContain('href="/settings/profile"')
    expect(html).not.toContain('one-time-code')
  })

  it('with no business to connect, it says why and offers only Cancel', () => {
    const html = render({ workspaceId: '' }, { businesses: [{ id: 'w2', name: 'Other shop', canConnect: false }] })
    expect(html).toContain('needs the permission to use the assistant')
    expect(html).not.toContain('one-time-code')
  })
})

describe('C5 — nexus.run: letting Claude run the changes set to run by rule', () => {
  const RUN = 'Run the changes your business set to run by rule'
  const runBox = (html: string) => new RegExp(`<input[^>]*>[^<]*(?:<[^>]+>)*[^<]*${RUN}`).exec(html)?.[0] ?? ''

  it('is offered only when the app asked for it, and starts unticked', () => {
    const html = render({}, { scopes: ['nexus.read', 'nexus.write', 'nexus.run'] })
    expect(html).toContain(RUN)
    expect(runBox(html)).not.toContain('checked=""')
    expect(render()).not.toContain(RUN)
  })

  it('can be ticked only while Claude may ask for changes', () => {
    const asked = { scopes: ['nexus.read', 'nexus.write', 'nexus.run'] as ConsentView['scopes'] }
    expect(runBox(render({ allowRun: true }, asked))).toContain('checked=""')
    expect(runBox(render({ allowWrite: false, allowRun: true }, asked))).toContain('disabled=""')
    expect(runBox(render({ allowWrite: false, allowRun: true }, asked))).not.toContain('checked=""')
  })
})

describe('C4 — a business’s own Claude URL locks the consent to that business', () => {
  const locked: Partial<ConsentView> = { lockedWorkspaceId: 'w1', businesses: [{ id: 'w1', name: 'Xavia', canConnect: true }] }

  it('names the one business, with no choice of another', () => {
    const html = render({}, locked)
    expect(html).not.toContain('<select')
    expect(html).toMatch(/<dt>Business<\/dt><dd>Xavia/)
    expect(html).toContain('This connection is for Xavia only')
    expect(connectDisabled(render({ code: '123456' }, locked))).toBe(false)
  })

  it('a business the person cannot connect: it says so and offers only Cancel', () => {
    const html = render({ workspaceId: '' }, { lockedWorkspaceId: 'w9', businesses: [] })
    expect(html).toContain('cannot connect Claude to the business this connection is for')
    expect(html).not.toContain('one-time-code')
    expect(html).not.toContain('<select')
  })

  it('the plain URL still offers the choice', () => {
    expect(render({}, { lockedWorkspaceId: null })).toContain('<select')
  })
})

describe('MCP.12 — the consent page follows the theme and has one look with the other pages outside', () => {
  const source = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8')

  it('stands in the common frame, which applies the saved theme before anything is drawn', () => {
    expect(source('Consent.tsx')).toMatch(/<OutsideSheet /)
    expect(source('../../_outside/OutsideFrame.tsx')).toMatch(/localStorage\.getItem\('\$\{THEME_KEY\}'\)/)
    expect(source('../../../lib/theme/use-theme.ts')).toContain("'nexus:theme'")
    expect(source('../../_outside/OutsideFrame.tsx')).toContain("const THEME_KEY = 'nexus:theme'")
  })

  it('"Claude may" names the group of ticks', () => {
    const html = render()
    const [, id] = /<h2 id="([^"]+)"[^>]*>Claude may<\/h2>/.exec(html) ?? []
    expect(id).toBeTruthy()
    expect(html).toContain(`role="group" aria-labelledby="${id}"`)
  })

  it('the last number does not connect by itself: only the button does', () => {
    expect(source('ConsentForm.tsx')).not.toMatch(/onComplete/)
  })

  it('says the same in Italian, with the app and the business named', () => {
    const html = render({ words: CONSENT.it, code: '' }, { lockedWorkspaceId: 'w1' })
    expect(html).toContain('Collega Claude a Nexus')
    expect(html).toContain('Questo collegamento è solo per Xavia')
    expect(html).not.toMatch(/\{\w+\}/)
  })
})
