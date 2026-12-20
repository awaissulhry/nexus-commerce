import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ColDef } from '@nexus/ui/grid'
import { CATALOGUE, createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { deviceColumns, printerColumns } from './devices/view/columns'
import { COMPANIES, DEVICES, NOW, PREFIX, PRINTERS, ROLES, SITES, STATIONS, USERS, WORKERS } from './shared/fixtures'
import { useRoleWords } from './shared/view/parts'
import { floorColumns, officeColumns } from './users/view/columns'

/**
 * vid-8 — Users › "Who": Office → Floor broke the page ("This page could not be shown"; TypeError reading 'startsWith' in
 * useRoleWords().name). The office and the floor list were ONE ListFrame in one place, so React kept one AG grid for both, and AG
 * takes new rows before new columns: the floor workers were drawn with the office columns. A headless Chromium run of the real
 * page (UsersView with its fixtures, AG Grid 36) showed it, and that a grid of its own per kind (ListFrame `gridKey`) ends it, the
 * focus staying on the switch. Devices ⇄ Printers kept one grid the same way: no crash, but each kind's Kind cell kept the other
 * kind's words (a raw key on screen). AG draws cells only in a browser, so here: (1) what one grid kept drew — each kind's rows
 * with the other kind's columns, cell by cell, as admin-lists.vitest.test.ts draws cells — and (2) every Admin view that draws
 * two lists in one place gives each its own grid.
 */

type Words = ReturnType<typeof useRoleWords>
const t = createTranslator('en', CATALOGUE.en.admin ?? {})
const companies = COMPANIES.map((company) => ({ id: company.id, name: company.legalName, sites: company.sites.map((site) => ({ id: site.id, name: site.name })) }))
const siteOptions = SITES.map((site) => ({ id: site.id, name: site.name, companyId: site.companyId }))
const siteChoices = SITES.map((site) => ({ id: site.id, name: site.name, companyId: site.companyId, stations: site.id === SITES[0]!.id ? STATIONS.map((station) => ({ id: station.id, code: station.code, name: station.name })) : [], lines: [] }))
const usersContext = (words: Words) => ({ t, locale: 'en' as const, prefix: PREFIX, roleName: words.name, roles: ROLES, companies, sites: siteOptions })

/** One column's cells for the rows, as AG draws them: the renderer with the row, else the value getter's text. */
function Cells<T>({ build, rows }: { build: (words: Words) => ColDef<T>[]; rows: readonly unknown[] }) {
  const columns = build(useRoleWords())
  return createElement(
    'table',
    null,
    ...rows.map((row, r) =>
      createElement(
        'tr',
        { key: r },
        ...columns.map((column, c) => {
          const renderer = column.cellRenderer
          if (renderer && typeof renderer !== 'string') return createElement('td', { key: c, 'data-col': column.colId }, createElement(renderer as ComponentType<Record<string, unknown>>, { data: row, value: undefined }))
          const value = typeof column.valueGetter === 'function' ? column.valueGetter({ data: row } as never) : undefined
          return createElement('td', { key: c, 'data-col': column.colId }, value === null || value === undefined ? '' : String(value))
        }),
      ),
    ),
  )
}
const draw = <T,>(build: (words: Words) => ColDef<T>[], rows: readonly unknown[]) =>
  renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['admin', 'records', 'lists', 'shell']) }, createElement(Cells<T>, { build, rows })))
const cell = (html: string, colId: string) => (new RegExp(`data-col="${colId}"[^>]*>(.*?)</td>`).exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '')

describe('vid-8 (1): what ONE grid kept for two kinds of rows drew', () => {
  it('the floor workers under the office columns: the TypeError that broke the page; the office people under the floor columns too', () => {
    expect(() => draw((words) => officeColumns(usersContext(words)), WORKERS)).toThrow(/reading 'startsWith'/)
    expect(() => draw((words) => floorColumns(usersContext(words)), USERS)).toThrow(/reading 'startsWith'/)
  })

  it("printers under the device columns say a raw key in Kind (and devices under the printer columns): each kind's own columns say its words", () => {
    const devicesBuild = () => deviceColumns({ t, locale: 'en', prefix: PREFIX, sites: siteChoices, now: new Date(NOW).getTime() })
    const printersBuild = () => printerColumns({ t, sites: siteChoices, onEdit: () => undefined })
    expect(cell(draw(devicesBuild, PRINTERS), 'kind')).toMatch(/^devices\.kind\./)
    expect(cell(draw(printersBuild, DEVICES), 'kind')).toMatch(/^printers\.kind\./)
    expect(cell(draw(printersBuild, PRINTERS), 'kind')).not.toMatch(/\bkind\./)
    expect(cell(draw(devicesBuild, DEVICES), 'kind')).not.toMatch(/\bkind\./)
  })

  it('each kind under its own columns draws every cell', () => {
    expect(() => draw((words) => officeColumns(usersContext(words)), USERS)).not.toThrow()
    expect(() => draw((words) => floorColumns(usersContext(words)), WORKERS)).not.toThrow()
  })
})

describe('vid-8 (2): two lists in one place, each its own grid', () => {
  const ADMIN = fileURLToPath(new URL('.', import.meta.url))
  const FRAME = fileURLToPath(new URL('../../list-frame/ListFrame.tsx', import.meta.url))
  const views = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? views(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : []))
  /** `{cond ? (<ListFrame<A> …/>) : (<ListFrame<B> …/>)}`: the two branches' gridKey. */
  const PAIR = /\?\s*\(\s*<ListFrame<(\w+)>((?:(?!<ListFrame)[\s\S])*?)\/>\s*\)\s*:\s*\(\s*<ListFrame<(\w+)>([\s\S]*?)\n\s*\)\}/g
  const pairs = views(ADMIN).flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(PAIR)].map((match) => ({
      where: `${path.slice(ADMIN.length)} ${match[1]} ⇄ ${match[3]}`,
      keys: [/\bgridKey="([^"]+)"/.exec(match[2]!)?.[1] ?? null, /\bgridKey="([^"]+)"/.exec(match[4]!)?.[1] ?? null],
    })),
  )

  it('Users (office ⇄ floor) and Devices (tablets ⇄ printers) are found, and every such pair names two different grids', () => {
    expect(pairs.map((pair) => pair.where)).toEqual(expect.arrayContaining([expect.stringContaining('users/view/UsersView.tsx User ⇄ Worker'), expect.stringContaining('devices/view/DevicesView.tsx Device ⇄ Printer')]))
    for (const pair of pairs) {
      expect(pair.keys[0], pair.where).toBeTruthy()
      expect(pair.keys[1], pair.where).toBeTruthy()
      expect(pair.keys[0], pair.where).not.toBe(pair.keys[1])
    }
  })

  it('the frame starts a new grid for a new gridKey (the toolbar, and the focus on its switch, stay)', () => {
    expect(readFileSync(FRAME, 'utf8')).toMatch(/<NexusGrid<T>\s+key=\{gridKey\b/)
  })
})
