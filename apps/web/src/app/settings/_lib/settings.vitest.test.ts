/** Settings: every line and every tab has its page on disk, the search finds single settings, and a person is led only where they may go. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { settingsNavPermission } from '@/lib/auth/nav-permissions'
import { findSettings, SETTINGS_INDEX } from './settingsIndex'
import { HOME, hrefFor, PERSONAL, SETTINGS_AREA, settingsAt, TABS, tabsFor } from './settingsRoutes'

const APP = join(__dirname, '..', '..')
const onDisk = (href: string) => existsSync(join(APP, ...href.split('?')[0].split('/').filter(Boolean), 'page.tsx'))
const only = (...rights: string[]) => (p: string) => rights.includes(p)

describe('the list', () => {
  it('leads only to pages that exist, and each setting of the search too', () => {
    for (const r of SETTINGS_AREA.routes) expect([r.id, onDisk(r.path)]).toEqual([r.id, true])
    for (const t of Object.values(TABS).flat()) expect([t!.href, onDisk(t!.href)]).toEqual([t!.href, true])
    for (const x of SETTINGS_INDEX) expect([x.id, onDisk(x.href), settingsAt(x.href).page]).toEqual([x.id, true, x.page])
  })
  it('says the same rights as the menu does', () => {
    for (const t of [...SETTINGS_AREA.routes.map((r) => ({ href: r.path, permission: r.permission })), ...Object.values(TABS).flat().map((x) => x!)]) {
      const menu = settingsNavPermission(t.href)
      if (menu) expect([t.href, t.permission]).toEqual([t.href, menu])
    }
  })
  it('My account is open to everybody; a page with tabs opens on the first tab that somebody may see', () => {
    expect([hrefFor('account', only('pages.settings')), hrefFor('account', only())]).toEqual([HOME, PERSONAL])
    expect([hrefFor('ai', only('ai.view')), hrefFor('ai', only())]).toEqual(['/settings/ai/claude', null])
    expect(tabsFor('catalog', only('settings.workspace.edit')).map((t) => t.label)).toEqual(['Word list'])
  })
  it('an address under a tab belongs to that tab', () => {
    expect(settingsAt('/settings/ai/claude')).toMatchObject({ page: 'ai', tab: { label: 'Claude' } })
    expect(settingsAt('/settings/pim/families/abc')).toMatchObject({ page: 'catalog', tab: { label: 'Families' } })
    expect(settingsAt('/settings/nothing')).toEqual({ page: null, tab: null })
  })
})
describe('Find a setting', () => {
  it('finds a field by the word a person uses', () => {
    expect(findSettings('p.iva')[0]).toMatchObject({ id: 'vat', page: 'company' })
    expect(findSettings('quiet')[0]).toMatchObject({ id: 'quiet', page: 'account' })
    expect(findSettings('recycle')[0]).toMatchObject({ id: 'deleted' })
    expect([findSettings('p'), findSettings('nothing like this')]).toEqual([[], []])
  })
})
