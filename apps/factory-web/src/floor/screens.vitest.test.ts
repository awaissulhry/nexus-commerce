import { KIOSK_STEPS } from '@nexus/factory-domain/auth/floor/kiosk'
import { DEVICE_MODES } from '@nexus/factory-domain/auth/floor/modes'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../lib/design/design-screen'
import { LOCALES } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { designScreen as enrolScreen } from './enrol/fixtures'
import { designScreen as homeScreen } from './home/fixtures'
import { FLOOR_MODES, TILE_KEYS } from './model'
import { designScreen as noticeScreen } from './notice/fixtures'
import { WHAT_KEYS } from './queue/actions'
import { designScreen as syncScreen } from './queue/fixtures'
import { REFUSAL_WORDS } from './queue/view/SyncView'
import { SCAN_ID_KINDS } from '@nexus/factory-domain/numbering/kinds'
import { LABEL_TYPES } from './scan/scan-model'
import { designScreen as scanScreen } from './scan/fixtures'
import { designScreen as signInScreen } from './sign-in/fixtures'

/**
 * The floor screens' strings (PLAN §4.6, PLT-127): every key the floor code names literally, or builds from a list,
 * exists in it and en; every design case of SCR-020, 021, 022, 024 and 025 draws in both languages with no key left on
 * screen and no secret (a PIN, a badge code) anywhere in its markup.
 */

const DIR = fileURLToPath(new URL('.', import.meta.url))
const APP = fileURLToPath(new URL('../app/(floor)', import.meta.url))

// The floor tasks (floor/tasks/**) speak their own catalogues (floor-tasks, floor-scans …): tasks/tasks.vitest.test.ts holds them.
const TASKS = join(DIR, 'tasks')

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return path === TASKS ? [] : sources(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') && !entry.name.endsWith('fixtures.ts') ? [path] : []
  })
}

const PREFIXES = ['brand', 'frame', 'mode', /* B-W2b-67 */ 'deviceMode', 'crew', 'start', 'enrol', 'signIn', 'notice', 'home', 'tile', 'scan', 'label', 'labelPlural', 'status', 'sync', /* owb-fl-lm1: the phone's bar */ 'nav']
// owb-fl-f1c: a floor file that speaks only its own catalogues (`useT('floor-help2')`, never `useT('floor')`) names keys of THOSE
// catalogues, as the tasks do: its literal keys are held there, in it and en. A file that names `floor`, or no catalogue (its `t`
// comes from its parent), is held in the floor catalogue as before.
// Pin moved (owr-s5-40 step 2): a floor word drawn on two lines in Urdu goes through `useFloorWords('<catalogue>')` → `fw('<key>')`
// (lib/floor-words); its catalogue and its keys are read as `useT` / `t` are, so the basket tiles stay held (never silently skipped).
const catalogueOf = (source: string): string[] => {
  const named = [...new Set([...source.matchAll(/\b(?:useT|useFloorWords)\(\s*'([a-z0-9-]+)'\s*\)/g)].map((match) => match[1]!))]
  return named.length === 0 || named.includes('floor') ? ['floor'] : named
}
const literalKeys = (): { readonly key: string; readonly catalogues: readonly string[] }[] => {
  const pattern = new RegExp(`\\b(?:t|fw)\\(\\s*'((?:${PREFIXES.join('|')})(?:\\.[A-Za-z0-9_]+)*)'`, 'g')
  const keys = new Map<string, { readonly key: string; readonly catalogues: readonly string[] }>()
  const add = (key: string, catalogues: readonly string[]) => keys.set(`${catalogues.join(',')}|${key}`, { key, catalogues })
  for (const file of [...sources(DIR), ...sources(APP)]) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(pattern)) add(match[1]!, catalogueOf(source))
  }
  for (const file of sources(DIR)) for (const match of readFileSync(file, 'utf8').matchAll(/(?:store\.)?frame\('([a-zA-Z.]+)'/g)) add(match[1]!, ['floor'])
  return [...keys.values()].sort((a, b) => a.key.localeCompare(b.key))
}

const built = [
  ...[...FLOOR_MODES, 'none'].map((mode) => `mode.${mode}`),
  ...[...FLOOR_MODES, 'none'].map((mode) => `home.scan.hint.${mode}`),
  ...TILE_KEYS.map((key) => `tile.${key}`),
  ...['notice', 'coming'].map((held) => `tile.held.${held}`),
  ...LABEL_TYPES.flatMap((type) => [`label.${type}`, `labelPlural.${type}`]),
  ...['otherFactory', 'typo', 'notFound', 'badge'].flatMap((reason) => [`scan.unknown.${reason}.title`, `scan.unknown.${reason}.body`]),
  ...['codeInvalid', 'offline', 'unavailable', 'rateLimited'].flatMap((problem) => [`enrol.problem.${problem}.title`, `enrol.problem.${problem}.body`]),
  ...['ok', 'missing', 'waiting', 'untested'].map((status) => `enrol.checks.status.${status}`),
  ...['available', 'installed', 'manual'].map((app) => `enrol.install.app.${app}`),
  ...['kept', 'notKept', 'unknown'].map((storage) => `enrol.install.storage.${storage}`),
  ...KIOSK_STEPS.map((step) => `enrol.kiosk.step.${step.id}`),
  ...DEVICE_MODES.map((mode) => `deviceMode.${mode}`),
  ...['fullScreen', 'installed', 'pinned'].map((row) => `enrol.kiosk.row.${row}`),
  ...['ok', 'no', 'unknown'].flatMap((state) => [`enrol.kiosk.state.${state}`, `enrol.kiosk.state.pinned.${state}`]),
  ...['TABLET', 'PERSON', 'NOBODY'].map((source) => `enrol.kiosk.source.${source}`),
  ...['wrong', 'rateLimited', 'unavailable', 'operatorActive', 'pinNeeded', 'crew'].map((problem) => `signIn.problem.${problem}`),
  ...['idle', 'self', 'ended'].map((why) => `signIn.signedOut.${why}`),
  ...['current', 'new', 'repeat'].map((stage) => `signIn.change.${stage}`),
  ...['mismatch', 'refused', 'wrong', 'repeat', 'run'].map((problem) => `signIn.change.problem.${problem}`),
  'frame.pending',
  'frame.idle.seconds',
  // B-W0-30: the queue's words built from lists.
  ...[...WHAT_KEYS, 'other'].map((key) => `sync.what.${key}`),
  ...REFUSAL_WORDS.flatMap((code) => [`sync.refusal.${code}.message`, `sync.refusal.${code}.fix`]),
  ...SCAN_ID_KINDS.map((kind) => `sync.numbers.kind.${kind}`),
  ...['receive', 'inspect', 'pack'].map((held) => `home.offline.held.${held}`),
  ...['signedOut', 'unavailable'].map((problem) => `sync.problem.${problem}`),
  ...['kept', 'low', 'mayClear'].map((storage) => `sync.storage.${storage}`),
  ...['ahead', 'behind'].map((way) => `sync.clock.${way}`),
  ...['left', 'lowOnline', 'lowOffline'].map((words) => `sync.numbers.${words}`),
]

const has = (key: string, catalogues: readonly string[] = ['floor']) =>
  LOCALES.every((locale) =>
    catalogues.some((catalogue) => {
      const dictionary = CATALOGUE[locale][catalogue] ?? {}
      return key in dictionary || (`${key}_one` in dictionary && `${key}_other` in dictionary)
    }),
  )

describe('every floor string exists in it and en', () => {
  it('names only keys of the floor catalogue (or of the catalogue its file speaks)', () => {
    const literal = literalKeys()
    expect(literal.length + built.length).toBeGreaterThan(200)
    expect([...literal.filter(({ key, catalogues }) => !has(key, catalogues)).map(({ key, catalogues }) => `${catalogues.join(',')}:${key}`), ...built.filter((key) => !has(key))]).toEqual([])
    // The basket tiles speak floor-help2 (owb-fl8): held there, never silently skipped.
    expect(literal.filter(({ catalogues }) => catalogues.includes('floor-help2')).map(({ key }) => key)).toEqual(expect.arrayContaining(['tile.notes', 'tile.photo']))
  })
})

const SCREENS = [enrolScreen, signInScreen, homeScreen, syncScreen, scanScreen, noticeScreen] as DesignScreen<unknown>[]
const LEFT_KEY = new RegExp(`(?:^|[\\s>"])(?:${PREFIXES.filter((prefix) => prefix !== 'brand').join('|')})\\.[a-zA-Z]+(?:\\.[a-zA-Z_]+)*`)

function render(screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = screen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', /* the boxes that wait, on the first page */ 'floor-box', /* B-W2b-387: the carton card */ 'floor-pack', 'floor-pack-depth', /* owr-s5-25: the no-network foot line */ 'floor-offline']) }, createElement(View, { model })))
}

describe('every floor design case draws in both languages', () => {
  it('has the floor screens of B-W0-29 and B-W0-30', () => {
    expect(SCREENS.map((screen) => screen.screen)).toEqual(['SCR-020', 'SCR-021', 'SCR-022', 'SCR-023', 'SCR-024', 'SCR-025'])
  })

  for (const screen of SCREENS) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases, no key left, no secret`, () => {
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale)
          expect(html.length, item.id).toBeGreaterThan(300)
          expect(html.match(LEFT_KEY)?.[0] ?? null, `${screen.screen}/${item.id} (${locale})`).toBeNull()
          // No six-digit run (a PIN) and no badge-shaped code in any screen's markup.
          // (A label code's reference, `HD-7K-000009-M`, sits between hyphens; 123456 is the rules' example of a PIN refused.)
          const text = html.replace(/<[^>]+>/g, ' ').replaceAll('123456', '')
          expect(text.match(/(?<![-\w])\d{6}(?![-\w])|\b[0-9A-HJKMNP-TV-Z]{26}\b/)?.[0] ?? null, `${screen.screen}/${item.id}`).toBeNull()
        }
      })
    }
  }

  it('the badge step takes scans only, the PIN pad shows dots only', () => {
    const badge = render(signInScreen as DesignScreen<unknown>, signInScreen.cases.find((item) => item.id === 'badge')!.model, 'en')
    expect(badge).toContain('Scan your badge')
    expect(badge).toContain('inputMode="none"')
    const pin = render(signInScreen as DesignScreen<unknown>, signInScreen.cases.find((item) => item.id === 'pin-badge')!.model, 'it')
    expect(pin).toContain('0 di 6')
    expect(pin).not.toContain('<input')
  })

  it('a company without a notice for its workers: the grey scan field says who must do something, not "read it"', () => {
    const cutting = homeScreen.cases.find((item) => item.id === 'cutting')!.model
    const said = (notice: { due: boolean; blocksScans: boolean }) => render(homeScreen as DesignScreen<unknown>, { ...cutting, notice } as typeof cutting, 'en')
    expect(said({ due: true, blocksScans: true })).toContain('Read the notice first')
    expect(said({ due: false, blocksScans: true })).toContain('The office has not published the notice for the workers yet. Tell your team leader.')
    expect(said({ due: false, blocksScans: true })).not.toContain('Read the notice first')
  })

  it('held tiles say why on the tile; the floor tasks and Scan anything open', () => {
    const cutting = render(homeScreen as DesignScreen<unknown>, homeScreen.cases.find((item) => item.id === 'cutting')!.model, 'en')
    expect(cutting).not.toContain('Coming soon')
    expect(cutting).toContain('Scan anything')
    // Garment labels (SCR-096) and Pack (SCR-098) are built: the packing bench holds no tile as "Coming soon".
    const html = render(homeScreen as DesignScreen<unknown>, homeScreen.cases.find((item) => item.id === 'packing')!.model, 'en')
    expect(html).toContain('Garment labels')
    expect(html).not.toContain('Coming soon')
    // B-W2b-F50: page one at the packing bench holds Pack, Operation is on page two (Owner answer 2026-11-15).
    const packing = homeScreen.cases.find((item) => item.id === 'packing')!.model as { tiles: readonly { key: string }[] }
    expect(packing.tiles.map((tile) => tile.key)).toEqual(['mywork', 'labels', 'pack', 'incident', 'scan'])
    const held = render(homeScreen as DesignScreen<unknown>, homeScreen.cases.find((item) => item.id === 'notice-blocks')!.model, 'en')
    expect(held).toContain('Read the notice first')
    expect(held).not.toContain('Coming soon')
  })

  it('the queue shows refused actions in the person\'s words with one fix, and others\' counted, never shown', () => {
    const refused = render(syncScreen as DesignScreen<unknown>, syncScreen.cases.find((item) => item.id === 'refused')!.model, 'it')
    expect(refused).toContain('Rifiutate, con la soluzione')
    expect(refused).toContain('Scartala e scansiona il cartellino nuovo.')
    expect(refused).toContain('la vede il capo squadra')
    const detail = render(syncScreen as DesignScreen<unknown>, syncScreen.cases.find((item) => item.id === 'discard-offline')!.model, 'en')
    expect(detail).toContain('Needs the network')
    const offline = render(homeScreen as DesignScreen<unknown>, homeScreen.cases.find((item) => item.id === 'held-network')!.model, 'en')
    expect(offline).toContain('inspections and releases wait for the network')
    // Pin moved (owr-s5-25 step 7, to the new truth — the design's fNet): offline, the ONE foot line with the count in its chip; no card
    // at the top, so no "Open queue" (the card stays only for refused actions: the refused case below).
    const waiting = render(homeScreen as DesignScreen<unknown>, homeScreen.cases.find((item) => item.id === 'queue-offline-pending')!.model, 'en')
    // pin moved (fix round 21 Dec, FR-4 R3 #11): a station's tablet says "this tablet"
    expect(waiting).toContain('No network. Your work is saved on this tablet.')
    expect(waiting).toMatch(/<b>4<\/b>[\s\S]*?wait/)
    expect(waiting).not.toContain('Open queue')
    expect(waiting).not.toContain('nds-floor-offline')
    const refusedHome = render(homeScreen as DesignScreen<unknown>, homeScreen.cases.find((item) => item.id === 'queue-refused')!.model, 'en')
    expect(refusedHome).toContain('Open queue')
    expect(refusedHome).not.toContain('fw-fnet')
  })
})
