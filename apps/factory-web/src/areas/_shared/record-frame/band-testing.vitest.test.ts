import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { bandOf, beforeOwnBody, chipsOf, fromBand, heldLinesOf, inOrder, linesOf, mainOf, unflaggedOf } from './band-testing'

/**
 * owr-b-19 (19.2) — the ONE band test kit (areas/_shared/record-frame/band-testing.ts): every record-band test reads the band through it;
 * none carries its own bandOf / linesOf / mainOf / chipsOf / fromBand / inOrder / unflagged / heldLines / PANEL / PRINT any more, and
 * owr-b-6b's quality/_shared/band-testing.ts is gone.
 */

const AREAS = fileURLToPath(new URL('../../', import.meta.url))
const bandTests = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return bandTests(path)
    return /(^|-)bands?\.vitest\.test\.ts$|^record-bands?\.vitest\.test\.ts$/.test(name) ? [path] : []
  })

const BAND = [
  '<div class="fw-rcf-band"><div class="fw-rcf-dband"><span class="fw-rcf-dback"><a href="/w/x">Back</a></span><h1 class="fw-rcf-dtitle">SO-1</h1>',
  '<span class="fw-rcf-dchips"><span class="nds-pill success fw-band-chip is-emerald">Open</span><span class="nds-tag neutral">plain</span></span>',
  '<div class="fw-rcf-dacts"><span class="fw-rcf-primary"><button type="button">Send</button></span>',
  '<span class="menu-stand-in"><button type="button" aria-haspopup="menu">More</button><ul><li data-line="copy">Copy</li><li data-line="hold" data-held="true">Hold</li></ul></span></div></div></div>',
  '<div class="fw-rcf"><div class="fw-rcf-body">body</div></div>',
].join('')

describe('owr-b-19 19.2 — ONE band test kit', () => {
  it('no band test defines a kit helper of its own; the Quality copy of the kit is gone', () => {
    const files = bandTests(AREAS)
    expect(files.length).toBeGreaterThan(10)
    const own = files.filter((path) => /^\s*const (bandOf|linesOf|mainOf|chipsOf|chipClassesOf|fromBand|frameOf|inOrder|unflagged|unflaggedOf|heldLines|PANEL|panel)\b|^const PRINT: BandSlot\b/m.test(readFileSync(path, 'utf8')))
    expect(own.map((path) => path.slice(AREAS.length))).toEqual([])
    expect(existsSync(join(AREAS, 'quality/_shared/band-testing.ts'))).toBe(false)
  })

  it('reads from the design band on: the band, its chips, its ONE main, its ⋯ lines (held ones too), the chips not drawn as flags', () => {
    const html = `<div class="nds-detailhdr">the office shell's own head</div>${BAND}`
    expect(fromBand(html).startsWith('class="fw-rcf-dband')).toBe(true)
    expect(fromBand(html)).not.toContain('nds-detailhdr')
    const band = bandOf(html)
    expect(band.startsWith('class="fw-rcf-dband')).toBe(true)
    expect(band).not.toContain('fw-rcf-body')
    expect(chipsOf(band)).toContain('Open')
    expect(chipsOf(band)).not.toContain('fw-rcf-primary')
    expect(mainOf(band)).toBe('Send')
    expect(linesOf(band)).toEqual(['copy', 'hold'])
    expect(heldLinesOf(band)).toEqual(['hold'])
    expect(unflaggedOf(chipsOf(band))).toEqual(['nds-tag neutral'])
    expect(bandOf('<div>no band</div>')).toBe('')
    expect(fromBand('<div>no band</div>')).toBe('')
    expect(chipsOf('<div class="fw-rcf-dband">no chips</div>')).toBe('')
    expect(mainOf('<div class="fw-rcf-dband">no main</div>')).toBe('')
  })

  // owr-b-24: a frame with `ownBody` draws no `fw-rcf` body column after its band — the page's own body follows it directly.
  it('beforeOwnBody: the band of a page that draws its own body, without that body (its pills and menus never count as the band\'s)', () => {
    const own = `${BAND.slice(0, BAND.indexOf('<div class="fw-rcf">'))}<div class="fw-prjr has-side"><span class="nds-pill info">Body pill</span><button type="button" aria-haspopup="menu">⋮</button></div>`
    expect(bandOf(own)).toContain('Body pill')
    const band = bandOf(beforeOwnBody(own, 'fw-prjr'))
    expect(band.startsWith('class="fw-rcf-dband')).toBe(true)
    expect(band).not.toContain('Body pill')
    expect(band.match(/aria-haspopup="menu"/g)?.length).toBe(1)
    expect(linesOf(band)).toEqual(['copy', 'hold'])
    expect(beforeOwnBody(BAND, 'fw-prjr')).toBe(BAND)
  })

  it('inOrder: each part\'s first place after the one before — in a text (words) and in a list (whole items)', () => {
    expect(inOrder('Back SO-1 Open Send', ['Back', 'Open', 'Send'])).toBe(true)
    expect(inOrder('Back SO-1 Open Send', ['Open', 'Back'])).toBe(false)
    expect(inOrder('Back SO-1 Open Send', ['Back', 'Missing'])).toBe(false)
    expect(inOrder(['copy', 'hold', 'print', 'keys'], ['copy', 'print', 'keys'])).toBe(true)
    expect(inOrder(['copy', 'hold', 'print', 'keys'], ['print', 'copy'])).toBe(false)
    expect(inOrder(['printer', 'keys'], ['print'])).toBe(false)
  })
})
