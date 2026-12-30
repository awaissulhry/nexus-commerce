import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * What the server says in Italian to a customer, a supplier or a workshop says "voi", as the pages do (apps/factory-web/src/lib/i18n/portal-voi.vitest.test.ts):
 * the mails to them and the refusals of the portal's own doors. A short button of a mail keeps its one word ("Apri l'ordine").
 */
const API = join(import.meta.dirname, '../..')
const DOMAIN = join(API, '../../../packages/factory-domain/src')
/** The office's half of a portal folder: its people read these. */
const OFFICE = /(^|\/)(office[\w-]*|review|address-check)\.ts$|portal-jobs\/(link|acts)\.ts$|portal-ordering\/artwork\.ts$/

const tsIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? tsIn(join(dir, entry.name)) : entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [join(dir, entry.name)] : []))
const doors = readdirSync(join(API, 'modules'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((entry) => readdirSync(join(API, 'modules', entry.name), { withFileTypes: true }).filter((inner) => inner.isDirectory() && inner.name.startsWith('portal-')).flatMap((inner) => tsIn(join(API, 'modules', entry.name, inner.name))))
const mails = [
  ...tsIn(join(DOMAIN, 'portal/notifications')),
  ...['auth/portal/mail.ts', 'auth/partners/mail.ts', 'links/mail.ts', 'shares/mail.ts', 'purchasing/claims/mail.ts', 'sales/measure-link/mail.ts', 'sales/service/mail.ts', 'shipping/documents/mail.ts', 'shipping/tracking-link/mail.ts'].map((file) => join(DOMAIN, file)),
  ...['sales/quotes/mail.ts', 'sales/fittings/mail.ts', 'sales/inquiries/mail.ts', 'invoicing/presses/mail.ts', 'purchasing/mail.ts'].map((file) => join(API, 'modules', file)),
]

const TU = /(^|[^\wÀ-ú'’])(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|vuoi|devi|stai)(?![\wÀ-ú])/i
const COMMAND =
  /(?:^|[.;:,]\s+|[—·]\s+|(?:^|\s)(?:e|o|poi|oppure|prima)\s+)(aggiungi|apri|aspetta|carica|chiedi|chiudi|controlla|correggi|guarda|indica|inserisci|invia|leggi|manda|premi|rimuovi|rispondi|riapri|riprova|scarica|scegli|scrivi|togli|torna|usa|verifica)(l[oaie]|ne|ci)?(?![\wÀ-ú])/i
const ITALIAN = /(^|\s)(il|lo|la|gli|le|un|una|del|della|di|che|non|per|con|è|sono|al|alla|nel|nella|da|se|più|questo|questa)\s|[a-zà-ú]l’|[Ll]'/

/** The Italian sentences of a program: its strings, without the notes a programmer reads. */
const sentencesOf = (file: string): string[] =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\/|(?<![:'"])\/\/[^\n]*/g, '')
    .split('\n')
    .flatMap((line) => [...line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((hit) => (hit[1] ?? hit[2] ?? hit[3] ?? '').replace(/\\'/g, "'")))
    .filter((text) => ITALIAN.test(text))
const saysTu = (text: string): boolean => TU.test(text) || (/[.!?]$/.test(text) && COMMAND.test(text))

describe('what the server says to a customer or a supplier in Italian', () => {
  it.each([
    ['mails', mails, 60],
    ['doors', doors.filter((file) => !OFFICE.test(file)), 200],
  ])('says "voi" in every sentence: %s', (_name, files, least) => {
    const said = files.flatMap((file) => sentencesOf(file).map((text) => ({ text, at: relative(join(API, '../../..'), file) })))
    expect(said.length).toBeGreaterThan(least)
    // "Your change waits for our check": the change waits, nobody is told to.
    expect(said.filter(({ text }) => saysTu(text) && !text.includes('aspetta la nostra verifica')).map(({ text, at }) => `${at}: ${text}`)).toEqual([])
  })

  it('the search itself sees a "tu", and leaves a "voi" and a short button', () => {
    expect(['Il tuo ruolo non lo permette.', 'La bozza è cambiata: rileggila, poi apri la pagina.', 'Scrivi perché la rifiutate.'].map(saysTu)).toEqual([true, true, true])
    expect(['Il vostro ruolo non lo permette.', 'Scrivete perché la rifiutate.', "Apri l'ordine"].map(saysTu)).toEqual([false, false, false])
  })
})
