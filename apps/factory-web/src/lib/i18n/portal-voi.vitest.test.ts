import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { doneKeyOf } from '../chat-panel/delete/model'
import { LOCALES } from './locales'
import { CATALOGUE, catalogueFor, OUTSIDE_WORDS } from './messages'

/**
 * Videos 2026-12-20, PR-3 (P2, P4, P5, P6): the Italian portal in one voice, two clear verbs.
 * - Every word only a portal or link page reads speaks to its reader as "voi" (#1618: a business writes to a business). Short
 *   action labels keep their usual form ("Riprova", "Scarica l'etichetta", "Apri"); a sentence never says "tu".
 * - A key the office shares keeps its "tu" there; the portal reads its own word (outside-words.json, fix-voi-2).
 * - Taking a sent order back is "riprendere" (Riprendetelo); withdrawing one is "ritirare" (Ritirate).
 * - "Fit" is "Vestibilità"; the lines grid's Status column is "la colonna Stato".
 */

/** The catalogues only portal and link pages read (the import graph from app/(portal) and app/(links)). */
const PORTAL_ONLY = [
  'broker-pack', 'document-link', 'portal-answers', 'portal-order-acts', 'link-approve', 'link-claim', 'link-frame', 'link-invite', 'link-measure', 'link-onboard', 'link-pay',
  'link-tracking', 'po-confirm-link', 'portal-account', 'portal-book', 'portal-customer-home', 'portal-deliveries', 'portal-designers',
  'portal-documents', 'portal-jobs', 'portal-order-page', 'portal-orders', 'portal-packages', 'portal-product', 'portal-projects', 'portal-requests',
  'portal-samples', 'portal-signin', 'portal-supplier-orders', 'portal-supplier-profile', 'public-doc', 'quote-link', 'returns-remake',
  'returns-repair', 'record-thread-partner',
] as const

/** The parts of shared catalogues only portal or link pages read: the return-label link, the quote link's proofs, the portal's options, the supplier's bank. */
const PORTAL_PARTS: ReadonlyArray<readonly [string, string]> = [
  ['shipping-delivery', 'link.'],
  ['quote-proofs', 'link.'],
  ['options-followups', 'portal.'],
  ['purchasing-suppliers-depth', 'portalBank.'],
]

/** Not the portal speaking to its reader: the office's own subtree (its preview), and the brand's words to its OWN customers (portal-book talk.*). */
const notToTheReader = (namespace: string, key: string): boolean => key.startsWith('office.') || key.includes('.office.') || (namespace === 'portal-book' && key.startsWith('talk.'))

/** A "tu" word: pronoun, possessive or second-person-singular verb. Not "sei": it is also "six" ("al massimo sei"). */
const TU = /\b(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|vuoi|devi|stai)\b/i
/** A "tu" imperative inside a sentence (after ". ", ": ", "; ", ", " or " e "/" o "/" poi "): the forms the portal used to say. */
const TU_IN_SENTENCE = /(?:[.:;,]\s+|\b(?:e|o|poi|oppure)\s+)(scrivi|scrivici|chiedi|chiedici|riprova|manda|scarica|scaricala|scaricalo|stampala|applicala|prenota|controlla|controllale|salvale|aggiungilo|aspetta|tieni|leggi|vedi|accetti|salvalo|salvala|mettilo|mettila)\b/i
/** A sentence (it ends with a full stop) that opens with a "tu" imperative: "Scrivi prima il nome del prodotto." */
const TU_SENTENCE = /^(Salvalo|Salvala|Scrivi|Chiedi|Manda|Scarica|Prenota|Controlla|Controllale|Tieni|Leggi|Accetti)\b[^\n]*\.$/
/** A label that says "tu" to a "voi" reader in one breath: "Torna ai vostri ordini". FR-3 (R1 IT): + "Cerca nei vostri ordini". */
const MIXED_LABEL = /^(Torna|Invia|Annulla|Salva|Apri|Scarica|Chiedi|Scrivi|Aggiungi|Ordinalo|Cerca)\b.*\b(vostr[aeio]|voi)\b/
/**
 * FR-3 (fix round 2026-12-21, R1 IT, found 5): a "tu" prompt — a select's or a field's "Scegli un motivo", a tip's "Inizia un nuovo
 * ordine", "…: cambiala" — slipped through the verb lists above. Read in every portal-only catalogue and part, in the portal's own
 * words for shared keys and in the shared orders sheet as the portal reads it. "Inizia" counts only where it opens the text or a
 * sentence (the imperative): "che inizia con http://" and "L’indirizzo inizia con https://" say "it starts", not "start!".
 */
const TU_PROMPT = /\b(scegli|cambiala)\b|(?:^|[.:;]\s+)inizia\b/i

/** Every [namespace, key, Italian] the portal's reader reads from its own catalogues and parts. */
function portalWords(): Array<[string, string, string]> {
  const out: Array<[string, string, string]> = []
  for (const namespace of PORTAL_ONLY) for (const [key, text] of Object.entries(CATALOGUE.it[namespace] ?? {})) if (!notToTheReader(namespace, key)) out.push([namespace, key, text])
  for (const [namespace, part] of PORTAL_PARTS) for (const [key, text] of Object.entries(CATALOGUE.it[namespace] ?? {})) if (key.startsWith(part)) out.push([namespace, key, text])
  return out
}

/** Every Italian outside word: [namespace, key, Italian]. */
const outsideWords = (): Array<[string, string, string]> =>
  Object.entries(CATALOGUE.it[OUTSIDE_WORDS] ?? {}).map(([path, text]) => [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1), text])

const word = (locale: 'it' | 'en', namespace: string, key: string): string => {
  const text = CATALOGUE[locale][namespace]?.[key]
  expect(text, `${locale} ${namespace}:${key}`).toBeTypeOf('string')
  return text!
}

describe('P4: the portal and its links say "voi"', () => {
  it('the catalogues and parts only the portal reads have no "tu" word, no "tu" sentence, no "tu" prompt, no mixed label', () => {
    const words = portalWords()
    expect(words.length).toBeGreaterThan(1000)
    for (const [namespace, key, text] of words) {
      expect(text, `${namespace}:${key}`).not.toMatch(TU)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_IN_SENTENCE)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_SENTENCE)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_PROMPT)
      expect(text, `${namespace}:${key}`).not.toMatch(MIXED_LABEL)
    }
  })

  it('the portal\'s own words for shared keys (outside-words.json) say no "tu" sentence or prompt either', () => {
    for (const [namespace, key, text] of outsideWords()) {
      expect(text, `${namespace}:${key}`).not.toMatch(TU)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_IN_SENTENCE)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_SENTENCE)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_PROMPT)
    }
  })

  it('the words the video shows: the products, the return label, the order chat', () => {
    expect(word('it', 'portal-product', 'list.yours')).toBe('I vostri design')
    expect(word('it', 'portal-product', 'list.orderIt')).toBe('Ordinatelo…')
    // One ask, one label: the new design window asks the factory as the order page does.
    expect(word('it', 'portal-product', 'newDesign.ask')).toBe(word('it', 'portal-order-page', 'review.send'))
    expect(word('it', 'shipping-delivery', 'link.title')).toBe('Il vostro reso {number}')
    expect(word('it', 'record-thread-partner', 'quiet.mine.lineAdded')).toBe('Avete aggiunto una riga')
  })

  it('a shared key keeps the office\'s "tu" and gives the portal "voi" (the chat\'s delete, the files\' lock)', () => {
    const doneMe = doneKeyOf('ME')
    expect(catalogueFor('it', 'chat-panel', 'office')[doneMe]).toBe('Eliminato per te.')
    expect(catalogueFor('it', 'chat-panel', 'outside')[doneMe]).toBe('Eliminato per voi.')
    expect(catalogueFor('it', 'chat-panel', 'outside')['row.you']).toBe('Voi')
    expect(catalogueFor('it', 'record-files', 'office')['priced.locked']).toBe('Documento con prezzi — non puoi aprirlo')
    expect(catalogueFor('it', 'record-files', 'outside')['priced.locked']).toBe('Documento con prezzi — non potete aprirlo')
    expect(catalogueFor('it', 'lines-grid', 'outside')['row.lastLine']).not.toMatch(TU_SENTENCE)
    for (const locale of LOCALES) expect(catalogueFor(locale, 'chat-panel', 'outside')[doneMe], locale).toBe(locale === 'it' ? 'Eliminato per voi.' : CATALOGUE.en['chat-panel']?.[doneMe])
  })

  it('the portal\'s thread reads its delete words as its reader does (not the bare shared catalogue)', () => {
    const source = readFileSync(new URL('../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(source).toMatch(/catalogueFor\(locale, 'chat-panel', reader\)/)
    expect(source).not.toMatch(/messagesFor\(locale, \['chat-panel'\]\)/)
  })
})

// ---- FR-3 (fix round 2026-12-21, R1 IT group A + found 5) ------------------------------------------------------------------------
/**
 * The shared orders sheet (lib/orders-sheet) is no portal-only catalogue, so this guard did not read it — yet the portal's Orders page
 * shows its parts and some office.* words, and 7 sentences said "tu" there. Now it is read as the portal reads it (the outside reader:
 * outside-words.json over orders-sheet.json): every `part.*` word but the office's own, and the office.* words the portal's page draws.
 * A part.* word that only the office shows today is read too: it reaches customers the day the portal shows it (R1 found 5).
 */
const SHEET_OFFICE_PARTS = new Set(['part.newRow.customer' /* the office's N row: "Pick a customer…" (SheetCells, kind office) */, 'part.lock.office' /* OrdersSheet `part.lock.${kind}` */])
/** The office.* words of the shared sheet the portal's Orders page draws: New row and the Customise window (OrdersPage tsheet, SheetCells prefsLabel). */
const SHEET_PORTAL_OFFICE = ['office.newRow', 'office.customise.open', 'office.customise.title', 'office.customise.hint', 'office.customise.act'] as const

function portalSheetWords(): Array<[string, string]> {
  const sheet = catalogueFor('it', 'orders-sheet', 'outside')
  const parts = Object.entries(sheet).filter(([key]) => key.startsWith('part.') && !SHEET_OFFICE_PARTS.has(key))
  return [...parts, ...SHEET_PORTAL_OFFICE.map((key): [string, string] => [key, sheet[key]!])]
}

describe('FR-3: the shared orders sheet as the portal reads it, and the 10 sentences of group A', () => {
  it('the portal\'s orders-sheet words: no "tu" word, sentence, prompt or mixed label (short buttons keep "tu": #1618)', () => {
    const words = portalSheetWords()
    expect(words.length).toBeGreaterThan(100)
    for (const [key, text] of words) {
      expect(text, `orders-sheet:${key}`).toBeTypeOf('string')
      expect(text, `orders-sheet:${key}`).not.toMatch(TU)
      expect(text, `orders-sheet:${key}`).not.toMatch(TU_IN_SENTENCE)
      expect(text, `orders-sheet:${key}`).not.toMatch(TU_SENTENCE)
      expect(text, `orders-sheet:${key}`).not.toMatch(TU_PROMPT)
      expect(text, `orders-sheet:${key}`).not.toMatch(MIXED_LABEL)
    }
  })

  it('the prompt check reads "Inizia" only as the imperative: a "tu" tip fails, "it starts with" passes', () => {
    for (const tu of ['Inizia un nuovo ordine', 'Prima scegli il prodotto', 'L’immagine di A-1: cambiala', 'Scegli un PDF', 'Salvato. Inizia con il primo.']) expect(tu).toMatch(TU_PROMPT)
    for (const voi of ['Scegliete un motivo', 'Iniziate un nuovo ordine', 'L’indirizzo inizia con https://', 'Scrivete un indirizzo web che inizia con http:// o https://, senza spazi.']) expect(voi).not.toMatch(TU_PROMPT)
  })

  it('the 5 portal prompts the first FR-3 commit left say "voi" (edited in place: each catalogue is portal-only); English unchanged', () => {
    const FIVE: ReadonlyArray<readonly [string, string, string, string]> = [
      ['portal-jobs', 'returns.pickReason', 'Scegliete un motivo', 'Pick a reason'],
      ['po-confirm-link', 'file.choose', 'Scegliete un PDF', 'Choose a PDF'],
      ['portal-deliveries', 'packing.other', 'Scegliete un altro file', 'Choose another file'],
      ['portal-samples', 'decide.sign.choose', 'Scegliete una decisione', 'Choose a decision'],
      ['portal-supplier-profile', 'profile.company.websiteHint', 'L’indirizzo inizia con https://', 'It starts with https://'],
    ]
    for (const [namespace, key, it_, en] of FIVE) {
      expect((PORTAL_ONLY as ReadonlyArray<string>).includes(namespace), namespace).toBe(true)
      expect(word('it', namespace, key)).toBe(it_)
      expect(word('en', namespace, key)).toBe(en)
    }
  })

  it('the 3 portal-orders lines say "voi" (edited in place: a portal-only catalogue)', () => {
    expect(word('it', 'portal-orders', 'keys.search')).toBe('Cercate nei vostri ordini')
    expect(word('it', 'portal-orders', 'list.search')).toBe('Cercate nei vostri ordini')
    expect(word('it', 'portal-orders', 'cancel.reasonPick')).toBe('Scegliete un motivo')
  })

  /** The 7 shared keys: the portal's "voi" (outside-words.json), the office's "tu" kept. */
  const SHARED: ReadonlyArray<readonly [string, string, string]> = [
    ['part.newRow.tip', 'Iniziate un nuovo ordine: è una bozza finché non viene inviato', 'Inizia un nuovo ordine: è una bozza finché non viene inviato'],
    ['part.picture.choose', 'L’immagine di {number}: cambiatela', 'L’immagine di {number}: cambiala'],
    ['part.pickProduct', 'Prima scegliete il prodotto', 'Prima scegli il prodotto'],
    ['part.refused.pieces', 'Scrivete il numero di pezzi: un numero intero, 1 o più (va bene anche una somma come =4+2).', 'Scrivi il numero di pezzi: un numero intero, 1 o più (va bene anche una somma come =4+2).'],
    ['part.refused.day', 'Scrivete un giorno, per esempio 2027-01-31 o 31/01/2027.', 'Scrivi un giorno, per esempio 2027-01-31 o 31/01/2027.'],
    ['part.refused.failed', 'Non è stato possibile salvare. Riprovate.', 'Non è stato possibile salvare. Riprova.'],
    ['office.customise.hint', 'Qui scegliete le colonne che volete vedere.', 'Qui scegli le colonne che vuoi vedere.'],
  ]

  it('the 7 shared orders-sheet lines: "voi" in the portal, the office keeps its "tu"; English the same at both doors', () => {
    for (const [key, portal, office] of SHARED) {
      expect(catalogueFor('it', 'orders-sheet', 'outside')[key], key).toBe(portal)
      expect(catalogueFor('it', 'orders-sheet', 'office')[key], key).toBe(office)
      expect(catalogueFor('en', 'orders-sheet', 'outside')[key], key).toBe(CATALOGUE.en['orders-sheet']?.[key])
    }
  })
})

describe('P5: take back = riprendere, withdraw = ritirare', () => {
  /** A sent order goes back to a draft. */
  const TAKE_BACK: ReadonlyArray<readonly [string, string]> = [
    ['portal-order-page', 'band.takeBack'],
    ['portal-order-page', 'request.lines.sent'],
    ['portal-order-page', 'takeBack.done'],
    ['portal-order-page', 'takeBack.failed'],
    ['portal-order-page', 'held.takeBack'],
    ['portal-ordering', 'ordersSheet.takeBack'],
    ['portal-ordering', 'ordersSheet.takeBackAll'],
    ['portal-ordering', 'closed.SENT'],
    ['order-draft', 'review.nothingStops'],
    ['order-draft', 'save.readonly'],
  ]
  /** An order leaves for good (it stays under "Withdrawn"). */
  const WITHDRAW: ReadonlyArray<readonly [string, string]> = [
    ['portal-ordering', 'ordersSheet.withdraw'],
    ['portal-ordering', 'ordersSheet.withdrawOne'],
    ['portal-ordering', 'ordersSheet.withdrawnOne'],
    ['orders-sheet', 'part.act.withdraw'],
  ]

  it('every take-back word says riprendere, in English "take back"', () => {
    for (const [namespace, key] of TAKE_BACK) {
      expect(word('it', namespace, key), `${namespace}:${key}`).toMatch(/ripre[ns]/i)
      expect(word('it', namespace, key), `${namespace}:${key}`).not.toMatch(/ritir/i)
      expect(word('en', namespace, key), `${namespace}:${key}`).toMatch(/\btak(e|en)\b/i)
      expect(word('en', namespace, key), `${namespace}:${key}`).not.toMatch(/withdraw/i)
    }
    expect(word('it', 'portal-ordering', 'ordersSheet.takeBack')).toBe('Riprendetelo')
    expect(word('it', 'portal-ordering', 'ordersSheet.takeBackAll')).toBe('Riprendeteli')
  })

  it('every withdraw word says ritirare, in English "withdraw"', () => {
    for (const [namespace, key] of WITHDRAW) {
      expect(word('it', namespace, key), `${namespace}:${key}`).toMatch(/ritir/i)
      expect(word('en', namespace, key), `${namespace}:${key}`).toMatch(/withdr[ae]w/i)
    }
  })
})

describe('P6 and P2: the samples\' fit, the grid\'s Status column', () => {
  it('"Fit" is "Vestibilità" in the portal\'s samples', () => {
    expect(word('it', 'portal-samples', 'kind.FIT')).toBe('Vestibilità')
    expect(word('it', 'portal-samples', 'stage.FIT')).toBe('Vestibilità')
    for (const [namespace, key, text] of portalWords()) expect(text, `${namespace}:${key}`).not.toBe('Fit')
  })

  it('a line\'s words point at "la colonna Stato", never "nello Stato"', () => {
    expect(word('it', 'lines-grid', 'order.refusedStays')).toContain('(nella colonna Stato)')
    expect(word('it', 'lines-grid', 'order.askStays')).toContain('nella colonna Stato.')
    expect(catalogueFor('it', 'lines-grid', 'outside')['order.refusedStays']).toContain('(nella colonna Stato)')
    for (const namespace of ['lines-grid', OUTSIDE_WORDS]) for (const [key, text] of Object.entries(CATALOGUE.it[namespace] ?? {})) expect(text, `${namespace}:${key}`).not.toMatch(/nello Stato\b/)
  })
})

describe('the lines of an order, as a customer reads them', () => {
  /** A phrase that speaks to one friend. One word alone on a button ("Cerca", "Scarica") is the same everywhere. */
  const TU =
    /\b(usa|torna|scegli|sceglilo|sceglin[eo]|scrivi|scrivilo|apri|chiudi|premi|aggiungi|carica|invia|riprova|controlla|metti|togli|(?<!si )salva|scarica|manda|chiedi|tieni|trascina|incolla|puoi|vuoi|devi|tuo|tua|tuoi|tue)\b/i
  /** Only the office reads these. */
  const OFFICE = /^(bar\.confirmAll|foot\.(others|office|colours|sent)|order\.newFromList|keep\.|changes\.reviewSave|notes\.how)/

  it('"voi" in every phrase of the grid, its product cell and its files', () => {
    const wrong = ['lines-grid', 'product-cell', 'files-cell'].flatMap((namespace) =>
      Object.entries(catalogueFor('it', namespace, 'outside')).flatMap(([key, text]) => (text.trim().split(/\s+/).filter((part) => /\p{L}/u.test(part)).length > 1 && TU.test(text) && !OFFICE.test(key) ? [`${namespace}:${key} ${text}`] : [])),
    )
    expect(wrong).toEqual([])
  })
})

/**
 * The shared lists (the grid's parts, the files, the chat, the filters …) hold hundreds of words that only the office says. Which of them reach the
 * portal is read from its programs: every file that app/(portal) and app/(links) bring, now or later, and the keys those files name near the list.
 */
describe('the shared lists, as far as the programs of the portal and its links name their words', () => {
  const SRC = join(import.meta.dirname, '../..')
  const SHARED = [
    'agreed-prices', 'alone', 'boardview-kit', 'box-receipt', 'calendar-kit', 'change-log', 'chat-bridge', 'chat-groups', 'chat-panel', 'chat-search', 'department', 'ds-words', 'file-asks', 'files-cell',
    'lines-grid', 'list-filters', 'lists', 'order-draft', 'order-lines', 'order-message', 'order-waits', 'photo-kit', 'portal-waiting', 'product-cell', 'record-files', 'record-frame', 'record-overview',
    'record-picture', 'record-thread', 'record-thread-attach', 'record-thread-card', 'record-thread-composer', 'record-thread-feed', 'record-thread-files', 'record-thread-files-view', 'record-thread-head',
    'record-thread-popups', 'request-compose', 'returns-grid', 'safety-reports', 'scroll-hint', 'shell', 'typed-cell', 'undo', 'window-shell',
  ]
  /** The office's own half of a shared list, what only its desk does, and one sentence about the link ("Mostra": it shows). */
  const OFFICE = /(^|\.)office(\.|$)|Office$|^lines-grid:foot\.others|^shell:links\.state\.valid\.body$/
  const TU_WORD = /\b(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|vuoi|devi|stai)\b/i
  const COMMAND =
    /(?:^|[.;:,]\s+|[—·]\s+|\b(?:e|o|poi|oppure|prima)\s+)(aggiungi|apri|aspetta|carica|chiedi|chiudi|continua|controlla|correggi|esporta|guarda|incolla|inizia(?= a )|leggi|manda|metti|mostra|premi|prova|rimuovi|risolvi|riapri|riprova|salva|scarica|scrivi|seleziona|spunta|tieni|togli|torna|trascina|usa)(l[oaie]|ne)?\b/i
  const PROMPT = /\b(scegli(l[oaie]|ne)?|cambiala)\b/i
  const isSentence = (text: string): boolean => /[.!?]\s*$/.test(text) && !text.endsWith('…')

  const fileOf = (from: string, path: string): string | null =>
    ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => join(dirname(from), path) + end).find((file) => /\.tsx?$/.test(file) && existsSync(file) && statSync(file).isFile()) ?? null
  const programs = new Map<string, { readonly text: string; readonly imports: readonly string[] }>()
  const bring = (file: string): void => {
    if (programs.has(file) || /(fixtures|design-data|demo|\.test)\.tsx?$/.test(file)) return
    const text = readFileSync(file, 'utf8')
    const code = text.replace(/^\s*import\s+type\b.*$/gm, '')
    const imports = [...code.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g)].flatMap((hit) => fileOf(file, hit[1]!) ?? [])
    programs.set(file, { text, imports })
    for (const next of imports) bring(next)
  }
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) entry.isDirectory() ? walk(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && bring(join(dir, entry.name))
  }

  it('no sentence, tip or reason says "tu" to them', () => {
    for (const group of ['(portal)', '(links)']) walk(join(SRC, 'app', group))
    expect(programs.size).toBeGreaterThan(800)
    const wrong: string[] = []
    let read = 0
    for (const namespace of SHARED) {
      const names = new RegExp(`['"\`]${namespace}['"\`:]`)
      const near = new Set([...programs].filter(([, program]) => names.test(program.text)).map(([file]) => file))
      for (const file of [...near]) if (new RegExp(`const \\w+ = '${namespace}'`).test(programs.get(file)!.text)) for (const [other, program] of programs) if (program.imports.includes(file)) near.add(other)
      for (const file of [...near]) for (const next of programs.get(file)!.imports) near.add(next)
      const said = [...near].flatMap((file) => programs.get(file)?.text ?? [])
      const keys = new Set(said.flatMap((text) => [...text.matchAll(/['"`]([\w:.-]+)['"`]/g)].map((hit) => hit[1]!.replace(/^[\w-]+:/, ''))))
      const starts = [...new Set(said.flatMap((text) => [...text.matchAll(/`([\w:.-]*\.)\$\{/g)].map((hit) => hit[1]!.replace(/^[\w-]+:/, ''))))].filter((start) => start.length > 3)
      for (const [key, text] of Object.entries(catalogueFor('it', namespace, 'outside'))) {
        const plain = key.replace(/_(one|other)$/, '')
        if (OFFICE.test(plain) || OFFICE.test(`${namespace}:${plain}`) || !(keys.has(plain) || starts.some((start) => plain.startsWith(start)))) continue
        read += 1
        if (TU_WORD.test(text) || PROMPT.test(text) || (isSentence(text) && COMMAND.test(text))) wrong.push(`${namespace}:${key} ${text}`)
      }
    }
    expect(read).toBeGreaterThan(1500)
    expect(wrong).toEqual([])
  })
})

describe('key parity', () => {
  it('every catalogue this voice touches has the same keys in Italian and English', () => {
    const touched = [
      ...PORTAL_ONLY, ...PORTAL_PARTS.map(([namespace]) => namespace), OUTSIDE_WORDS, 'lines-grid', 'order-draft', 'portal-ordering', 'chat-panel',
      'chat-bridge', 'record-files', 'record-thread-card', 'record-thread-files', 'record-thread-files-view', 'record-thread-popups',
    ]
    for (const namespace of touched) expect(Object.keys(CATALOGUE.en[namespace] ?? {}).sort(), namespace).toEqual(Object.keys(CATALOGUE.it[namespace] ?? {}).sort())
  })
})
