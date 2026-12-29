import { formatDate } from '../../documents/format'
import { sizeShown } from '../../product/sizes/shown'
import type { PpeCategory } from '../cert-gate/gate'
import { ROLE_WORDS, type OperatorRole } from '../operators/rules'
import { categoryWords, checkSpecOf, type ComplianceGate, type RequirementRow, type Who } from '../requirements/rules'

/**
 * What a check of the compliance gate says, in Italian, out of the FACTS it kept (CheckResult.facts, GateEvent.explanation): the code and its
 * values, never the English sentence. The English one is written where the check is made and stored beside the facts; a row of long ago is read by
 * its code the same way. A code nobody knows gives null: the reader then sees the stored sentence, which is better than none.
 *
 * Every code a check can write stands here (in-italian.vitest.test.ts reads them out of the source).
 */
export type StoredFacts = Readonly<Record<string, unknown>>
/** The same sentence for both readers; a page shows the reader's own (core/errors `Issue.words`). */
export interface InBothWords {
  readonly en: string
  readonly it: string
}
interface Said {
  readonly message: string
  /** What to do; null: nothing. */
  readonly fix: string | null
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : typeof value === 'number' ? String(value) : null)
const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : typeof value === 'string' && value !== '' ? [value] : [])
const day = (value: unknown): string => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? formatDate(value.slice(0, 10), 'it') : '—')
const named = (kind: 'language' | 'region', code: string): string => {
  try {
    return new Intl.DisplayNames(['it'], { type: kind }).of(kind === 'region' ? code.toUpperCase() : code) ?? code
  } catch {
    return code
  }
}
/** "italiano, tedesco e francese"; empty when no language was kept. */
const languages = (facts: StoredFacts): string => {
  const names = (list(facts.languages).length > 0 ? list(facts.languages) : list(facts.language)).map((code) => named('language', code))
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`
}
const inLanguages = (facts: StoredFacts): string => (languages(facts) ? `in ${languages(facts)}` : 'nella lingua richiesta')
const market = (facts: StoredFacts): string => {
  const code = text(facts.market) ?? text(facts.destination)
  return code ? ` per il mercato ${named('region', code)}` : ''
}
const labelName = (facts: StoredFacts): string => (text(facts.label) ? `L’etichetta ${text(facts.label)}` : 'L’etichetta')
const certificateName = (facts: StoredFacts): string => (text(facts.certificate) ? `Il certificato ${text(facts.certificate)}` : 'Il certificato')
/** "il fabbricante", "l’importatore". */
const theRole = (facts: StoredFacts): string => (/^[aeiou]/i.test(roleName(facts)) ? `l’${roleName(facts)}` : `il ${roleName(facts)}`)
const roleName = (facts: StoredFacts): string => ROLE_WORDS[text(facts.role) as OperatorRole]?.it ?? 'operatore economico'

const IN = { certificates: 'Conformità › Certificati', declarations: 'Conformità › Dichiarazioni e istruzioni', labels: 'Conformità › Etichette e marcature', operators: 'Conformità › Regole e mercati › Operatori economici', claims: 'Conformità › Filiera e dichiarazioni ambientali', productLabels: 'Prodotti › Etichette' } as const
const SET_LABEL = `impostane uno sulla versione del modello (${IN.productLabels}).`

/** Why a certificate does not cover the goods (factory-domain cert-gate/gate.ts `reasons[].code`). */
const CERTIFICATE_REASONS: Readonly<Record<string, string>> = {
  no_certificate: 'Nessun certificato copre questo modello: un DPI di categoria II o III ha bisogno di un certificato di esame UE del tipo valido (Reg. (UE) 2016/425)',
  certificate_expired: 'Il certificato è scaduto',
  certificate_not_valid: 'Il certificato non è valido',
  certificate_not_yet_valid: 'Il certificato non è ancora valido',
  colourway_not_covered: 'Il certificato non copre questa variante colore',
  size_not_covered: 'Il certificato non copre questa taglia',
  made_to_measure_not_allowed: 'Il certificato non copre i capi su misura',
  style_not_made_to_measure: 'Il modello non si fa su misura',
  body_measures_not_looked_at: 'Le misure delle taglie coperte sono quelle usuali per uomo e nessuno le ha ancora guardate',
  body_measures_missing: 'Le taglie coperte non hanno le misure del corpo, quindi non si sa quali misure copre il certificato',
  measurement_missing: 'Manca una misura della persona che il certificato chiede',
  measurement_invalid: 'Una misura della persona non si può confrontare con quelle delle taglie',
  measurement_outside: 'Una misura della persona è fuori da quelle che il certificato copre',
}

/** A reason why a certificate does not cover the goods, by its code; null: a code that has no sentence here. */
export const certificateReasonIt = (code: string): string | null => (Object.hasOwn(CERTIFICATE_REASONS, code) ? `${CERTIFICATE_REASONS[code]!}.` : null)

const LABEL_RULES: Readonly<Record<string, string>> = { ceMarking: 'la marcatura CE', classWarnings: 'le avvertenze della classe', gloveMarking: 'la marcatura dei guanti', qrCode: 'il codice QR', contact: 'il contatto GPSR' }
const labelRule = (facts: StoredFacts, code: string): Said => {
  const what = LABEL_RULES[code.slice('label.'.length)] ?? 'una regola delle etichette'
  if (facts.outcome === 'PASS') return { message: `L’etichetta rispetta ${what}.`, fix: null }
  if (facts.outcome === 'NOT_APPLICABLE') return { message: `Qui non serve controllare ${what}.`, fix: null }
  if (facts.outcome === 'WAITING') return { message: `Per ${what} si aspetta ancora un sì da fuori.`, fix: `guarda che cosa si aspetta (${IN.labels} › Controlli).` }
  if (facts.outcome === 'UNKNOWN') return { message: `Manca un dato per controllare ${what}.`, fix: `completa il dato che manca (${IN.labels} › Controlli).` }
  if (facts.outcome === 'FAIL') return { message: `L’etichetta non è giusta per ${what}.`, fix: `correggi l’etichetta (${IN.labels} › Controlli).` }
  return { message: `Una persona deve guardare ${what} sull’etichetta.`, fix: `guarda l’etichetta (${IN.labels} › Controlli).` }
}

const SAYS: Readonly<Record<string, (facts: StoredFacts) => Said>> = {
  'protection.notSaid': () => ({ message: 'Nessuno ha ancora detto se il modello protegge chi lo porta.', fix: 'dillo prima sulla pagina del prodotto.' }),
  'certificate.notRequired': () => ({ message: 'Il modello non ha bisogno di un certificato.', fix: null }),
  'certificate.noCells': () => ({ message: 'Il modello non ha ancora varianti colore o taglie da coprire.', fix: `aggiungi varianti colore e taglie, poi coprile (${IN.certificates}).` }),
  'certificate.missing': (facts) => {
    const cells = list(facts.cells)
    const reasons = list(facts.reasons)
    const why = reasons.map((code) => CERTIFICATE_REASONS[code] ?? 'Il certificato non copre questi capi')
    const uncovered = cells.length > 0 ? `Non coperti: ${cells.join(', ')}.` : null
    return {
      message: [uncovered, ...(why.length > 0 ? [`${[...new Set(why)].join('. ')}.`] : uncovered ? [] : ['Nessun certificato copre questi capi.'])].filter(Boolean).join(' '),
      fix: reasons.includes('made_to_measure_not_allowed') ? `chiedi all’organismo notificato di coprire i capi su misura, poi scrivilo sul certificato (${IN.certificates}).` : `registra o rinnova il certificato e copri questa variante colore e taglia (${IN.certificates}).`,
    }
  },
  'certificate.expiring': (facts) => ({ message: `${certificateName(facts)} copre fino al giorno ${day(facts.validTo)}${text(facts.days) ? ` (mancano ${text(facts.days)} giorni)` : ''}.`, fix: `avvia il rinnovo con l’organismo notificato (${IN.certificates} › Rinnovo).` }),
  'certificate.covered': (facts) => ({ message: `${certificateName(facts)} copre fino al giorno ${day(facts.validTo)}.`, fix: null }),
  'gloveLevels.noCertificate': () => ({ message: 'Nessun certificato copre il guanto, quindi i suoi livelli non sono noti.', fix: `copri prima il guanto con il suo certificato (${IN.certificates}).` }),
  'gloveLevels.missing': (facts) => ({ message: `${certificateName(facts)} non dà nessun livello EN 13594.`, fix: `scrivi i livelli che stanno sul certificato (${IN.certificates} › Livelli di prestazione).` }),
  'gloveLevels.present': (facts) => ({ message: `${certificateName(facts)} dà il livello ${text(facts.marking) ?? '—'}.`, fix: null }),
  'documents.noLanguage': (facts) => ({ message: `Nessuna lingua è richiesta${market(facts)} per questo documento.`, fix: null }),
  'doc.missing': (facts) => ({ message: `La dichiarazione di conformità non è emessa ${inLanguages(facts)}${market(facts)}.`, fix: `emetti la dichiarazione di conformità ${inLanguages(facts)} (${IN.declarations}).` }),
  'doc.present': (facts) => ({ message: `La dichiarazione di conformità è emessa ${inLanguages(facts)}.`, fix: null }),
  'userInfo.missing': (facts) => ({ message: `La nota informativa non è emessa ${inLanguages(facts)}${market(facts)}.`, fix: `emetti la nota informativa ${inLanguages(facts)} (${IN.declarations}).` }),
  'userInfo.present': (facts) => ({ message: `La nota informativa è emessa ${inLanguages(facts)}.`, fix: null }),
  'label.noLanguage': (facts) => ({ message: `Nessuna lingua è richiesta sull’etichetta${market(facts)}.`, fix: null }),
  'label.none': () => ({ message: 'Non è impostato nessun modello di etichetta per il capo.', fix: SET_LABEL }),
  'label.languageMissing': (facts) => ({ message: `${labelName(facts)} non è ${inLanguages(facts)}, e serve${market(facts)}.`, fix: `aggiungi ${languages(facts) || 'la lingua richiesta'} a una nuova versione dell’etichetta (${IN.labels}).` }),
  'label.languages': (facts) => ({ message: `${labelName(facts)} stampa le lingue richieste${market(facts)}.`, fix: null }),
  'phrase.notApproved': (facts) => ({ message: `Una frase dell’etichetta non è approvata ${inLanguages(facts)}.`, fix: `approva la traduzione (Conformità › Regole e mercati › Frasi).` }),
  'label.notChecked': () => ({ message: 'Le regole delle etichette qui non lo controllano.', fix: null }),
  'operator.missing': (facts) => ({ message: `Non è indicato nessun ${roleName(facts)}${market(facts)}.`, fix: `indica ${theRole(facts)} (${IN.operators}).` }),
  'operator.present': (facts) => ({ message: `È indicato ${theRole(facts)}${market(facts)}.`, fix: null }),
  'operator.outsideEu': (facts) => ({ message: `Chi lo fabbrica sta fuori dall’UE (${text(facts.country) ? named('region', text(facts.country)!) : 'Paese non noto'}) e non è indicato nessun fabbricante, importatore o mandatario.`, fix: `indica l’operatore nell’UE (${IN.operators}).` }),
  'operator.maker': (facts) => ({ message: `Il fabbricante sta nell’UE${text(facts.country) ? ` (${named('region', text(facts.country)!)})` : ''}: valgono il suo nome e il suo indirizzo.`, fix: null }),
  'gpsr.noLabel': () => ({ message: 'Non è impostato nessun modello di etichetta, quindi non si stampa nessun contatto GPSR.', fix: `imposta un modello di etichetta con il contatto GPSR (${IN.labels}).` }),
  'gpsr.missing': (facts) => ({ message: `${labelName(facts)} non stampa nessun contatto GPSR.`, fix: 'aggiungi l’indirizzo postale ed elettronico del fabbricante a una nuova versione dell’etichetta.' }),
  'gpsr.present': (facts) => ({ message: `${labelName(facts)} stampa il contatto GPSR.`, fix: null }),
  'market.off': (facts) => ({ message: `Il mercato ${text(facts.market) ? named('region', text(facts.market)!) : ''} è spento: le sue regole aspettano che sia acceso.`.replace('mercato  è', 'mercato è'), fix: null }),
  'market.unknown': (facts) => ({ message: text(facts.destination) ? `Nessun mercato è impostato per ${named('region', text(facts.destination)!)}, oppure il modello non è in vendita lì: le sue lingue si controllano dopo.` : 'Qui non si conosce il mercato: le lingue si controllano dove va la merce.', fix: null }),
  manual: () => ({ message: 'Lo verifica una persona: qui nessun controllo lo calcola.', fix: null }),
  'artwork.noLabel': () => ({ message: 'Non è impostato nessun modello di etichetta, quindi la sua grafica non è nota.', fix: SET_LABEL }),
  'artwork.approved': (facts) => ({ message: facts.pinned === true ? `L’etichetta si stampa con la grafica v${text(facts.versionNo) ?? '—'}, quella delle prime etichette.` : `La grafica v${text(facts.versionNo) ?? '—'} dell’etichetta è approvata.`, fix: null }),
  'artwork.waiting': () => ({ message: 'La grafica dell’etichetta aspetta l’approvazione di una seconda persona.', fix: `una persona diversa dall’autore approva la bozza (${IN.labels} › Grafica e approvazione).` }),
  'artwork.none': () => ({ message: 'L’etichetta non ha nessuna grafica approvata.', fix: `una persona diversa dall’autore approva la bozza (${IN.labels} › Grafica e approvazione).` }),
  'reconciliation.perWorkOrder': () => ({ message: 'Le etichette si contano per ordine di lavoro (stampate = applicate + scartate + rese).', fix: null }),
  'reconciliation.noWorkOrder': () => ({ message: 'L’ordine di lavoro non si trova.', fix: null }),
  'reconciliation.notACell': () => ({ message: 'Non è una taglia dell’ordine di lavoro.', fix: null }),
  'reconciliation.balanced': (facts) => ({ message: `I conti delle etichette tornano: ${counted(facts)}.`, fix: null }),
  'reconciliation.difference': (facts) => ({ message: `I conti delle etichette non tornano${text(facts.difference) ? ` (differenza ${Math.abs(Number(facts.difference))})` : ''}: ${counted(facts)}.`, fix: 'registra in reparto le etichette scartate o rese, oppure ristampa quelle che mancano.' }),
  'claims.none': () => ({ message: 'Nessuna dichiarazione ambientale è usata su questo modello o sulla sua etichetta.', fix: null }),
  'claims.notHolding': (facts) => ({ message: `La dichiarazione ambientale ${text(facts.claim) ?? ''} è ancora usata qui, ma ${facts.state === 'RETIRED' ? 'è stata ritirata' : facts.state === 'DRAFT' ? 'non è approvata' : 'le sue prove non valgono più'}.`.replace('  ', ' '), fix: `approva una sostituta con prove valide, oppure togli la dichiarazione da lì (${IN.claims}).` }),
  'claims.expiring': (facts) => ({ message: `Le prove della dichiarazione ambientale ${text(facts.claim) ?? ''} scadono${text(facts.daysLeft) ? ` tra ${text(facts.daysLeft)} giorni` : ' presto'}.`.replace('  ', ' '), fix: null }),
  'claims.holding': (facts) => ({ message: `Ogni dichiarazione ambientale usata qui è approvata con prove valide${list(facts.claims).length > 0 ? ` (${list(facts.claims).join(', ')})` : ''}.`, fix: null }),
}
const counted = (facts: StoredFacts): string => `stampate ${text(facts.printed) ?? '0'}, applicate ${text(facts.used) ?? '0'}, scartate ${text(facts.spoiled) ?? '0'}, rese ${text(facts.returned) ?? '0'}`

/** The codes that have words here (the label rules by their prefix). */
export const saysCode = (code: string): boolean => Object.hasOwn(SAYS, code) || (code.startsWith('label.') && Object.hasOwn(LABEL_RULES, code.slice('label.'.length)))

/** What a check says in Italian; null: its code is not known here. */
export function checkInItalian(facts: StoredFacts): Said | null {
  const code = text(facts.code)
  if (code === null || !saysCode(code)) return null
  return Object.hasOwn(SAYS, code) ? SAYS[code]!(facts) : labelRule(facts, code)
}

/** A check's sentence and what to do, for both readers (the stored English beside the Italian). */
export function checkInBoth(line: { readonly message: string; readonly fix: string | null; readonly facts: StoredFacts }): { readonly message: InBothWords; readonly fix: InBothWords | null } {
  const it = checkInItalian(line.facts)
  return { message: { en: line.message, it: it?.message ?? line.message }, fix: line.fix === null ? null : { en: line.fix, it: it?.fix ?? line.fix } }
}

const GATE_STOP: Readonly<Record<ComplianceGate, string>> = { WORK_ORDER_RELEASE: 'non può essere rilasciato', LABEL_PRINT: 'non può avere le etichette stampate', FINAL_RELEASE: 'non può avere il rilascio qualità', SHIPMENT: 'non può partire' }
const FEMININE: Readonly<Record<ComplianceGate, string>> = { WORK_ORDER_RELEASE: 'non può essere rilasciata', LABEL_PRINT: 'non può avere le etichette stampate', FINAL_RELEASE: 'non può avere il rilascio qualità', SHIPMENT: 'non può partire' }
const WHO_IT: Readonly<Record<Who, string>> = { COMPLIANCE: 'Conformità', QUALITY: 'Qualità', PRODUCTION: 'Produzione', SALES: 'Vendite' }

export interface StoppedAt {
  readonly gate: ComplianceGate
  /** 'WorkOrder', 'Shipment', else what it is called (a style's code): named as it is. */
  readonly subjectType: string
  readonly subjectNumber: string | null
  readonly marketCode: string | null
  readonly requirement: { readonly code: string; readonly legalReference: string } | null
  readonly facts: StoredFacts
}

/** The whole stop in Italian (gate.ts `explain`): what cannot go on, why, who repairs it and how, the law. Null: its code is not known here. */
export function stopInItalian(stop: StoppedAt): string | null {
  // The market stands once, beside the subject.
  const said = checkInItalian(stop.marketCode ? { ...stop.facts, market: null, destination: null } : stop.facts)
  if (!said) return null
  const shipment = stop.subjectType === 'Shipment'
  const subject = `${shipment ? 'La spedizione' : stop.subjectType === 'WorkOrder' ? 'L’ordine di lavoro' : stop.subjectType}${stop.subjectNumber ? ` ${stop.subjectNumber}` : ''}`
  const goods = [text(stop.facts.colourway), text(stop.facts.size) ? sizeShown(text(stop.facts.size)!) : null].filter(Boolean).join(' ')
  const which = [goods, stop.marketCode ? named('region', stop.marketCode) : ''].filter(Boolean).join(', ')
  const head = `${subject}${which ? ` (${which})` : ''} ${(shipment ? FEMININE : GATE_STOP)[stop.gate]}`
  const why = said.message.replace(/[.\s]+$/u, '')
  const lower = /^(Il|La|Lo|L’|Un|Una|Nessun|Nessuna|Nessuno|Non|Le|I|Chi|Manca|Ogni|Qui|Per|Questo|È) ?/u.test(why) ? why.charAt(0).toLowerCase() + why.slice(1) : why
  if (text(stop.facts.code) === 'protection.notSaid') return `${head}: ${lower}. Lo dice, sulla pagina del prodotto, chi può modificarlo.`
  const who = checkSpecOf(text(stop.facts.check) ?? '')?.who ?? 'COMPLIANCE'
  const law = stop.requirement && stop.requirement.code !== '?' ? ` Requisito ${stop.requirement.code}${stop.requirement.legalReference ? ` (${stop.requirement.legalReference})` : ''}.` : ''
  return `${head}: ${lower}. Chi può risolverlo: ${WHO_IT[who]}.${said.fix ? ` Come: ${said.fix}` : ''}${law}`
}

/** The stop for both readers: the stored English, and Italian out of the facts. */
export const stopInBoth = (stored: string, stop: StoppedAt): InBothWords => ({ en: stored, it: stopInItalian(stop) ?? stored })

/** Why a requirement does not apply (requirements/rules.ts `notApplying`), for both readers. */
export function notApplyingInBoth(why: string, requirement: Pick<RequirementRow, 'status' | 'switchedOn' | 'appliesFrom' | 'appliesUntil' | 'productTypes' | 'ppeCategories' | 'marketCode'>): InBothWords {
  const it = (): string => {
    if (requirement.status !== 'ACTIVE') return 'Archiviato.'
    if (!requirement.switchedOn) return 'Spento.'
    if (requirement.appliesFrom !== null && why.startsWith('Applies from')) return `Vale dal ${day(requirement.appliesFrom)}.`
    if (requirement.appliesUntil !== null && why.startsWith('Applied until')) return `È valso fino al ${day(requirement.appliesUntil)}.`
    if (why === 'For another company.') return 'Vale per un’altra azienda.'
    if (why === 'For another product type.') return 'Vale per un altro tipo di prodotto.'
    if (requirement.marketCode !== null && why.startsWith('Only for market')) return `Vale solo per ${named('region', requirement.marketCode)}.`
    if (requirement.ppeCategories.length > 0 && requirement.ppeCategories.map(categoryWords).join(', ') === why.slice('Only for '.length, -1)) return `Vale solo per ${requirement.ppeCategories.map((category) => CATEGORY_IT[category]).join(', ')}.`
    return why.startsWith('Only for') ? 'Vale solo per altri tipi di prodotto.' : 'Non si applica.'
  }
  return { en: why, it: it() }
}
const CATEGORY_IT: Readonly<Record<PpeCategory, string>> = { NOT_PPE: 'prodotti che non sono DPI', CATEGORY_I: 'DPI di categoria I', CATEGORY_II: 'DPI di categoria II', CATEGORY_III: 'DPI di categoria III' }
