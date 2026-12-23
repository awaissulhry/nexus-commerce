import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, URDU } from '../lib/i18n/messages'
import { STITCHING } from './basket/fixtures'
import { handoverTimeOf } from './basket/home/view/ForYouList'
import { deptOf } from './basket/model'
import { FLOOR_INTL, floorDate, floorDateTime, floorDayTime, floorIntlOf, floorNumber, floorTime } from './format'
import { orderDayOf } from './leader/model'
import { FLOOR_NAMESPACES } from './tasks/routes'

/**
 * owr-s5-4 steps 1–2 (R4 § 3; design walks 91 + 99, PL:47, PL:1119, PL:1327; look rows S5-8, S5-9) — the phone in Urdu (written, run
 * at the end: the Owner's rule). Every word a PHONE screen names (basket, me, board, chains, leader, scan, frame, sign-in, and the
 * pages Me opens: Call for help, Report an incident, My day) has its Urdu draft; dates and numbers in Urdu are `ur-PK` with Latin digits (the prototype's choice); department names come from the data
 * (`nameI18n.ur`); the phone screens' own stylesheets turn right to left by logical properties only, and the arrows that point the
 * reading way are mirrored. Urdu stays OFF per site (no site lists `ur`): the words are drafts for a native reader.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PHONE_DIRS = ['basket', 'leader', 'board', 'chains', 'me', 'scan', 'frame', 'sign-in', /* the pages Me opens on a phone */ 'tasks/help', 'tasks/incident', 'tasks/myday', 'tasks/reasons', /* owr-a-gh8 (glitch hunt A12): the frame's "Open queue" — the refused actions' one door */ 'queue', /* owr-a-gh9b (A4 part 2): a phone's setup and its home */ 'enrol', 'home']
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') && !entry.name.endsWith('fixtures.ts') ? [path] : []
  })
const has = (words: Readonly<Record<string, string>> | undefined, key: string) => Boolean(words && (key in words || `${key}_other` in words))

describe('step 1 — every phone word has its Urdu draft (a key Urdu lacks would show in English)', () => {
  it('each `t(\'…\')` / `fw(\'…\')` of a floor namespace in the phone screens\' files has an Urdu value', () => {
    const missing: string[] = []
    let seen = 0
    for (const file of PHONE_DIRS.flatMap((dir) => sources(join(HERE, dir)))) {
      const text = readFileSync(file, 'utf8')
      const vars = new Map<string, string>()
      for (const match of text.matchAll(/const\s+(\w+)\s*=\s*use(?:T|FloorWords)\(\s*(?:'([\w-]+)'|(BASKET_NS))\s*\)/g)) vars.set(match[1]!, match[2] ?? 'floor-basket')
      for (const [name, namespace] of vars) {
        if (!(FLOOR_NAMESPACES as readonly string[]).includes(namespace)) continue
        for (const call of text.matchAll(new RegExp(`\\b${name}\\(\\s*'([\\w.-]+)'`, 'g'))) {
          const key = call[1]!
          if (!has(CATALOGUE.en[namespace], key)) continue // another translator of the same name in the file
          seen++
          if (!has(URDU[namespace], key)) missing.push(`${relative(HERE, file)} ${namespace}:${key}`)
        }
      }
    }
    expect(seen).toBeGreaterThan(400)
    expect(missing).toEqual([])
  })

  it('the phone-only catalogues are Urdu whole: floor-basket, floor-help2 (Me, the help tiles), floor-board', () => {
    for (const namespace of ['floor-basket', 'floor-help2', 'floor-board']) {
      const missing = Object.keys(CATALOGUE.en[namespace]!).filter((key) => !(key in URDU[namespace]!))
      expect(missing, namespace).toEqual([])
    }
  })

  it('the pages a phone opens from Me are Urdu whole — Call for help, Report an incident (safety first, B-W2b-137), My day, the reason picker, the shared parts', () => {
    for (const namespace of ['floor-help', 'floor-incident', 'floor-myday', 'floor-reasons', 'floor-tasks']) {
      const missing = Object.keys(CATALOGUE.en[namespace]!).filter((key) => !(key in (URDU[namespace] ?? {})))
      expect(missing, namespace).toEqual([])
    }
  })

  it('the words the phone takes from other floor catalogues: floor-lineview (the leader\'s handover topics), floor-machine (Tell the office\'s voice), floor-pack-depth (a carton\'s scan card), floor-tasks (the shared parts)', () => {
    for (const namespace of ['floor-lineview', 'floor-machine', 'floor-pack-depth', 'floor-pack']) expect(Object.keys(URDU[namespace] ?? {}).length, namespace).toBeGreaterThan(0)
  })

  it('Urdu files exist for floor catalogues only; no Urdu key English lacks; the same {placeholders}', () => {
    for (const [namespace, words] of Object.entries(URDU)) {
      expect(FLOOR_NAMESPACES, namespace).toContain(namespace)
      for (const [key, value] of Object.entries(words)) {
        const english = CATALOGUE.en[namespace]?.[key]
        expect(english, `${namespace}:${key}`).toBeDefined()
        const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
        expect(names(value), `${namespace}:${key}`).toEqual(names(english!))
      }
    }
  })

  it('the prototype\'s own Urdu where it has the word (P/core.js W, copied exactly)', () => {
    expect(URDU['floor']!['nav.scan']).toBe('اسکین')
    expect(URDU['floor']!['nav.baskets']).toBe('ٹوکریاں')
    expect(URDU['floor-basket']!['homePage.scan']).toBe('ٹوکری اسکین کریں')
    expect(URDU['floor']!['scan.recentNothing']).toBe('کچھ نہیں ملا')
  })
})

describe('step 1 — Urdu dates and numbers: ur-PK, Latin digits (the prototype writes Latin digits: P/core.js fmtT, fmtDay)', () => {
  const ARABIC_DIGITS = /[٠-٩۰-۹]/
  const at = '2026-11-30T13:05:00.000Z'

  it('the floor\'s Intl tags: Italian and English as the office, Urdu ur-PK with Latin digits', () => {
    expect(FLOOR_INTL).toEqual({ it: 'it-IT', en: 'en-GB', ur: 'ur-PK-u-nu-latn' })
    expect(floorIntlOf('ur')).toBe('ur-PK-u-nu-latn')
    expect(floorIntlOf('ur-PK')).toBe('ur-PK-u-nu-latn')
    expect(floorIntlOf('xx')).toBe('en-GB')
  })

  it('a day, a time, a line\'s "dd/mm HH:MM" and a number in Urdu: Latin digits, the day first, 24 hours (the site\'s time zone)', () => {
    expect(floorDate(at, { locale: 'ur' })).toBe('30/11/2026')
    expect(floorTime(at, { locale: 'ur' })).toBe('14:05')
    expect(floorDayTime(at, { locale: 'ur' })).toBe('30/11 14:05')
    expect(floorDateTime(at, { locale: 'ur' })).toBe('30/11/2026, 14:05')
    expect(floorNumber(1234.5, 'ur')).toBe('1,234.5')
    for (const text of [floorDate(at, { locale: 'ur' }), floorTime(at, { locale: 'ur' }), floorNumber(1234.5, 'ur')]) expect(ARABIC_DIGITS.test(text), text).toBe(false)
  })

  it('Italian and English keep the office\'s formats', () => {
    expect(floorDate(at, { locale: 'it' })).toBe('30/11/2026')
    expect(floorNumber(1234.5, 'it')).toBe('1234,5')
    expect(floorTime(at, { locale: 'en' })).toBe('14:05')
  })

  it('the phone\'s own days and times speak it: a handover note\'s time, a group\'s promised day', () => {
    expect(handoverTimeOf('2026-11-26T06:00:00.000Z', 'ur')).toBe('26/11 07:00')
    expect(handoverTimeOf('not a time', 'ur')).toBe('')
    expect(orderDayOf('2026-11-24', 'ur')).toBe('24/11/2026')
  })

  it('the phone screens format with the floor\'s language (floor/format.ts), not the words\' English base', () => {
    for (const file of ['basket/page/view/BasketPageView.tsx', 'basket/notes/NotesTile.tsx', 'basket/help/view/AskCardView.tsx', 'scan/view/ScanView.tsx', 'frame/view/FloorFrameView.tsx', 'sign-in/view/WelcomeView.tsx', 'queue/view/SyncView.tsx']) {
      const text = readFileSync(join(HERE, file), 'utf8')
      expect(text, file).not.toMatch(/from '[./]+lib\/i18n\/format'/)
      expect(text, file).toMatch(/from '[./]+format'/)
    }
  })
})

describe('step 1 — department names in Urdu come from the data (Department.nameI18n.ur)', () => {
  it('the pick and the chips name the department in Urdu when the data has it; else its own name', () => {
    const urdu = deptOf({ ...STITCHING, nameI18n: { ur: 'سلائی' } }, 'ur')!
    expect(urdu.name).toBe('سلائی')
    expect(urdu.nameUr).toBe('سلائی')
    expect(deptOf(STITCHING, 'ur')!.name).toBe(STITCHING.name)
  })
})

describe('step 2 — right to left: logical properties only, arrows mirrored', () => {
  const PHONE_CSS = ['floor.css', 'frame/phone.css', 'basket/basket.css', 'basket/home/view/home.css', 'basket/row-words.css', 'basket/help/help2.css', 'leader/leader.css', 'board/board.css', 'chains/chain-pictures.css', 'me/me.css', 'me/my-day.css', 'scan/view/basket-scan.css', 'tasks/shared/view/tasks.css']
  const PHYSICAL = /(margin|padding|border)-(left|right)\b|(^|[^-\w])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/
  const shorthand = /^\s*(padding|margin)\s*:\s*([^;]+);/
  /** A value's parts at depth 0 (`max(var(--a), env(b))` is one part). */
  const partsOf = (value: string): string[] => {
    const parts: string[] = []
    let depth = 0
    let now = ''
    for (const char of value.trim()) {
      if (char === '(') depth++
      if (char === ')') depth--
      if (/\s/.test(char) && depth === 0) {
        if (now) parts.push(now)
        now = ''
      } else now += char
    }
    if (now) parts.push(now)
    return parts
  }

  it('the phone screens\' own stylesheets have no left or right of their own (a 4-value padding or margin is symmetric)', () => {
    const found: string[] = []
    for (const file of PHONE_CSS) {
      // comments out (a block comment may say "right to left:"), the lines kept where they are
      readFileSync(join(HERE, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .split('\n')
        .forEach((line, index) => {
          const code = line
          if (PHYSICAL.test(code)) found.push(`${file}:${index + 1} ${line.trim()}`)
          const match = shorthand.exec(code)
          const values = match ? partsOf(match[2]!) : []
          if (values.length === 4 && values[1] !== values[3]) found.push(`${file}:${index + 1} ${line.trim()}`)
        })
    }
    expect(found).toEqual([])
  })

  it('each pill with a disc or an icon at the reading start pads by padding-inline (the head\'s pill, the board\'s chips, the step chips, the chain\'s life chip)', () => {
    const css = (file: string) => readFileSync(join(HERE, file), 'utf8')
    expect(css('frame/phone.css')).toContain('padding-inline: var(--nds-space-8) var(--nds-space-14);')
    expect(css('frame/phone.css')).toContain('padding-inline: var(--nds-space-6) var(--nds-space-10);')
    expect(css('board/board.css')).toContain('padding-inline: var(--nds-space-6) var(--nds-space-14);')
    expect(css('basket/basket.css')).toContain('padding-inline: var(--nds-space-4) var(--nds-space-12);')
    expect(css('basket/basket.css')).toContain('padding-inline: 3px var(--nds-space-10);')
    expect(css('chains/chain-pictures.css')).toContain('padding-inline: var(--nds-space-3) var(--nds-space-10);')
  })

  it('the arrows that point the reading way turn (sign-in\'s Back, the welcome\'s Go on and Not now); floor.css turns `.fw-mirror`', () => {
    expect(readFileSync(join(HERE, 'floor.css'), 'utf8')).toContain("[dir='rtl'] .fw-mirror {")
    const signIn = readFileSync(join(HERE, 'sign-in/view/SignInView.tsx'), 'utf8')
    expect(signIn).not.toContain('icon={<ArrowLeft />}')
    expect(signIn.match(/<ArrowLeft className="fw-mirror" \/>/g)?.length).toBe(3) // "Not you?", the first PIN, the names
    const welcome = readFileSync(join(HERE, 'sign-in/view/WelcomeView.tsx'), 'utf8')
    expect(welcome).not.toContain('icon: <ArrowRight />')
    expect(welcome.match(/<ArrowRight className="fw-mirror" \/>/g)?.length).toBe(2)
  })

  it('the head\'s Back chevron points the reading way (P/chat.js:203 `chev-right` in Urdu)', () => {
    const bars = readFileSync(join(HERE, 'frame/view/PhoneBars.tsx'), 'utf8')
    expect(bars).toContain('icon={rtl ? <ChevronRight /> : <ChevronLeft />}')
  })
})
