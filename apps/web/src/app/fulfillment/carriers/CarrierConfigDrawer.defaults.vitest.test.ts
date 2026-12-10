/**
 * Carrier drawer, Defaults tab: "Prefer cheapest" and "Prefer fastest" were saved but never read by the server, and
 * Nexus already always picks the cheapest service. The two toggles are gone; one honest line says what happens, and
 * the tab no longer saves those keys.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/i18n/use-translations', () => ({ useTranslations: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }))

const { DefaultsTab, initialPreferences } = await import('./CarrierConfigDrawer')

const render = (initial: Record<string, unknown> | null) =>
  renderToStaticMarkup(createElement(DefaultsTab, { carrierCode: 'SENDCLOUD', initial, onSaved: () => {} }))

describe('Carrier drawer Defaults tab', () => {
  it('shows no Prefer cheapest / Prefer fastest toggles, and the honest line instead', () => {
    const html = render({ preferCheapest: false, preferFastest: true })
    expect(html).not.toContain('Prefer cheapest')
    expect(html).not.toContain('Prefer fastest')
    expect(html).toContain('Nexus always picks the cheapest service for the destination.')
    expect(html).toContain('nds-banner')
    expect(html).toContain('Include in rate-shop')
    expect(html).toContain('Auto-pick service by destination tier')
  })

  it('saves only the keys the tab edits, even when old prefer keys are stored', () => {
    const prefs = initialPreferences({ preferCheapest: false, preferFastest: true, autoTierEnabled: false } as never)
    expect(prefs).toEqual({ includeInRateShop: true, requireSignature: false, autoTierEnabled: false })
  })
})
