import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { PHOTO_CAPTURE_WORDS } from '@nexus/ui/components/PhotoCapture/index'
import { departmentOfAnswer } from '../lib/department/model'
import { resetDepartments, useDepartments, wantDepartments, type DepartmentsState } from '../lib/department/use-departments'
import { DeptChip } from '../lib/department/view/DeptChip'
import { PHOTO_KIT_NAMESPACE, PHOTO_WORD_KEYS, photoWordsOf } from '../lib/ds-words/photo-capture'
import { CATALOGUE, catalogueFor, createTranslator, messagesFor, placeholdersOf, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { dayOf } from '../lib/record-thread/parts/time'
import { render } from '../lib/record-thread/parts/testing'
import { CUTTING, STITCHING } from './basket/fixtures'
import { DepartmentTiles } from './basket/home/view/DepartmentPick'
import { deptOf } from './basket/model'
import { floorPhotoWordsOf } from './basket/photo/words'
import { chatRow, message, NOW } from './chat/fixtures'
import { feedItemsOf, floorDayOf, floorRowTimeOf, listRowOf, type ChatWords } from './chat/model'
import { deptNamedNow, keptDeptOf, myRecordOf, recordDeptOf, recordNamedNow } from './me/record'
import { sentEntryOf } from './me/sent-log'
import { CaptureStep } from './tasks/machine/view/MediaParts'

/**
 * owr-s5-39 — look14's Urdu rows (look/S5.md S5-6 / S5-8 / S5-9, "re-shot 12-02 on 3ebae410e9"; the prototype on :8765, chat.js, floor.js):
 * the floor chat's bubble words and its day pill, the departments named in the floor's language (the department window, the Problem / Ask
 * step, the chip's name a <bdi> — BASE's yes for lib/department), the department window's number and name, Report an incident's arrows,
 * the worker notice in Urdu, the Photo window's camera words, My record's from → to. CSS and sources read as text, as the other look pins.
 * Written, run at the end (Owner rule "checks only at the end").
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))
const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`): the FIRST rule of that selector. */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}
/** Urdu letters (the Arabic script block). */
const URDU_LETTERS = /[؀-ۿ]/

afterEach(() => resetDepartments())

describe('step 1 — the floor chat\'s bubble words take their own direction (S5-6 (1); P v2.css:655 `.wtx{unicode-bidi:plaintext}`)', () => {
  it('chat.css sets plaintext on the floor chat\'s bubble words: an English message in an Urdu chat keeps its full stop at its end', () => {
    expect(ruleOf(src('./chat/chat.css'), '.fw-fchat .fw-rt-body')).toContain('unicode-bidi: plaintext;')
  })

  it('scoped to the floor chat: S1\'s card.css keeps its bubble words as they are', () => {
    const card = ruleOf(src('../lib/record-thread/card/card.css'), '.fw-rt-body')
    expect(card).toContain('max-width: 72ch;')
    expect(card).not.toContain('unicode-bidi')
  })
})

describe('step 2 — the chat\'s day pill in the floor\'s language (S5-6 (2); P/chat.js:17 dayWord → P/core.js:344 fmtDay "dd/mm/yyyy")', () => {
  // NOW (chat fixtures) is Monday 30/11/2026, 11:30 in Rome
  const TODAY = '2026-11-30T08:00:00.000Z'
  const YESTERDAY = '2026-11-29T09:00:00.000Z'
  const THURSDAY = '2026-11-26T09:00:00.000Z'
  const OLDER = '2026-11-20T09:00:00.000Z'
  const english = createTranslator('en', catalogueFor('en', 'floor-chat', 'office'))
  const urdu = createTranslator('en', messagesFor('ur', ['floor-chat'])['floor-chat'] ?? {})
  const wordsOf = (floorLocale: ChatWords['floorLocale']): ChatWords => ({ t: floorLocale === 'ur' ? urdu : english, locale: 'en', today: dayOf(NOW), floorLocale })
  const pills = (words: ChatWords) =>
    feedItemsOf([message(1, { at: OLDER }), message(2, { at: THURSDAY }), message(3, { at: YESTERDAY }), message(4, { at: TODAY })], [], new Set(), null, words).flatMap((item) => (item.kind === 'day' ? [item.text] : []))

  it('Urdu: a day older than yesterday is the date in Latin digits, as P; today and yesterday the catalogue\'s Urdu words', () => {
    expect(pills(wordsOf('ur'))).toEqual(['20/11/2026', '26/11/2026', urdu('feed.yesterday'), urdu('feed.today')])
    expect(urdu('feed.today')).toMatch(URDU_LETTERS)
    expect(urdu('feed.yesterday')).toMatch(URDU_LETTERS)
  })

  it('Italian and English, and a page off the floor (no floor language), keep the shared day word', () => {
    expect(pills(wordsOf('en'))).toEqual(['20 November', 'Thursday', 'Yesterday', 'Today'])
    expect(pills(wordsOf(null))).toEqual(['20 November', 'Thursday', 'Yesterday', 'Today'])
    expect(pills(wordsOf(undefined))).toEqual(['20 November', 'Thursday', 'Yesterday', 'Today'])
  })

  it('floorDayOf: the digits in Urdu only', () => {
    expect(floorDayOf('2026-11-26', 'Thursday', 'ur')).toBe('26/11/2026')
    expect(floorDayOf('2026-11-26', 'Thursday', 'en')).toBe('Thursday')
    expect(floorDayOf('2026-11-26', 'giovedì', 'it')).toBe('giovedì')
    expect(floorDayOf('2026-11-26', 'Thursday', null)).toBe('Thursday')
  })

  it('the list row\'s and a found message\'s time say the same day (P\'s list: hh:mm today, else dayWord)', () => {
    const row = (at: string) => listRowOf(chatRow('BASKET', { last: { face: 'OFFICE', name: null, kind: 'TEXT', text: 'Made-up words.', mention: null, erased: false, at, floorKind: null }, lastAt: at }), 0, wordsOf('ur'))
    expect(row(THURSDAY).time).toBe('26/11/2026')
    expect(row(YESTERDAY).time).toBe(urdu('row.yesterday'))
    expect(row(TODAY).time).toBe('09:00')
    expect(floorRowTimeOf(THURSDAY, wordsOf('en'))).toBe('Thursday')
    expect(floorRowTimeOf(null, wordsOf('ur'))).toBeNull()
    expect(src('./chat/search.ts')).toContain('time: floorRowTimeOf(result.at, words),')
  })

  it('the chat page gives its words the floor\'s language (lib/floor-words useFloorLanguage), as the rest of the floor chat words', () => {
    const view = src('./chat/view/FloorChatView.tsx')
    expect(view).toContain('const floorLocale = useFloorLanguage()')
    expect(view).toContain('const words = useMemo<ChatWords>(() => ({ t, locale, today, floorLocale }), [t, locale, today, floorLocale])')
  })
})

describe('step 3 — the departments in the floor\'s language (S5-8): the department window and the Problem / Ask step', () => {
  const STITCH_UR = { ...STITCHING, nameI18n: { it: 'Cucitura', ur: 'سلائی' } }
  const api = { get: async (_: string, init: { schema: { parse: (value: unknown) => unknown } }) => init.schema.parse({ departments: [STITCH_UR] }) } as unknown as Parameters<typeof wantDepartments>[0]
  const seenWith = (opts?: { readonly locale?: string }): DepartmentsState => {
    const seen: DepartmentsState[] = []
    const Probe = () => {
      seen.push(useDepartments(null, opts))
      return null
    }
    renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['department']) }, createElement(Probe)))
    return seen[0]!
  }

  it('useDepartments takes an optional locale (BASE\'s yes): the floor\'s Urdu names the read rows by nameI18n.ur; none: the page\'s', async () => {
    await wantDepartments(api)
    const urdu = seenWith({ locale: 'ur' })
    expect(urdu.state).toBe('ready')
    expect(urdu.departments.map((dept) => [dept.name, dept.shortName])).toEqual([['سلائی', 'سلائی']])
    expect(seenWith().departments.map((dept) => dept.shortName)).toEqual(['Stitching'])
    expect(seenWith({ locale: 'it' }).departments.map((dept) => dept.shortName)).toEqual(['Cucitura'])
  })

  it('the hook reads the page\'s language always (one hook order), the host\'s wins, and its rows follow it', () => {
    const hook = src('../lib/department/use-departments.ts')
    // owr-s5-44 (pin moved): the options gain `key` (WHO is signed in: a change reads the departments again); the locale rule is unchanged.
    expect(hook).toContain('export function useDepartments(api: ApiClient | null | undefined, opts?: { readonly locale?: string; readonly key?: string | null }): DepartmentsState {')
    expect(hook).toContain('  const page = useLocale()\n  const locale = opts?.locale ?? page\n')
    expect(hook).toContain('[rows, locale, say])')
  })

  it('every floor caller passes the floor\'s own language; none reads the page\'s', () => {
    // owr-s5-44 (pin moved): the head also passes its signed-in person as the key. gh-b-12 (pin moved): and reads only once someone is.
    expect(src('./frame/phone-head.ts')).toContain('const { departments } = useDepartments(person ? api : null, { locale, key: person })')
    expect(src('./basket/help/HelpWindow.tsx')).toContain('const { departments } = useDepartments(api, { locale: floorLocale })')
    expect(src('./basket/help/HelpWindow.tsx')).toContain('const { api, queue, queueSnapshot, online, sessionEnded, me, floorLocale } = useFloor()')
    expect(src('./basket/page/BasketPage.tsx')).toContain('const { departments } = useDepartments(api, { locale })')
    expect(src('./basket/steps/StepsWindow.tsx')).toContain('const { departments } = useDepartments(api, { locale })')
    expect(src('./me/Me.tsx')).toContain('const { departments: factory } = useDepartments(api, { locale })')
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') ? [join(dir, entry.name)] : []))
    const bare = files(HERE).filter((file) => readFileSync(file, 'utf8').includes('useDepartments(api)'))
    expect(bare).toEqual([])
  })

  it('a chip\'s name is its own <bdi> (BASE\'s yes): right to left never cuts its start; the Urdu name drawn', () => {
    const html = render(createElement(DeptChip, { dept: deptOf(STITCH_UR, 'ur')! }))
    expect(html).toContain('<bdi class="fw-dept-name">سلائی</bdi>')
    expect(html).not.toContain('<span class="fw-dept-name">')
    expect(src('../lib/department/view/DeptChip.tsx')).toContain('<bdi className="fw-dept-name">{dept.shortName}</bdi>')
  })
})

describe('step 4 — the department window\'s number and name, each isolated (S5-9 (2); P/floor.js:128 `<bdi>${s.n}</bdi> · ${s.ur}`)', () => {
  const CUT_UR = { ...CUTTING, nameI18n: { it: 'Taglio', ur: 'کٹنگ' } }

  it('a tile says "<bdi>2</bdi> · <bdi>کٹنگ</bdi>": right to left reads "2 · کٹنگ", a wrapped English name never tangles with the number', () => {
    const html = render(createElement(DepartmentTiles, { model: { current: null, open: true, departments: [deptOf(CUT_UR, 'ur')!, deptOf(STITCHING, 'en')!], stations: null, problem: null, busy: false }, onAction: () => undefined }))
    expect(html).toContain('<span class="fw-dpick-name"><bdi>2</bdi> · <bdi>کٹنگ</bdi></span>')
    expect(html).toContain('<span class="fw-dpick-name"><bdi>4</bdi> · <bdi>Stitching</bdi></span>')
    expect(src('./basket/home/view/DepartmentPick.tsx')).toContain('<bdi>{dept.no}</bdi> · <bdi>{dept.shortName}</bdi>')
  })
})

describe('step 5 — Report an incident\'s arrows point the reading way (S5-9 (3))', () => {
  it('Next (both steps) and Back turn right to left (`fw-mirror`, floor.css), as the sign-in\'s Back and the welcome\'s Go on', () => {
    const view = src('./tasks/incident/view/IncidentView.tsx')
    expect(view.match(/<ArrowRight className="fw-mirror" \/>/g)).toHaveLength(2)
    expect(view.match(/<ArrowLeft className="fw-mirror" \/>/g)).toHaveLength(1)
    expect(view).not.toContain('<ArrowRight />')
    expect(view).not.toContain('<ArrowLeft />')
    expect(src('./floor.css')).toContain("[dir='rtl'] .fw-mirror {")
  })
})

describe('step 6 — the worker notice screen in Urdu (S5-8): floor.notice.*', () => {
  const keys = Object.keys(CATALOGUE.en.floor ?? {}).filter((key) => key.startsWith('notice.'))

  // 24: "This is the first page." is gone, because the first page has no button back any more.
  it('the 24 English keys, each with an Urdu draft: not empty, Urdu letters, the same {placeholders}', () => {
    expect(keys).toHaveLength(24)
    for (const key of keys) {
      const ur = URDU.floor?.[key]
      expect(ur, key).toBeTruthy()
      expect(ur, key).toMatch(URDU_LETTERS)
      expect(placeholdersOf(ur ?? ''), key).toEqual(placeholdersOf(CATALOGUE.en.floor![key]!))
    }
  })

  it('no Urdu notice key English lacks; Italian unchanged and whole', () => {
    for (const key of Object.keys(URDU.floor ?? {}).filter((one) => one.startsWith('notice.'))) expect(CATALOGUE.en.floor, key).toHaveProperty([key])
    for (const key of keys) expect(CATALOGUE.it.floor, key).toHaveProperty([key])
    expect(CATALOGUE.it.floor!['notice.acknowledge']).toBe("L'ho letta")
  })
})

describe('step 7 — the Photo window\'s camera speaks the floor\'s language (S5-8)', () => {
  const kit = (locale: 'en' | 'it') => photoWordsOf(createTranslator(locale, catalogueFor(locale, PHOTO_KIT_NAMESPACE, 'office')))
  const floorWords = (locale: 'en' | 'it' | 'ur') => floorPhotoWordsOf(createTranslator(locale === 'it' ? 'it' : 'en', messagesFor(locale, ['floor-help2'])['floor-help2'] ?? {}))

  it('floor-help2 photoKit.*: every word the kit takes — the kit\'s exact English and Italian', () => {
    expect(floorWords('en')).toEqual(PHOTO_CAPTURE_WORDS)
    expect(floorWords('en')).toEqual(kit('en'))
    expect(floorWords('it')).toEqual(kit('it'))
  })

  it('Urdu drafts for every key, with the DS\'s own {placeholders} (the part fills them)', () => {
    const ur = floorWords('ur')
    for (const key of PHOTO_WORD_KEYS) {
      expect(ur[key], key).not.toBe(`photoKit.${key}`)
      expect(ur[key], key).toMatch(URDU_LETTERS)
      expect(placeholdersOf(ur[key]), key).toEqual(placeholdersOf(PHOTO_CAPTURE_WORDS[key]))
    }
  })

  it('the camera draws the host\'s words when given (Urdu on an Urdu phone); without them the kit\'s own', () => {
    const machine = createTranslator('en', catalogueFor('en', 'floor-machine', 'office'))
    const draw = (photoWords?: ReturnType<typeof floorWords>) =>
      render(createElement(CaptureStep, { kind: 'PHOTO', title: 'Photo · B-0001J2', t: machine, heading: false, photoWords, onPhoto: () => undefined, onVoice: () => undefined, onCancel: () => undefined }))
    const urdu = draw(floorWords('ur'))
    for (const key of ['facesHint', 'startCamera', 'useFile', 'cameraOff'] as const) expect(urdu, key).toContain(floorWords('ur')[key])
    expect(urdu).not.toContain('Keep faces out of the picture')
    expect(draw()).toContain('Keep faces out of the picture')
  })

  it('the Photo window and the Problem window pass the floor\'s words; the machine screen\'s camera keeps the kit\'s', () => {
    const window = src('./basket/help/view/MediaWindow.tsx')
    expect(window).toContain('const photoWords = useFloorPhotoWords()')
    expect(window).toMatch(/heading=\{false\}\s+photoWords=\{photoWords\}/)
    const help = src('./basket/help/view/HelpWindowView.tsx')
    expect(help).toContain('const photoWords = useFloorPhotoWords()')
    expect(help).toContain('t={machine} photoWords={photoWords} onPhoto=')
    const parts = src('./tasks/machine/view/MediaParts.tsx')
    expect(parts).toContain('const words = hostWords ?? kitWords')
    expect(src('./tasks/machine/view/MachineView.tsx')).not.toContain('photoWords')
  })
})

describe('step 8 — My record\'s from → to in the floor\'s language of now (S5-8; P/floor.js FW_stage)', () => {
  const CODE = 'BN-EX-0001J2-2'
  const at = new Date(Date.parse('2026-12-02T09:00:00.000Z'))
  const MOVE = { bundleIds: ['b-1'], toOperationId: 'op-4', kind: 'FORWARD' }
  const URDU_LIST = [
    { id: 'dept-2', shortName: 'کٹنگ' },
    { id: 'dept-4', shortName: 'سلائی' },
  ]

  it('a note keeps the department\'s id with its number and the words shown; the fixed table (no id) keeps number + words', () => {
    expect(recordDeptOf({ no: 2, shortName: 'Cutting', id: 'dept-2' })).toEqual({ no: 2, name: 'Cutting', id: 'dept-2' })
    expect(recordDeptOf({ no: 2, shortName: 'Cutting', id: null })).toEqual({ no: 2, name: 'Cutting' })
    expect(recordDeptOf({ no: 2, shortName: 'Cutting' })).toEqual({ no: 2, name: 'Cutting' })
    expect(recordDeptOf(deptOf(CUTTING, 'en'))).toEqual({ no: 2, name: 'Cutting', id: 'dept-2' })
    expect(keptDeptOf({ no: 2, name: 'Cutting', id: 'dept-2' })).toEqual({ no: 2, name: 'Cutting', id: 'dept-2' })
    expect(keptDeptOf({ no: 2, name: 'Cutting', id: 7 })).toEqual({ no: 2, name: 'Cutting' })
    expect(keptDeptOf({ no: 2, name: 'Cutting', id: '' })).toEqual({ no: 2, name: 'Cutting' })
  })

  it('named now: by its id in today\'s list; Ready to ship, an older record (no id) or an id the list lacks keep their stored words', () => {
    expect(deptNamedNow({ no: 2, name: 'Cutting', id: 'dept-2' }, URDU_LIST)).toEqual({ no: 2, name: 'کٹنگ', id: 'dept-2' })
    expect(deptNamedNow({ no: 2, name: 'Cutting' }, URDU_LIST)).toEqual({ no: 2, name: 'Cutting' })
    expect(deptNamedNow({ no: 9, name: 'Assembly', id: 'dept-9' }, URDU_LIST)).toEqual({ no: 9, name: 'Assembly', id: 'dept-9' })
    expect(deptNamedNow('READY', URDU_LIST)).toBe('READY')
    expect(deptNamedNow(null, URDU_LIST)).toBeNull()
  })

  it('a move sent in English reads in Urdu once the phone speaks Urdu; its other fields stay', () => {
    const entry = sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE, fromDept: recordDeptOf(deptOf(CUTTING, 'en')), toDept: recordDeptOf(deptOf(STITCHING, 'en')) })
    const rows = myRecordOf([], 'w-1', [entry])
    expect(rows[0]).toMatchObject({ fromDept: { no: 2, name: 'Cutting', id: 'dept-2' }, toDept: { no: 4, name: 'Stitching', id: 'dept-4' } })
    const now = recordNamedNow(rows, URDU_LIST)
    expect(now[0]).toMatchObject({ what: 'basket', code: CODE, ticks: 'office', fromDept: { no: 2, name: 'کٹنگ' }, toDept: { no: 4, name: 'سلائی' } })
    // a row of no department is the same row
    const plain = myRecordOf([], 'w-1', [sentEntryOf('andon.call.send', { typeId: 't-1' }, 'e-2', 'w-1', at, { code: CODE })])
    expect(recordNamedNow(plain, URDU_LIST)[0]).toBe(plain[0])
  })

  it('Me draws the record named now, with the factory\'s departments read in the floor\'s language', () => {
    const me = src('./me/Me.tsx')
    expect(me).toContain('record: recordNamedNow(myRecordOf(queueSnapshot.items, me.worker.id, sent), factory),')
    expect(me).toContain('const { departments: factory } = useDepartments(api, { locale })')
  })
})

describe('the deptOf the floor draws and the hook\'s rows agree in Urdu', () => {
  it('departmentOfAnswer(row, "ur"): name and short name from nameI18n.ur', () => {
    const dept = departmentOfAnswer({ ...STITCHING, nameI18n: { ur: 'سلائی' } }, 'ur')
    expect([dept.name, dept.shortName, dept.nameUr]).toEqual(['سلائی', 'سلائی', 'سلائی'])
  })
})
