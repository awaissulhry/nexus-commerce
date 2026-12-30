/**
 * The app says "tu" to our own people and "voi" to a customer, a supplier and whoever opens a link. A refusal of one house knows who reads it. A few are said
 * by the ground that all of them stand on (a page that is too old, a file, an address, too many requests): they are written once with "tu", and here is what an
 * outsider reads instead. A sentence that calls nobody by name is not here: it is the same for both. Pure; the answer picks (factory-api core/errors.ts), and the
 * page does for the sentences that it says itself (factory-web lib/api/errors.ts).
 */
const VOI: Readonly<Record<string, string>> = Object.freeze({
  // What an answer says by its code.
  'Qualcosa non è arrivato bene: riprova.': 'Qualcosa non è arrivato bene: riprovate.',
  'Così non si può: controlla ciò che hai scritto.': 'Così non si può: controllate ciò che avete scritto.',
  'Prima accedi.': 'Prima accedete.',
  'Non puoi farlo.': 'Non potete farlo.',
  'Nel frattempo qualcosa è cambiato: ricarica la pagina.': 'Nel frattempo qualcosa è cambiato: ricaricate la pagina.',
  'Ora non si può: ricarica la pagina e guarda a che punto è.': 'Ora non si può: ricaricate la pagina e guardate a che punto è.',
  'Ciò che hai mandato è troppo grande.': 'Ciò che avete mandato è troppo grande.',
  'Troppe richieste. Riprova tra poco.': 'Troppe richieste. Riprovate tra poco.',
  'Il server non è ancora pronto: riprova tra poco.': 'Il server non è ancora pronto: riprovate tra poco.',
  'Qualcosa è andato storto da parte nostra. L’abbiamo registrato: riprova.': 'Qualcosa è andato storto da parte nostra. L’abbiamo registrato: riprovate.',
  'La fabbrica è occupata. Riprova tra un momento.': 'La fabbrica è occupata. Riprovate tra un momento.',
  // A page and its save.
  'Qui ci sono degli importi che non puoi vedere: non si salva niente.': 'Qui ci sono degli importi che non potete vedere: non si salva niente.',
  'Il programma ha usato due volte la stessa chiave: ricarica la pagina e riprova.': 'Il programma ha usato due volte la stessa chiave: ricaricate la pagina e riprovate.',
  'Il programma ha mandato una chiave non valida: ricarica la pagina e riprova.': 'Il programma ha mandato una chiave non valida: ricaricate la pagina e riprovate.',
  'Il programma non ha mandato la sua chiave: ricarica la pagina e riprova.': 'Il programma non ha mandato la sua chiave: ricaricate la pagina e riprovate.',
  'La versione non va bene: ricarica la pagina.': 'La versione non va bene: ricaricate la pagina.',
  'L’ora del dispositivo non va bene: controlla il suo orologio.': 'L’ora del dispositivo non va bene: controllate il suo orologio.',
  'Non si sa se è stato fatto: ricarica la pagina e controlla.': 'Non si sa se è stato fatto: ricaricate la pagina e controllate.',
  'La pagina è rimasta aperta troppo a lungo. Ricaricala e riprova.': 'La pagina è rimasta aperta troppo a lungo. Ricaricatela e riprovate.',
  'Hai mandato troppe richieste in un minuto. Riprova tra poco.': 'Avete mandato troppe richieste in un minuto. Riprovate tra poco.',
  'Qui ci sono molte persone insieme: riprova tra un minuto.': 'Qui ci sono molte persone insieme: riprovate tra un minuto.',
  'Adesso controlliamo troppe persone insieme. Riprova tra un minuto: resti nell’app.': 'Adesso controlliamo troppe persone insieme. Riprovate tra un minuto: restate nell’app.',
  // A file.
  'Questo formato qui non si può caricare: scegline un altro.': 'Questo formato qui non si può caricare: sceglietene un altro.',
  'L’impronta del file non va bene: scegli di nuovo il file.': 'L’impronta del file non va bene: scegliete di nuovo il file.',
  'Un file SVG, HTML o di script non si accetta mai (un browser lo eseguirebbe): manda invece un PDF o un PNG.': 'Un file SVG, HTML o di script non si accetta mai (un browser lo eseguirebbe): mandate invece un PDF o un PNG.',
  'Questo file si carica a pezzi: aspetta che finisca.': 'Questo file si carica a pezzi: aspettate che finisca.',
  'Questo caricamento non è più aperto: ricomincia.': 'Questo caricamento non è più aperto: ricominciate.',
  'Questo caricamento è scaduto (dopo sette giorni): ricomincia.': 'Questo caricamento è scaduto (dopo sette giorni): ricominciate.',
  'L’archivio non ha più questo caricamento (è scaduto o annullato): ricomincia.': 'L’archivio non ha più questo caricamento (è scaduto o annullato): ricominciate.',
  'Il file intero non è nell’archivio: non è cambiato niente. Riprova.': 'Il file intero non è nell’archivio: non è cambiato niente. Riprovate.',
  'Disegna almeno una freccia o un cerchio.': 'Disegnate almeno una freccia o un cerchio.',
  'I segni sono troppi da salvare: togline qualcuno.': 'I segni sono troppi da salvare: toglietene qualcuno.',
  'Su un PDF si disegna su una pagina: scegli quale.': 'Su un PDF si disegna su una pagina: scegliete quale.',
  'Un’immagine con i segni diventa una versione nuova: ricarica la pagina e riprova.': 'Un’immagine con i segni diventa una versione nuova: ricaricate la pagina e riprovate.',
  // A sheet that is read (an order, a delivery).
  'Il file non è un testo UTF-8: scegli Windows-1252 (quello che salva Excel su Windows) e riprova.': 'Il file non è un testo UTF-8: scegliete Windows-1252 (quello che salva Excel su Windows) e riprovate.',
  'Il file CSV non va bene: controlla le virgolette ("…") e salvalo di nuovo.': 'Il file CSV non va bene: controllate le virgolette ("…") e salvatelo di nuovo.',
  'Il file non è una cartella di Excel (.xlsx). Salvalo di nuovo da Excel come .xlsx, o come .csv.': 'Il file non è una cartella di Excel (.xlsx). Salvatelo di nuovo da Excel come .xlsx, o come .csv.',
  // An address, a contact, the tax facts of one's own firm.
  'Scegli a che cosa serve l’indirizzo: fatturazione, consegna o altro.': 'Scegliete a che cosa serve l’indirizzo: fatturazione, consegna o altro.',
  'Scegli i tipi di indirizzo dall’elenco.': 'Scegliete i tipi di indirizzo dall’elenco.',
  'Scegli il paese dall’elenco (IT, DE, FR…).': 'Scegliete il paese dall’elenco (IT, DE, FR…).',
  'Scrivi la sigla di una provincia italiana (MI, FI, PI…).': 'Scrivete la sigla di una provincia italiana (MI, FI, PI…).',
  'Scrivi il codice postale: da 1 a 12 lettere, cifre, spazi o trattini.': 'Scrivete il codice postale: da 1 a 12 lettere, cifre, spazi o trattini.',
  'Scrivi un indirizzo e-mail.': 'Scrivete un indirizzo e-mail.',
  'Scegli la lingua dall’elenco (it, en, de…).': 'Scegliete la lingua dall’elenco (it, en, de…).',
  'Scegli la valuta dall’elenco (EUR, USD…).': 'Scegliete la valuta dall’elenco (EUR, USD…).',
  'Scegli il regime fiscale dall’elenco.': 'Scegliete il regime fiscale dall’elenco.',
  'Chi ha la partita IVA è un’azienda italiana: scegli quel regime.': 'Chi ha la partita IVA è un’azienda italiana: scegliete quel regime.',
  'Chi ha il numero IVA è un’azienda UE: scegli quel regime.': 'Chi ha il numero IVA è un’azienda UE: scegliete quel regime.',
  'Scrivi il codice destinatario SDI di 7 caratteri, o 0000000.': 'Scrivete il codice destinatario SDI di 7 caratteri, o 0000000.',
  'Scrivi un indirizzo PEC.': 'Scrivete un indirizzo PEC.',
  // What a field takes (factory-web lib/api/shape-sentence).
  'Scrivi un importo sopra 0.': 'Scrivete un importo sopra 0.',
  'Scegline almeno uno.': 'Sceglietene almeno uno.',
  // A photo's link.
  'Il link di questa foto è scaduto: scrivi al produttore all’indirizzo sulla pagina.': 'Il link di questa foto è scaduto: scrivete al produttore all’indirizzo sulla pagina.',
})

/** The ones with something of the moment inside. */
const VOI_WITH: readonly (readonly [tu: RegExp, voi: string])[] = Object.freeze([
  [/^Questi dati sono cambiati dopo che li hai letti (\(.*)\. Ricarica la pagina e rifai la modifica\.$/, 'Questi dati sono cambiati dopo che li avete letti $1. Ricaricate la pagina e rifate la modifica.'],
  [/^(Il pezzo .* non è ancora arrivato): mandalo, poi finisci\.$/, '$1: mandatelo, poi finite.'],
  [/^(Il file CSV non va bene vicino alla riga \d+): controlla le virgolette \("…"\) e salvalo di nuovo\.$/, '$1: controllate le virgolette ("…") e salvatelo di nuovo.'],
  [/^(Il foglio (?:è più grande di|ha) .*[:.] [Dd]ivid)ilo in fogli più piccoli\.$/, '$1etelo in fogli più piccoli.'],
  [/^([^ :]+): scegli (dei valori|un valore dall’elenco|dall’elenco|un periodo dall’elenco)\.$/, '$1: scegliete $2.'],
])

/** What an outsider reads where our own people read `it`. */
export function saidToOutside(it: string): string {
  const voi = VOI[it]
  if (voi !== undefined) return voi
  for (const [tu, words] of VOI_WITH) if (tu.test(it)) return it.replace(tu, words)
  return it
}
/** Every sentence with "tu" that an outsider hears with "voi" (its test asks that each is still said somewhere). */
export const SAID_WITH_TU: readonly string[] = Object.freeze(Object.keys(VOI))
