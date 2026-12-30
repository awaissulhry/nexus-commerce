import { readFileSync } from 'node:fs'
import { NO_DEPTH } from './depth/model'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { renderLabel } from '@nexus/factory-domain/compliance/labels/render'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { LOCALES } from '../../../lib/i18n/locales'
import { I18nProvider } from '../../../lib/i18n/provider'
import { recordAddress } from '../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { CAN, GLOVES_R1, JACKET_R1, JACKET_R2, job, MANY, previewOf, ROWS, SHARED_R1, TSHIRT_R1, valuesFor, VEST_R1, detailOf } from './demo'
import { retryPrintJob } from './api'
import { designScreen as listScreen } from './fixtures'
import {
  activateHeld,
  checkRows,
  contentOf,
  draftOf,
  factsOf,
  familyOf,
  isDirty,
  jobSettled,
  labelsCsvRows,
  languagesTyped,
  LABEL_BAR,
  LABEL_TILES,
  labelChoices,
  labelFiltersOf,
  labelsQuery,
  type LabelFilters,
  localActivation,
  localRender,
  mmWords,
  moveField,
  newLabelHeld,
  NEW_LABEL,
  optionalFields,
  partSum,
  patchOf,
  printedOrder,
  printStateOf,
  retireHeld,
  reviseHeld,
  saveHeld,
  sectionOf,
  setCare,
  testPrintHeld,
  tileCounts,
  toggleField,
  valuesOf,
  viewOf,
  viewRows,
  afterRead,
  shortForLanguages,
} from './model'
import { paperOf, paperScale } from './paper'
import { designScreen as recordScreen } from './record/fixtures'


describe('who may do what (the role templates)', () => {
  it('the owner and quality write and print; the product developer reads; sales has no access', () => {
    expect(CAN.owner).toMatchObject({ view: true, manage: true, printLabels: true, printView: true, styles: true })
    expect(CAN.quality).toMatchObject({ view: true, manage: true, printLabels: true })
    expect(CAN.developer).toMatchObject({ view: true, manage: false })
    expect(CAN.sales.view).toBe(false)
  })
})

const show = (filters: Partial<LabelFilters> = {}): LabelFilters => ({ view: 'all', f: '', q: '', ...filters })

describe('the list: views, search, tiles, CSV', () => {
  it('reads ?view= (else every label) and searches code, name, style and maker', () => {
    expect([viewOf('drafts'), viewOf('nonsense'), viewOf(null)]).toEqual(['drafts', 'all', 'all'])
    expect(viewRows(ROWS, show({ view: 'drafts' })).map((row) => row.code)).toEqual(['LBL-DEMO-GLV-01', 'LBL-DEMO-JKT-01', 'LBL-DEMO-TSH-01', 'LBL-DEMO-VST-01'])
    expect(viewRows(ROWS, show({ q: 'jkt' })).map((row) => `${row.code} r${row.revision}`)).toEqual(['LBL-DEMO-JKT-01 r1', 'LBL-DEMO-JKT-01 r2'])
    expect(viewRows(ROWS, show({ view: 'active', q: 'officina' })).length).toBe(2)
  })

  it('a tile counts its view; unknown is null (drawn "—"), being read undefined', () => {
    // B-W2b-270: the W2b tiles are being read until their own reads land.
    expect(tileCounts(ROWS, false)).toEqual({ active: 2, drafts: 4, artwork: undefined, translations: undefined, retired: 1 })
    expect(tileCounts(null, true).active).toBeNull()
    expect(tileCounts(null, false).active).toBeUndefined()
    expect(MANY.length).toBeGreaterThan(30)
  })

  it('N33: the bar beside the view and the search, in the address; a tile counts what it shows when it is pressed', () => {
    expect(labelFiltersOf(new URLSearchParams(labelsQuery(show({ view: 'artwork', f: 'language:de', q: 'jkt' }))))).toEqual(show({ view: 'artwork', f: 'language:de', q: 'jkt' }))
    expect(labelsQuery(show())).toBe('')
    const german = ROWS.filter((row) => row.languages.includes('de'))
    expect(german.length).toBeGreaterThan(0)
    expect(viewRows(ROWS, show({ f: 'language:de' }))).toEqual(german)
    expect(viewRows(ROWS, show({ f: `product:${JACKET_R1.style!.id};status:ACTIVE,DRAFT` })).map((row) => row.revision)).toEqual([1, 2])
    expect(viewRows(ROWS, show({ f: 'kind:GLOVE_MARKING' })).every((row) => row.kind === 'GLOVE_MARKING')).toBe(true)
    // One status is its own tile; a status a view never shows opens every label.
    expect(LABEL_BAR.change(show(), 'status:DRAFT')).toEqual({ view: 'drafts', f: '' })
    expect(LABEL_BAR.change(show({ view: 'artwork' }), 'status:RETIRED,ACTIVE')).toEqual({ view: 'all', f: 'status:RETIRED,ACTIVE' })
    const depth = { ...NO_DEPTH, waiting: new Set([JACKET_R2.id]), gaps: new Map() }
    for (const filters of [show(), show({ f: 'language:de;status:DRAFT' }), show({ view: 'drafts', q: 'demo' })]) {
      for (const tile of LABEL_TILES) expect(tileCounts(ROWS, false, depth, filters)[tile], `${filters.f} ${tile}`).toBe(viewRows(ROWS, { ...filters, ...LABEL_BAR.view(filters, tile) }, depth).length)
    }
    const choices = labelChoices(ROWS)
    expect(choices.language!.find((choice) => choice.value === 'de')!.names).toEqual({ en: 'German', it: 'Tedesco' })
    expect(choices.product!.some((choice) => choice.value === JACKET_R1.style!.id && choice.label.startsWith('DEMO-JKT-01'))).toBe(true)
  })

  it('a CSV row per label, the API’s codes and sizes as written by a person', () => {
    const rows = labelsCsvRows([SHARED_R1], ['Code'], { status: () => 'Active', shared: 'Shared' })
    expect(rows[1]).toEqual(['LBL-DEMO-STD', 1, 'Etichetta aziendale standard', 'Shared', 'it en de fr', 'Officina Demo S.r.l.', 'Active', '50', '80', 0, SHARED_R1.updatedAt.slice(0, 10)])
    expect([mmWords('50.00'), mmWords('40.50'), mmWords('62.25')]).toEqual(['50', '40.5', '62.25'])
  })
})

describe('the builder: what Save sends', () => {
  it('nothing changed: no patch; a size written "50" is the same as "50.00"; only the changed fields go', () => {
    const draft = draftOf(JACKET_R2)
    expect(patchOf(JACKET_R2, draft)).toEqual({})
    expect(isDirty(JACKET_R2, { ...draft, widthMm: '50' })).toBe(false)
    expect(patchOf(JACKET_R2, { ...draft, name: ' Nuovo nome ', heightMm: '90,5' })).toEqual({ name: 'Nuovo nome', heightMm: '90.5' })
  })

  it('the content as the API reads it: empty optional texts are none, typed phrases trimmed, a decimal comma a point', () => {
    const content = contentOf({ ...draftOf(JACKET_R2), importerName: ' ', animalOriginTexts: { nl: ' Bevat … ', it: '' }, composition: [{ part: ' Esterno ', fibres: [{ fibre: 'lana', percent: '99,5' }] }] })
    expect(content.importerName).toBeNull()
    expect(content.layout.texts.animalOrigin).toEqual({ nl: 'Bevat …' })
    expect(content.composition).toEqual([{ part: 'Esterno', fibres: [{ fibre: 'lana', percent: '99.5' }] }])
  })

  it('fields move one place at a time; the optional ones are switched on and off; one care symbol per kind', () => {
    const draft = draftOf(JACKET_R1)
    const order = printedOrder(draft, true)
    expect(order.slice(0, 3)).toEqual(['ceMark', 'pictogram', 'standard'])
    const moved = moveField(draft, true, 'standard', -1)
    expect(moved.slice(0, 3)).toEqual(['ceMark', 'standard', 'pictogram'])
    expect(moveField(draft, true, 'ceMark', -1)).toEqual(draft.fields)
    expect(optionalFields(true)).toEqual(['class', 'colourway'])
    expect(optionalFields(false)).toEqual(['colourway', 'bodyMeasures'])
    expect(toggleField(draft, 'colourway', true)).toContain('colourway')
    const care = setCare(draft, 'WASH', 'wash-40')
    expect(care.filter((entry) => entry.symbol.startsWith('wash-'))).toEqual([{ symbol: 'wash-40', text: {} }])
    expect(care[0]!.symbol).toBe('wash-40')
    expect(setCare(draft, 'IRON', null).some((entry) => entry.symbol.startsWith('iron'))).toBe(false)
    expect(partSum({ part: 'x', fibres: [{ fibre: 'a', percent: '80' }, { fibre: 'b', percent: '19,5' }] })).toBe(99.5)
    expect(partSum({ part: 'x', fibres: [{ fibre: 'a', percent: '' }] })).toBeNull()
    expect(languagesTyped('de, FR it;de  es')).toEqual(['de', 'fr', 'it', 'es'])
  })
})

describe('the browser renders the draft as typed, with the rules the server uses', () => {
  it('saved content: the same label the server answered; typed content: the problems follow the typing', () => {
    const values = valuesFor('jacket')
    const server = previewOf(JACKET_R2, values).label
    expect(localRender(JACKET_R2, draftOf(JACKET_R2), values)).toEqual(server)
    expect(JSON.parse(JSON.stringify(renderLabel(factsOf(JACKET_R2, draftOf(JACKET_R2)), valuesOf(values))))).toEqual(server)
    const saved = localActivation(JACKET_R2, draftOf(JACKET_R2), values, '2026-10-29').map((issue) => familyOf(issue.path))
    expect(saved).toEqual(expect.arrayContaining(['composition', 'animalOrigin']))
    const fixed = { ...draftOf(JACKET_R2), composition: JACKET_R1.composition.map((part) => ({ part: part.part, fibres: part.fibres.map((fibre) => ({ ...fibre })) })), animalOriginTexts: { nl: 'Bevat niet-textieldelen van dierlijke oorsprong' } }
    expect(localActivation(JACKET_R2, fixed, values, '2026-10-29')).toEqual([])
    expect(localRender(JACKET_R2, fixed, null)).toBeNull()
  })

  it('the list marks a label in use that has no room for its languages; a taller one, a draft and a retired one not', () => {
    const short = { path: 'heightMm', message: 'Too short.' }
    expect(shortForLanguages({ status: 'ACTIVE', warnings: [short], problems: [] })).toBe(true)
    expect(shortForLanguages({ status: 'ACTIVE', warnings: [{ path: 'composition', message: 'Typed by hand.' }], problems: [] })).toBe(false)
    // No room for its old words either: it prints nothing, so it is never only "frozen".
    expect(shortForLanguages({ status: 'ACTIVE', warnings: [], problems: [short] })).toBe(true)
    expect(shortForLanguages({ status: 'DRAFT', warnings: [short], problems: [] })).toBe(false)
    expect(shortForLanguages({ status: 'RETIRED', warnings: [short], problems: [] })).toBe(false)
  })

  it('the fixtures’ checks are the domain’s: the gloves ready, the vest needs its notified body, the t-shirt is not PPE', () => {
    expect(GLOVES_R1.problems).toEqual([])
    expect(GLOVES_R1.activatable).toBe(true)
    expect(VEST_R1.problems.map((issue) => issue.path)).toContain('layout/notifiedBodyNumber')
    const tshirt = previewOf(TSHIRT_R1, valuesFor('tshirt')).label
    expect(tshirt.blocks.map((block) => block.field)).not.toContain('ceMark')
  })
})

describe('the label on its paper: what the print has, whole', () => {
  const words = { ce: 'CE (stand-in)', pictogram: () => 'P (stand-in)', care: (text: string) => `${text} (stand-in)`, qr: () => 'QR (stand-in)' }
  const paper = (row: Parameters<typeof previewOf>[0], key: Parameters<typeof valuesFor>[0]) => {
    const { label } = previewOf(row, valuesFor(key))
    return { label, drawn: paperOf(label, Number(row.widthMm), Number(row.heightMm), words) }
  }

  it('the CE mark, the pictogram and each care symbol are stand-in marks, never artwork; no made-up bars', () => {
    const { drawn } = paper(JACKET_R1, 'jacket')
    expect(drawn.marks.map((mark) => mark.kind).sort()).toEqual([...JACKET_R1.care.map(() => 'care'), 'ce', 'pictogram', 'qr'].sort())
    expect(drawn.marks.every((mark) => mark.words.endsWith('(stand-in)'))).toBe(true)
    expect(drawn.codes).toEqual([])
  })

  it('every line of the label stands on the drawing, at the height of the print; the page and the fit of the print say the same', () => {
    for (const [row, key] of [[JACKET_R1, 'jacket'], [JACKET_R2, 'jacket'], [GLOVES_R1, 'gloves'], [VEST_R1, 'vest'], [TSHIRT_R1, 'tshirt']] as const) {
      const { label, drawn } = paper(row, key)
      const texts = label.blocks.flatMap((block) => block.lines.map((line) => line.text))
      expect(drawn.lines.map((line) => line.text), row.code).toEqual(expect.arrayContaining(texts))
      for (const line of drawn.lines) expect(line.y + line.size * 1.25, `${row.code} ${line.text}`).toBeLessThanOrEqual(drawn.drawn)
      for (const mark of drawn.marks) expect(mark.y + mark.side, row.code).toBeLessThanOrEqual(drawn.drawn)
      expect(drawn.end === null, row.code).toBe(label.fit!.fits)
      // The line goes through no word, and all that is above it has room.
      for (const line of drawn.lines) if (drawn.end !== null) expect(line.y + line.size * 0.2 > drawn.end || line.y + line.size * 1.2 <= drawn.end, `${row.code} ${line.text}`).toBe(true)
      expect(drawn.drawn === drawn.height, row.code).toBe(Number(label.fit!.neededMm) <= Number(label.fit!.availableMm))
    }
  })

  it('care symbols that have no room in one row stand in two; what is too wide is seen beside a line, never cut', () => {
    const { label } = previewOf(JACKET_R1, valuesFor('jacket'))
    expect(JACKET_R1.care).toHaveLength(5)
    for (const [widthMm, rows] of [[50, 1], [28, 2]] as const) {
      const drawn = paperOf({ ...label }, widthMm, 200, words)
      expect(new Set(drawn.marks.filter((mark) => mark.kind === 'care').map((mark) => mark.y)).size, String(widthMm)).toBe(rows)
      expect([drawn.side, drawn.wide], String(widthMm)).toEqual([null, widthMm * 100])
    }
    const narrow = paperOf(label, 17, 200, words)
    expect(narrow.side).toBe(1450)
    for (const mark of narrow.marks) expect(mark.x + mark.side).toBeLessThanOrEqual(narrow.wide)
  })

  it('the small print can be read: 11 px and more, where there is room', () => {
    for (const [row, key] of [[JACKET_R1, 'jacket'], [GLOVES_R1, 'gloves']] as const) {
      const { drawn } = paper(row, key)
      expect((drawn.textSize / 100) * paperScale(drawn)).toBeGreaterThanOrEqual(11)
    }
  })
})

describe('rule checks in our words, pointing to the field', () => {
  it('a path names its family and the builder section to fix it in', () => {
    expect(['makerAddress', 'importerName', 'composition/0/fibres', 'layout/texts/animalOrigin/nl', 'care/1/symbol', 'layout/notifiedBodyNumber', 'heightMm', 'style/ppeClass', 'certificate', 'pictogram', 'body/name', 'mystery'].map(familyOf)).toEqual([
      'maker',
      'importer',
      'composition',
      'animalOrigin',
      'care',
      'notifiedBody',
      'size',
      'style',
      'certificate',
      'class',
      'name',
      'other',
    ])
    expect([sectionOf('maker'), sectionOf('size'), sectionOf('style')]).toEqual(['lb-sec-maker', 'lb-sec-layout', null])
    const rows = checkRows([{ path: 'makerAddress', message: 'a' }], [{ path: 'makerPartyId', message: 'b' }])
    expect(rows.map((row) => [row.family, row.blocking])).toEqual([
      ['maker', true],
      ['maker', false],
    ])
  })
})

describe('held reasons, said before the click', () => {
  const draft = detailOf(JACKET_R2)
  const active = detailOf(JACKET_R1)
  it('Activate: the right, a draft, saved, no problem', () => {
    expect(activateHeld(draft, CAN.developer, 0, false)).toEqual({ key: 'held.noManage' })
    expect(activateHeld(active, CAN.owner, 0, false)).toEqual({ key: 'held.notDraft' })
    expect(activateHeld(draft, CAN.owner, 0, true)).toEqual({ key: 'held.unsaved' })
    expect(activateHeld(draft, CAN.owner, 2, false)).toEqual({ key: 'held.problems', params: { count: 2 } })
    expect(activateHeld(draft, CAN.owner, 0, false)).toBeNull()
  })
  it('New revision: one draft per code; Retire; a test print needs the right, print.labels and a printer; Save needs a change', () => {
    expect(reviseHeld(active, CAN.owner)).toEqual({ key: 'held.draftExists', params: { revision: 2 } })
    expect(reviseHeld(detailOf(SHARED_R1), CAN.owner)).toBeNull()
    expect(reviseHeld(draft, CAN.owner)).toEqual({ key: 'held.isDraft' })
    expect(retireHeld({ ...active, status: 'RETIRED' }, CAN.owner)).toEqual({ key: 'held.retired' })
    expect(testPrintHeld(CAN.developer, [])).toEqual({ key: 'held.noManage' })
    expect(testPrintHeld({ ...CAN.owner, printLabels: false }, [])).toEqual({ key: 'held.noPrint' })
    expect(testPrintHeld(CAN.owner, [])).toEqual({ key: 'held.noPrinter' })
    expect(testPrintHeld(CAN.owner, null)).toBeNull()
    expect(saveHeld(CAN.owner, false, false)).toEqual({ key: 'held.nothing' })
    expect(saveHeld(CAN.owner, true, true)).toEqual({ key: 'held.busy' })
  })
  it('New label: a style or a shared code, languages, a size within the builder’s range', () => {
    expect(newLabelHeld(NEW_LABEL, CAN.owner, false)).toEqual({ key: 'held.pickStyle' })
    expect(newLabelHeld({ ...NEW_LABEL, kind: 'shared', code: 'bad code' }, CAN.owner, false)).toEqual({ key: 'held.code' })
    expect(newLabelHeld({ ...NEW_LABEL, kind: 'shared', code: 'LBL-DEMO-NEW', languages: [] }, CAN.owner, false)).toEqual({ key: 'held.languages' })
    expect(newLabelHeld({ ...NEW_LABEL, kind: 'shared', code: 'LBL-DEMO-NEW', widthMm: '10' }, CAN.owner, false)).toEqual({ key: 'held.size' })
    expect(newLabelHeld({ ...NEW_LABEL, kind: 'shared', code: 'lbl-demo-new' }, CAN.owner, false)).toBeNull()
  })
})

describe('print jobs', () => {
  it('"again" names the version of the job that failed', async () => {
    const failed = job('FAILED')
    const post = vi.fn(() => Promise.resolve({ job: failed }))
    await retryPrintJob({ post } as never, failed)
    expect(post).toHaveBeenCalledWith(`/print/jobs/${failed.id}/retry`, expect.objectContaining({ body: { version: failed.version } }))
  })
  it('a job as the DS print state; asked about until printed or failed', () => {
    expect(printStateOf(job('FAILED'), (status) => status.toLowerCase(), 'jam')).toEqual({ status: 'failed', label: 'failed', detail: 'jam' })
    expect([jobSettled(job('QUEUED')), jobSettled(job('SENT')), jobSettled(job('PRINTED')), jobSettled(null)]).toEqual([false, false, true, false])
  })
  it('a label opens its own page once built', () => {
    expect(recordAddress({ type: 'LabelTemplate', id: JACKET_R1.id }, OFFICE_PAGES)).toBe(`/compliance/labels/${JACKET_R1.id}`)
  })
})

describe('every design case draws in both languages with no key left on screen', () => {
  const keys = new Set<string>()
  for (const namespace of ['labels', 'quality']) for (const key of Object.keys(CATALOGUE.en[namespace] ?? {})) keys.add(key.replace(/_(one|other)$/, ''))
  const render = (screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]) => {
    const View = screen.view as ComponentType<{ model: unknown }>
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
  }
  // A key of the catalogue, or a key the code names that the catalogue lacks (a dotted word of ours left as is).
  const LEFT = /\b(?:list|row|tile|view|status|new|held|record|tab|action|save|notice|problem|field|section|optional|preset|presetHint|dateFormat|careKind|care|preview|source|sheet|checks|family|passed|fixElsewhere|activate|retire|revise|discard|test|print|prints|versions|keys|done|csv|noAccess|revisionStatus)\.[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)*/
  const leftKey = (html: string): string | null => {
    for (const key of keys) {
      const at = html.indexOf(key)
      if (at < 0) continue
      const before = html[at - 1] ?? ' '
      const after = html[at + key.length] ?? ' '
      if (!/[\w.-]/.test(before) && !/[\w.]/.test(after)) return key
    }
    const text = html.replace(/<[^>]+>/g, ' ').replace(/compliance\.[a-z.]+|product\.[a-z.]+|print\.labels/g, '')
    return LEFT.exec(text)?.[0] ?? null
  }
  for (const screen of [listScreen, recordScreen] as DesignScreen<unknown>[]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases`, () => {
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale)
          expect(html.length, item.id).toBeGreaterThan(200)
          expect(leftKey(html), `${screen.screen}/${item.id} (${locale})`).toBeNull()
        }
      })
    }
  }

  it('sales sees no label: the missing right is said in words, never its code; the builder never draws a CE mark, only its stand-in', () => {
    const html = render(listScreen as DesignScreen<unknown>, listScreen.cases.find((item) => item.id === 'no-permission')!.model, 'en')
    expect(html).toContain('the right to view certificates')
    expect(html).not.toContain('compliance.certificates.view')
    expect(html).not.toContain('LBL-DEMO-JKT-01')
    const builder = render(recordScreen as DesignScreen<unknown>, recordScreen.cases.find((item) => item.id === 'active')!.model, 'it')
    expect(builder).toContain('segnaposto')
    expect(builder).toContain('Il marchio CE, il pittogramma e i simboli di manutenzione sono segnaposto')
  })

  it('the product developer’s writes are held with their reason; no money anywhere', () => {
    const html = render(recordScreen as DesignScreen<unknown>, recordScreen.cases.find((item) => item.id === 'developer')!.model, 'en')
    expect(html).toContain('You can view this draft, not change it.')
    expect(html).not.toMatch(/<input[^>]*value="Giacca/)
    for (const screen of [listScreen, recordScreen] as DesignScreen<unknown>[]) for (const item of screen.cases) expect(render(screen, item.model, 'en'), item.id).not.toMatch(/€|EUR\b/)
  })
})

// owr-s4-31 (honest UI; the browser flow's stage 03 on GitHub, run 46767739608: a re-read of the label started 2 ms before "Add a part"
// answered after it, and the new part was wiped; the shell's fallback poll while the stream is down did the same on every tick): a read's
// answer never wipes an unsaved change; it says "changed" only when the label really changed; a reload the person asks for applies.
describe('owr-s4-31 — a read keeps what the person has not saved', () => {
  const base = JACKET_R1
  const clean = draftOf(base)
  const typed = { ...clean, composition: [...clean.composition, { part: 'shell', fibres: [{ fibre: '', percent: '' }] }] }

  it('nothing unsaved or nothing shown yet: the answer applies; unsaved: kept, "changed" only on another version', () => {
    expect(afterRead(null, null, false, base)).toBe('apply')
    expect(afterRead(base, clean, false, base)).toBe('apply')
    expect(afterRead(base, clean, false, { version: base.version + 1 })).toBe('apply')
    expect(afterRead(base, typed, false, base)).toBe('keep')
    expect(afterRead(base, typed, false, { version: base.version + 1 })).toBe('keepChanged')
    // the depth part's unsaved marking counts as unsaved too
    expect(afterRead(base, clean, true, base)).toBe('keep')
    expect(afterRead(base, null, true, { version: base.version + 2 })).toBe('keepChanged')
  })

  it('the page: every read goes through the rule (first read, live hint, reconnect and poll); Reload and a refused-as-moved save force it', () => {
    const page = readFileSync(new URL('./record/LabelRecord.tsx', import.meta.url), 'utf8')
    expect(page).toContain("const step = force ? 'apply' : afterRead(shown.current.detail, shown.current.draft, shown.current.depthDirty, value)")
    expect(page).toContain('shown.current = { detail: current ?? null, draft, depthDirty: depthPart.dirty }')
    // the read never sets the draft unconditionally any more
    expect(page.match(/setDraft\(value\.status === 'DRAFT' && can\.manage \? draftOf\(value\) : null\)/g)).toHaveLength(1)
    expect(page).toContain("if (step === 'apply') {")
    // the live hint and the reconnect / poll read through it; the person's own reloads force it
    expect(page).toContain('    () => void load(),\n  )')
    expect(page).not.toContain('setChanged({ at: new Date().toISOString() })\n      else void load()')
    expect(page).toContain("if (answer?.key === 'problem.moved') void load(true)")
    expect(page).toContain('onRetry: () => void load(true),')
    // a background read that fails leaves the label and the typed change on screen
    expect(page).toContain('if (force || shown.current.detail === null) setDetail(failedRead(problemKey(error)))')
    expect(page).toMatch(/onReload: \(\) => \{\n\s+depthPart\.resetMarking\(\)\n\s+void load\(true\)/)
  })
})
