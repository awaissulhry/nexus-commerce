import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../../lib/record-thread/parts/testing'
import type { PrintProblem } from './api'
import { designScreen as startScreen } from './fixtures'
import { problemGroupsOf, problemPhraseOf } from './model'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/**
 * vid PR-17 (found while scripting OFF-10 "Print and start", 2026-12-20): SEED-SO-0107's preview was refused by the API with the true
 * reason "Size 52 is not in the style's size range.", but the window said "a making site or a number series is missing" (the code
 * WORK_ORDERS said one fixed cause for every refusal of the work orders) — the person fixes the wrong thing. Now each cause has its own
 * code and words with the way to fix it; a size out of the style's range is the release's own "do it anyway" warning (SIZE_RANGE), per
 * line, size and range; any other refusal says the API's own words. Made-up data (./fixtures.ts).
 */

const base = (): PrintStartViewModel => startScreen.cases.find((item) => item.id === 'warn')!.model
const problem = (code: string, more: Partial<PrintProblem> = {}): PrintProblem => ({ code, class: 'STRUCTURE', workOrderNumber: null, words: `${code} in English`, ...more })
const body = (problems: PrintProblem[], locale: 'en' | 'it' = 'en'): string => {
  const model = base()
  return render(createElement(PrintStartReady, { preview: { ...model.preview!, problems, refused: problems.some((row) => row.class !== 'WARN') }, model }), locale)
}
const WRONG_EN = 'a making site or a number series is missing'
const WRONG_IT = 'manca una sede di produzione o una serie di numeri'

describe('vid PR-17 — the print never names a cause the API did not give', () => {
  it('a refusal of the work orders says the API\'s true words, never "a making site or a number series is missing"', () => {
    const sized = problem('WORK_ORDERS', { words: "Size 52 is not in the style's size range." })
    for (const locale of ['en', 'it'] as const) {
      const html = body([sized], locale)
      expect(html).toContain('Size 52 is not in the style&#x27;s size range.')
      expect(html).not.toContain(WRONG_EN)
      expect(html).not.toContain(WRONG_IT)
    }
  })

  it('with the style and the cause the API sends: the cause in this app\'s lead-in, in each language', () => {
    const cause = problem('WORK_ORDERS', { words: 'The work order of SEED-T-01 cannot be made: Revision 2 is OBSOLETE.', params: { style: 'SEED-T-01', cause: 'Revision 2 is OBSOLETE.' } })
    expect(problemPhraseOf(cause)).toEqual({ key: 'start.problem.WORK_ORDERS', params: { style: 'SEED-T-01', cause: 'Revision 2 is OBSOLETE.' } })
    expect(body([cause])).toContain('The work order of SEED-T-01 cannot be made: Revision 2 is OBSOLETE.')
    expect(body([cause], 'it')).toContain('L&#x27;ordine di lavoro di SEED-T-01 non si può creare: Revision 2 is OBSOLETE.')
  })
})

describe('vid PR-17 — a size out of the style\'s range: a warning per line, its size and the range, with the way on', () => {
  const line2 = problem('SIZE_RANGE', { class: 'WARN', words: 'BLK 52: the size is not in the style’s size range.', params: { line: 2, size: '52', range: '44, 46, 48, 50' } })
  const line3 = problem('SIZE_RANGE', { class: 'WARN', words: 'BLK 60: the size is not in the style’s size range.', params: { line: 3, size: '60', range: '44, 46, 48, 50' } })
  const noRange = problem('SIZE_RANGE', { class: 'WARN', words: 'BLK 52: the size is not in the style’s size range.', params: { line: 1, size: '52', range: '' } })

  it('a warning (it goes on with a reason), one row a line and size', () => {
    const groups = problemGroupsOf([line2, line3, line2])
    expect(groups.mustFix).toEqual([])
    expect(groups.warnings.map((row) => row.params)).toEqual([line2.params, line3.params])
  })

  it('English and Italian name the line, the size and the range, and say how to go on or fix it', () => {
    const en = body([line2, line3])
    expect(en).toContain('Line 2: size 52 is not in the style&#x27;s size range (44, 46, 48, 50). Go on with a reason, or add the size to the range on the product&#x27;s Overview &amp; variants.')
    expect(en).toContain('Line 3: size 60 is not in the style&#x27;s size range (44, 46, 48, 50).')
    const it_ = body([line2], 'it')
    expect(it_).toContain('Riga 2: la taglia 52 non è nella gamma taglie del modello (44, 46, 48, 50). Vai avanti con un motivo, o aggiungi la taglia alla gamma in Panoramica e varianti del prodotto.')
  })

  it('a style with no size range yet says so', () => {
    expect(body([noRange])).toContain('Line 1: size 52 — the style has no size range yet. Go on with a reason, or set its sizes on the product&#x27;s Overview &amp; variants.')
    expect(body([noRange], 'it')).toContain('Riga 1: taglia 52 — il modello non ha ancora una gamma taglie. Vai avanti con un motivo, o imposta le taglie in Panoramica e varianti del prodotto.')
  })

  it('without its numbers (an older answer): the warning\'s own general words', () => {
    expect(problemPhraseOf(problem('SIZE_RANGE', { class: 'WARN' }))).toEqual({ key: 'start.problem.SIZE_RANGE', params: {} })
  })
})

describe('vid PR-17 — every other refusal of the work orders in its own words', () => {
  it('no making site, no number series, one colour and size on two lines: each its cause and its way', () => {
    const site = problem('MAKING_SITE', { params: { style: 'SEED-T-01' } })
    const series = problem('WORK_ORDER_SERIES')
    const twice = problem('SAME_SIZE_TWICE', { params: { style: 'SEED-T-01', lines: '2, 3', size: '52' } })
    const en = body([site, series, twice])
    expect(en).toContain('Choose the making site of SEED-T-01 in Make work orders… first: its lines name no site and the company has several plants.')
    expect(en).toContain('The company has no active work order number series: an administrator sets one up in Admin › Documents &amp; numbering.')
    expect(en).toContain('Lines 2, 3 are the same colour and size 52 of SEED-T-01: one work order holds one cell per colour and size. Make one of them its own work order first: Make work orders… in that line&#x27;s menu.')
    const it_ = body([site, series, twice], 'it')
    expect(it_).toContain('Scegli prima la sede di produzione di SEED-T-01 in Crea ordini di lavoro…: le sue righe non indicano una sede e l&#x27;azienda ha più stabilimenti.')
    expect(it_).toContain('L&#x27;azienda non ha una serie attiva per gli ordini di lavoro: un amministratore la imposta in Sistema › Documenti e numerazioni.')
    expect(it_).toContain('Le righe 2, 3 hanno lo stesso colore e la stessa taglia 52 di SEED-T-01: un ordine di lavoro ha una sola cella per colore e taglia. Crea prima un ordine di lavoro per una di loro: Crea ordini di lavoro… nel menu della riga.')
    for (const html of [en, it_]) {
      expect(html).not.toContain(WRONG_EN)
      expect(html).not.toContain(WRONG_IT)
    }
  })

  it('a code whose words need what the API did not send keeps the API\'s words', () => {
    for (const code of ['MAKING_SITE', 'SAME_SIZE_TWICE', 'WORK_ORDERS']) expect(problemPhraseOf(problem(code)), code).toBeNull()
  })
})

// FR-2 (fix round 2026-12-21, R2 #16): the two rare causes were WORK_ORDERS with the API's English cause inside the Italian words
// ("L'ordine di lavoro di … non si può creare: Revision 2 is OBSOLETE."). Each has its own code and words in both languages now.
describe('FR-2 — a making site that is not active and an obsolete revision: each in its own words, no English in Italian', () => {
  const asleep = problem('MAKING_SITE_INACTIVE', { words: 'The making site of SEED-T-01 is not an active plant: choose another one in Make work orders… first.', params: { style: 'SEED-T-01' } })
  const obsolete = problem('REVISION_OBSOLETE', { words: 'The order lines of SEED-T-02 are made to revision 2, which is obsolete: a person who manages the products decides which revision they are made to.', params: { style: 'SEED-T-02', revision: 2 } })

  it('their keys and names', () => {
    expect(problemPhraseOf(asleep)).toEqual({ key: 'start.problem.MAKING_SITE_INACTIVE', params: { style: 'SEED-T-01' } })
    expect(problemPhraseOf(obsolete)).toEqual({ key: 'start.problem.REVISION_OBSOLETE', params: { style: 'SEED-T-02', revision: 2 } })
  })

  it('English and Italian say the cause and who can; the Italian has no English in it', () => {
    const en = body([asleep, obsolete])
    expect(en).toContain('The making site of SEED-T-01 is not an active plant: choose another one in Make work orders… first.')
    expect(en).toContain('The order lines of SEED-T-02 are made to revision 2, which is obsolete: a person who manages the products decides which revision they are made to.')
    const it_ = body([asleep, obsolete], 'it')
    expect(it_).toContain('La sede di produzione di SEED-T-01 non è uno stabilimento attivo: scegline prima un&#x27;altra in Crea ordini di lavoro…')
    expect(it_).toContain('Le righe d&#x27;ordine di SEED-T-02 sono fatte sulla revisione 2, che è obsoleta: chi gestisce i prodotti decide su quale revisione farle.')
    for (const english of ['not an active plant', 'obsolete:', 'OBSOLETE', 'cannot be made', 'Make work orders']) expect(it_, english).not.toContain(english)
  })

  it('without the names the words need (an older answer): the API\'s words', () => {
    expect(problemPhraseOf(problem('MAKING_SITE_INACTIVE'))).toBeNull()
    expect(problemPhraseOf(problem('REVISION_OBSOLETE', { params: { style: 'SEED-T-02' } }))).toBeNull()
  })
})

