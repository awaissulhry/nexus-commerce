import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { goesInCircles, isOneThing, isStrip, longWords, nameShare, paperOf, shapeOf, stillCrowded } from './small-tables'

const here = (name: string): string => readFileSync(join(__dirname, name), 'utf8')
const table = { box: 600, plain: [200, 200, 200], least: [90, 60, 120], total: 270, crowded: false }

describe('the shape of a small table', () => {
  it('stays as the design system draws it while each word has its room', () => {
    expect(shapeOf(table)).toBe('plain')
  })

  it('gives a column its longest word when only the equal shares are too small, half a pixel too', () => {
    expect(shapeOf({ ...table, least: [90, 60, 200.6] })).toBe('words')
    expect(shapeOf({ ...table, least: [240, 60, 120], total: 420 })).toBe('words')
    expect(shapeOf({ ...table, crowded: true })).toBe('words')
  })

  it('becomes cards when the words do not fit the box side by side, never because of a rounding', () => {
    expect(shapeOf({ ...table, total: 640 })).toBe('cards')
    expect(shapeOf({ ...table, total: 600.4 })).toBe('plain')
  })

  it('a chart the page made to be moved sideways keeps its way, with whole words', () => {
    expect(shapeOf({ ...table, total: 900, rolls: true })).toBe('words')
  })

  it('looks once more after the columns took their room: a strip, a cut field or a column that is still too thin makes cards', () => {
    expect(stillCrowded([240, 160, 200], [240, 60, 120], false)).toBe(false)
    expect(stillCrowded([240, 160, 200], [240, 60, 120], true)).toBe(true)
    expect(stillCrowded([230, 160, 210], [240, 60, 120], false)).toBe(true)
  })
})

describe('words in a strip', () => {
  it('two lines are fine, three of one word each are not; a column’s name may take three', () => {
    expect(isStrip({ width: 50, lines: 2, head: false })).toBe(false)
    expect(isStrip({ width: 50, lines: 3, head: false })).toBe(true)
    expect(isStrip({ width: 50, lines: 3, head: true })).toBe(false)
    expect(isStrip({ width: 50, lines: 4, head: true })).toBe(true)
  })

  it('a longer text needs a wider place', () => {
    expect(isStrip({ width: 90, lines: 4, head: false })).toBe(false)
    expect(isStrip({ width: 90, lines: 5, head: false })).toBe(true)
    expect(isStrip({ width: 150, lines: 8, head: false })).toBe(true)
    expect(isStrip({ width: 200, lines: 12, head: false })).toBe(false)
  })
})

describe('one thing stays on one line', () => {
  it.each(['2026-11-20', '28/12/2026', 'WO-0143', 'SEED-SO-0104', 'STAB-N', '1.234,50 €', '€ 1.234,50', '12 pz', '−4,5 %', '39-42', '08:30', 'EUR 12,00', '1\u202f234,50\u00a0€'])('%s', (text) => {
    expect(isOneThing(text)).toBe(true)
  })
  it.each(['Rilavorazioni', 'Giacca Aero 52', 'taglio-corpo', 'DOC-LANGUAGE, USER-INFO', 'a.very.long.address.of.somebody1@seed-a.example', '3 lavori in corso oggi', '', '12 fatti · 0 in attesa', 'Op 20 Cucitura fianchi'])('%s may go on', (text) => {
    expect(isOneThing(text)).toBe(false)
  })
})

describe('the names on a card', () => {
  it('take two fifths of the line, more for a long word, and stand above the values when those would have too little', () => {
    expect(nameShare(320, 60)).toBe(40)
    expect(nameShare(187, 84)).toBe(51)
    expect(nameShare(150, 84)).toBeNull()
    expect(nameShare(0, 10)).toBeNull()
  })
})

describe('a scroll bar that comes and goes', () => {
  const turns = (...widths: number[]) => widths.map((width, step) => ({ width, at: step * 16 }))
  it('ends with the shape of the narrower box; a person who draws the window is followed all the way', () => {
    expect(goesInCircles(turns(600, 585, 600, 585))).toBe(false)
    expect(goesInCircles(turns(585, 600, 585, 600))).toBe(true)
    expect(goesInCircles(turns(600, 590, 580, 590))).toBe(false)
    expect(goesInCircles(turns(585, 600))).toBe(false)
  })

  it('a window that is made small and big again by hand is no circle', () => {
    expect(goesInCircles([585, 600, 585, 600].map((width, step) => ({ width, at: step * 900 })))).toBe(false)
  })
})

describe('on paper', () => {
  it('a table stays a table where its words fit, and is printed as before where they would leave the paper', () => {
    expect([300, 718, 719, 1047, 1048].map(paperOf)).toEqual(['upright', 'upright', 'lying', 'lying', null])
  })
})

describe('a word too long for its room', () => {
  const found = (text: string, room: number) => [...text.matchAll(longWords(room))].map((word) => word[0])

  it('goes past a stroke or a slash with a number behind it, as a browser writes it; other strokes end it', () => {
    expect(found('https://example.com/privacy/0190f0e2-1111-7000-8000-000000000001', 292)).toEqual(['privacy/0190f0e2-1111-7000-8000-000000000001'])
    expect(found('rapporto-cromo-vi-2026_revisione_definitiva_firmata.pdf', 292)).toEqual(['vi-2026_revisione_definitiva_firmata.pdf'])
    expect(found('Giacca Aero, pelle bovina 1,2 mm', 292)).toEqual([])
  })

  it('a small room asks for shorter ones too', () => {
    expect(found('Dichiarazione di conformità', 100)).toEqual(['Dichiarazione', 'conformità'])
  })
})

describe('where it stands', () => {
  it('once, in the root layout, so every page and every part of the design system has it', () => {
    expect(readFileSync(join(__dirname, '../../app/layout.tsx'), 'utf8').match(/<SmallTables \/>/g)).toHaveLength(1)
  })

  it('its styles never reach the cells of a table that stands in a cell, and its shapes are for the screen: paper has rules of its own', () => {
    const css = here('small-tables.css')
    expect(css.match(/\[data-fits='cards'\] (?!>)[a-z:]/g)).toBeNull()
    const screen = css.slice(css.indexOf('@media screen {'), css.indexOf('\n}\n'))
    expect(css.match(/\[data-fits(?:='\w+')?\]/g)!.length).toBe(screen.match(/\[data-fits(?:='\w+')?\]/g)!.length)
  })
})
