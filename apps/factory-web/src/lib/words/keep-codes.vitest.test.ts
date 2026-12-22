import { readFileSync } from 'node:fs'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ADDRESS_MAX, addressRuns, codeRuns, keepAddresses, keepCodeRefs, keepCodes, KEPT_MAX } from './keep-codes'

/**
 * PR-5 E3 (next round 2026-12-18, R4 item 3) — "Avviso di spedizione ASN-2026-0014" broke as "ASN-2026-" / "0014" on a 360–390 px phone.
 * ONE helper keeps a code whole where both doors draw a band title; normal words and Urdu are untouched, and the text joins back letter
 * for letter (copy and paste, screen readers).
 */

const codes = (text: string) => codeRuns(text).filter((run) => run.code).map((run) => run.text)
const joined = (text: string) => codeRuns(text).map((run) => run.text).join('')
const html = (node: ReturnType<typeof keepCodes>) => renderToStaticMarkup(createElement(Fragment, null, node))

describe('codeRuns — which words are codes', () => {
  it('a code of upper-case letters and digits joined by "-" is one run: notices, orders, shipments, sites', () => {
    expect(codes('Avviso di spedizione ASN-2026-0014')).toEqual(['ASN-2026-0014'])
    expect(codes("Modifica l'avviso ASN-2026-0014")).toEqual(['ASN-2026-0014'])
    expect(codes('Change ship notice ASN-2026-0014')).toEqual(['ASN-2026-0014'])
    expect(codes('SEED-ASN-0001 · SEED-PO-0001')).toEqual(['SEED-ASN-0001', 'SEED-PO-0001'])
    expect(codes('Spedizione SH-0042 (WH-MI)')).toEqual(['SH-0042', 'WH-MI'])
    expect(codes('Fattura FT-2026-0311, da pagare.')).toEqual(['FT-2026-0311'])
  })

  it('normal words are never codes: "e-mail", a lower-case letter, no letter at all, no hyphen, accents, "_"', () => {
    for (const text of ['Invia una e-mail', 'T-shirt e Wi-Fi', 'SO-2026-0007-v2', 'Dal 10-12 al 2026-12-18', 'Ordine #12', 'PO2026', 'ÈL-12', 'SKU_A-1', '-ASN-1', 'ASN-'])
      expect(codes(text), text).toEqual([])
  })

  it('Urdu is untouched, also around a code', () => {
    expect(codes('کٹنگ مکمل ہو گئی')).toEqual([])
    expect(codes('آرڈر SO-2026-0007 تیار ہے')).toEqual(['SO-2026-0007'])
    expect(joined('آرڈر SO-2026-0007 تیار ہے')).toBe('آرڈر SO-2026-0007 تیار ہے')
  })

  it('a code longer than a phone line holds is left as it is', () => {
    const long = `ABC-${'1'.repeat(KEPT_MAX - 4)}`
    expect(long).toHaveLength(KEPT_MAX)
    expect(codes(`x ${long}`)).toEqual([long])
    expect(codes(`x ${long}2`)).toEqual([])
  })

  it('the runs join back to the text, letter for letter', () => {
    for (const text of ['', 'Avviso di spedizione ASN-2026-0014', 'ASN-2026-0014', '  SH-0042  e WH-MI. ', 'Invia una e-mail', 'آرڈر SO-2026-0007 تیار ہے', 'a\u00a0SH-1\u2011x'])
      expect(joined(text), JSON.stringify(text)).toBe(text)
  })
})

describe('keepCodes — what is drawn', () => {
  it('each code in its own span, the rest as text; the text the reader gets is the same', () => {
    const out = html(keepCodes('Avviso di spedizione ASN-2026-0014'))
    expect(out).toBe('Avviso di spedizione <span class="fw-code">ASN-2026-0014</span>')
    expect(out.replace(/<[^>]+>/g, '')).toBe('Avviso di spedizione ASN-2026-0014')
  })

  it('no code: the text itself, a plain string (the DS header keeps its own hover text)', () => {
    expect(keepCodes('Invia una e-mail')).toBe('Invia una e-mail')
    expect(keepCodes('')).toBe('')
  })

  it('hover: the runs in a span whose hover text is the whole title', () => {
    expect(html(keepCodes('Fattura FT-2026-0311', { hover: true }))).toBe('<span title="Fattura FT-2026-0311">Fattura <span class="fw-code">FT-2026-0311</span></span>')
  })

  it('the stylesheet keeps a code on one line, with no box of its own (a title cut with "…" still cuts it letter by letter)', () => {
    const css = readFileSync(new URL('./keep-codes.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-code \{\s*white-space: nowrap;\s*\}/)
    expect(css).not.toMatch(/display:\s*inline-block/)
  })
})

// L1 (the look of the next round 2026-12-18, row 3): in the portal ship notice's band at 720 px the DS RefPair broke "SEED-SHIP-4410" and
// "SEED-PO-0001" at their hyphens. The pair takes plain strings, so the same rule names which value is a code, and the stylesheet keeps
// that value whole.
describe('keepCodeRefs — the DS RefPair’s values that are codes', () => {
  it('a class per side whose value is a code; none for words, a value without a letter or one too long', () => {
    expect(keepCodeRefs({ theirs: 'SEED-SHIP-4410', ours: 'SEED-PO-0001' })).toBe('fw-code-theirs fw-code-ours')
    expect(keepCodeRefs({ theirs: null, ours: 'SEED-PO-0001' })).toBe('fw-code-ours')
    expect(keepCodeRefs({ ours: ' FT-2026-0311 ' })).toBe('fw-code-ours')
    expect(keepCodeRefs({ theirs: 'DDT 12 del 10-12', ours: '#12' })).toBeUndefined()
    expect(keepCodeRefs({ theirs: '4500-1234', ours: `ABC-${'1'.repeat(KEPT_MAX)}` })).toBeUndefined()
    expect(keepCodeRefs({})).toBeUndefined()
  })

  it('the stylesheet keeps the value of a kept side on one line (the DS lets it break anywhere); only that side', () => {
    const css = readFileSync(new URL('./keep-codes.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-code-theirs > \.nds-ref\[data-side='theirs'\] > \.nds-ref-value,\s*\.fw-code-ours > \.nds-ref\[data-side='ours'\] > \.nds-ref-value \{\s*overflow-wrap: normal;\s*white-space: nowrap;\s*\}/)
    // the DS markup the rule reads: the pair's own class on its root, each side's value a child of its side
    const ds = readFileSync(new URL('../../../../../packages/ui/src/components/RefPair/RefPair.tsx', import.meta.url), 'utf8')
    expect(ds).toContain("className={['nds-refpair', className].filter(Boolean).join(' ')}")
    expect(ds).toContain('<span key={side.side} className="nds-ref" data-side={side.side}>')
    expect(ds).toContain('<span className="nds-ref-value">')
    const dsCss = readFileSync(new URL('../../../../../packages/ui/src/components/RefPair/refPair.css', import.meta.url), 'utf8')
    expect(dsCss).toMatch(/\.nds-ref-value \{[^}]*overflow-wrap: anywhere;/)
  })
})

// FR-3 (fix round 2026-12-21, R1 #4): the portal's legal foot broke "PEC: seed-company-a@pec.example.com" at a hyphen. An address is no
// code (lower case), so it has its own rule: one kept run, up to ADDRESS_MAX letters; the text never changes.
describe('keepAddresses — an e-mail address stays in one piece', () => {
  const kept = (text: string) => addressRuns(text).filter((run) => run.code).map((run) => run.text)
  const back = (text: string) => addressRuns(text).map((run) => run.text).join('')

  it('an address with hyphens is ONE kept run; the words around it are not', () => {
    expect(kept('PEC: seed-company-a@pec.example.com')).toEqual(['seed-company-a@pec.example.com'])
    expect(kept('PEC: amministrazione-pelletteria@pec.it, o a info@pelletteria-esempio.example')).toEqual(['amministrazione-pelletteria@pec.it,', 'info@pelletteria-esempio.example'])
    expect(html(keepAddresses('PEC: seed-company-a@pec.example.com'))).toBe('PEC: <span class="fw-code">seed-company-a@pec.example.com</span>')
  })

  it('no address: the text itself, a plain string — a lone "@", "@" at an end, codes and hyphenated words are not addresses', () => {
    for (const text of ['Sede legale: Via dei Conciatori Finti 1, 50100 Firenze (FI)', 'P. IVA IT00000000000', 'a @ b', '@pec.it', 'seed-company@', 'ASN-2026-0014', 'e-mail', ''])
      expect(keepAddresses(text), JSON.stringify(text)).toBe(text)
  })

  it('an address longer than a phone line holds is left as it is (the page never scrolls sideways)', () => {
    const fits = `${'a'.repeat(ADDRESS_MAX - 7)}@pec.it`
    expect(fits).toHaveLength(ADDRESS_MAX)
    expect(kept(`PEC: ${fits}`)).toEqual([fits])
    expect(kept(`PEC: a${fits}`)).toEqual([])
    expect(keepAddresses(`PEC: a${fits}`)).toBe(`PEC: a${fits}`)
  })

  it('the runs join back to the text, letter for letter (spaces kept as they are)', () => {
    for (const text of ['PEC: seed-company-a@pec.example.com', '  PEC:\u00a0x-y@pec.it  ', 'a@b c@d', 'PEC: troppo-lunga-davvero-per-una-riga-di-telefono@pec.example.com', ''])
      expect(back(text), JSON.stringify(text)).toBe(text)
  })

  it('the drawn text is the same as the given text', () => {
    const out = html(keepAddresses('PEC: seed-company-a@pec.example.com'))
    expect(out.replace(/<[^>]+>/g, '')).toBe('PEC: seed-company-a@pec.example.com')
  })
})
