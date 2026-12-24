import type { CheckResult } from '../../core/overrides'

/**
 * What stops a product's new version, said as people in a factory say it, in both languages. Only the stops that name no single thing: one about a
 * material, a size or a step keeps its own sentence, which names it. The refusal's own words stay beside it (the history, the log).
 */
const STOP_SAID: Readonly<Record<string, NonNullable<CheckResult['said']>>> = Object.freeze({
  NEEDS_CHANGE_ORDER: {
    en: 'This product is in work. Usually a second person says yes to such a change first. You can go on without: write why.',
    it: 'Questo prodotto è in lavorazione. Di solito prima dice di sì una seconda persona. Puoi andare avanti senza: scrivi perché.',
  },
  PROTECTION_NOT_SAID: { en: 'Nobody said yet if it protects the rider. Say it on the product’s page.', it: 'Nessuno ha ancora detto se protegge chi lo indossa. Dillo sulla pagina del prodotto.' },
  NO_CE_CLASS: { en: 'It has no CE class yet. Compliance chooses it.', it: 'Non ha ancora una classe CE. La sceglie la Conformità.' },
  NO_LINES: { en: 'Its list of materials is empty.', it: 'La sua lista dei materiali è vuota.' },
  NO_ACTIVE_COLOURWAY: { en: 'It has no colour yet.', it: 'Non ha ancora un colore.' },
  SCOPE_EMPTY: { en: 'It has no colour or no size yet.', it: 'Non ha ancora un colore o una taglia.' },
  NO_STEPS: { en: 'Its route has no department.', it: 'Il suo percorso non ha nessun reparto.' },
  NO_LEATHER: { en: 'It protects, and no leather is in its list.', it: 'Protegge, e nella lista non c’è nessuna pelle.' },
  CHANGE_ORDER_NOT_APPROVED: { en: 'Nobody has said yes to this change yet.', it: 'Nessuno ha ancora detto di sì a questa modifica.' },
  CHANGE_ORDER_NOT_EFFECTIVE: { en: 'This change counts only from a later day.', it: 'Questa modifica vale solo da un giorno più avanti.' },
})
export const stopSaid = (code: string): CheckResult['said'] => STOP_SAID[code]
/** A check with its sentence in both languages, where it has one. */
export const withSaid = (check: CheckResult): CheckResult => (check.said || !STOP_SAID[check.code] ? check : { ...check, said: STOP_SAID[check.code] })
