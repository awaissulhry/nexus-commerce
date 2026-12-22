import type { NoticeKind } from './notices'

/**
 * A first text for each notice of a company that has none yet, so the window never opens empty: short, plain, and a SAMPLE. Its first line
 * says so in its own language ("Sample. Let your adviser read it …"); the office changes the text, takes that line out when the adviser
 * has read it, or publishes it with the line for a trial. No law office wrote these: they say in plain words what the program keeps and
 * why, and name no fact the company has to check by itself but its own name.
 *
 * Italian and English for every notice; Urdu too for the letter to the workers (a native speaker reads it before it is used).
 */

export const SAMPLE_LINES = Object.freeze({
  it: 'Esempio. Fatelo leggere al vostro consulente prima di usarlo.',
  en: 'Sample. Let your adviser read it before you use it.',
  ur: 'نمونہ۔ استعمال سے پہلے اپنے مشیر کو پڑھوائیں۔',
} as const)

type Bodies = Readonly<Partial<Record<keyof typeof SAMPLE_LINES, readonly string[]>>>

const TEXTS: Readonly<Partial<Record<NoticeKind, Bodies>>> = Object.freeze({
  PORTAL_TERMS: {
    it: [
      'Le regole del portale di {company}',
      '1. Il portale è per le persone invitate da {company}. Il vostro accesso è solo vostro: non datelo a nessun altro.',
      '2. Quello che vedete qui (ordini, modelli, prezzi, documenti) serve al lavoro tra la vostra azienda e {company}. Non mostratelo ad altri senza chiedere.',
      '3. Quello che mandate da qui (un ordine, una modifica, un sì, un messaggio) vale come scritto dalla vostra azienda.',
      '4. Conserviamo il vostro nome, la vostra e-mail di lavoro e quello che fate nel portale, così le due aziende sanno chi ha chiesto che cosa. Ci serve per il contratto tra le nostre aziende (GDPR, art. 6(1)(b) e (f)).',
      '5. Lo conserviamo per il tempo che la legge chiede per i documenti di un ordine. Lo vedono le persone di {company} che seguono i vostri ordini e chi gestisce il programma per noi.',
      '6. Potete chiederci che cosa conserviamo su di voi, farlo correggere, o farlo cancellare quando la legge lo permette. Potete anche scrivere al Garante per la protezione dei dati personali.',
      '7. {company} può mettere in pausa un accesso usato male.',
    ],
    en: [
      'The rules of the portal of {company}',
      '1. The portal is for the people whom {company} invited. Your login is only yours: do not give it to anybody.',
      '2. What you see here (orders, designs, prices, papers) is for the work between your company and {company}. Do not show it to others without asking.',
      '3. What you send from here (an order, a change, a yes, a message) counts as written by your company.',
      '4. We keep your name, your work e-mail and what you do in the portal, so both companies know who asked for what. We need it for the contract between our companies (GDPR art. 6(1)(b) and (f)).',
      '5. We keep it for as long as the law asks for the papers of an order. The people of {company} who look after your orders see it, and whoever runs the program for us.',
      '6. You may ask us what we keep about you, have it corrected, or have it deleted when the law allows it. You may also write to the data protection authority of your country.',
      '7. {company} may pause a login that is misused.',
    ],
  },
  WORKER_FLOOR: {
    it: [
      'Lettera alle persone che lavorano in {company}',
      'Che cosa conserviamo: il vostro nome, il vostro badge o codice, quando iniziate e finite un lavoro sul tablet o sul telefono, e quanti pezzi.',
      'Perché: la legge vuole che si sappia come e da chi è stato fatto un capo di protezione; e per organizzare il lavoro.',
      'Per quanto tempo: quanto la legge chiede per i documenti di un capo di protezione.',
      'Chi lo vede: il vostro capo squadra e l’ufficio, per il loro lavoro.',
      'I vostri diritti: potete vedere che cosa conserviamo su di voi e farlo correggere. Chiedete al capo squadra o all’ufficio. Potete anche scrivere al Garante per la protezione dei dati personali.',
      'La legge: GDPR, art. 13; legge 300/1970, art. 4.',
    ],
    en: [
      'Letter to the people who work at {company}',
      'What we keep: your name, your badge or code, when you start and finish a job on the tablet or the phone, and how many pieces.',
      'Why: the law wants it to be known how, and by whom, a protective garment was made; and to organise the work.',
      'For how long: as long as the law asks for the papers of a protective garment.',
      'Who sees it: your team leader and the office, for their work.',
      'Your rights: you may see what we keep about you and have it corrected. Ask your team leader or the office. You may also write to the data protection authority.',
      'The law: GDPR art. 13; Italian law 300/1970 art. 4.',
    ],
    ur: [
      '{company} میں کام کرنے والوں کے نام خط',
      'ہم کیا رکھتے ہیں: آپ کا نام، آپ کا بیج یا کوڈ، آپ ٹیبلٹ یا فون پر کام کب شروع اور کب ختم کرتے ہیں، اور کتنے پیس۔',
      'کیوں: قانون چاہتا ہے کہ معلوم ہو کہ حفاظتی لباس کیسے اور کس نے بنایا؛ اور کام کو ترتیب دینے کے لیے۔',
      'کتنے عرصے تک: جتنا عرصہ قانون حفاظتی لباس کے کاغذات کے لیے مانگتا ہے۔',
      'کون دیکھتا ہے: آپ کا ٹیم لیڈر اور دفتر، اپنے کام کے لیے۔',
      'آپ کے حقوق: آپ دیکھ سکتے ہیں کہ ہم آپ کے بارے میں کیا رکھتے ہیں اور اسے درست کروا سکتے ہیں۔ اپنے ٹیم لیڈر یا دفتر سے پوچھیں۔ آپ ڈیٹا کے تحفظ کے ادارے کو بھی لکھ سکتے ہیں۔',
      'قانون: GDPR آرٹیکل 13؛ اٹلی کا قانون 300/1970 آرٹیکل 4۔',
    ],
  },
  OFFICE_STAFF: {
    it: [
      'Informativa per chi lavora negli uffici di {company}',
      'Che cosa conserviamo: il tuo nome, la tua e-mail di lavoro, quando accedi e da quale dispositivo, e che cosa cambi nel programma.',
      'Perché: per la sicurezza, e per sapere chi ha fatto che cosa quando un cliente, un controllo o la legge lo chiede.',
      'Per quanto tempo: quanto la legge chiede per i documenti a cui le modifiche appartengono.',
      'Chi lo vede: chi gestisce gli accessi e chi lavora sullo stesso documento.',
      'I tuoi diritti: puoi vedere che cosa conserviamo su di te e farlo correggere. Puoi anche scrivere al Garante per la protezione dei dati personali.',
      'La legge: GDPR, art. 13; legge 300/1970, art. 4.',
    ],
    en: [
      'Notice for the people who work in the offices of {company}',
      'What we keep: your name, your work e-mail, when you sign in and from which device, and what you change in the program.',
      'Why: for security, and to know who did what when a customer, an inspection or the law asks.',
      'For how long: as long as the law asks for the papers that the changes belong to.',
      'Who sees it: who looks after the logins, and who works on the same paper.',
      'Your rights: you may see what we keep about you and have it corrected. You may also write to the data protection authority.',
      'The law: GDPR art. 13; Italian law 300/1970 art. 4.',
    ],
  },
  PRIVACY_PUBLIC: {
    it: [
      'Informativa privacy di {company}',
      'Per chi: clienti, fornitori, visitatori e chi ci scrive.',
      'Che cosa conserviamo: nome, azienda, e-mail, telefono, indirizzo, e quello che ci scrivete. Per un capo su misura anche le misure.',
      'Perché: per rispondervi, fare e spedire quello che ordinate, e fare le fatture (GDPR, art. 6(1)(b) e (c)).',
      'Per quanto tempo: le fatture e i loro documenti quanto chiede la legge; il resto finché serve al nostro lavoro insieme.',
      'Chi lo riceve: il corriere che consegna, il commercialista, e chi gestisce i nostri programmi. Non lo vendiamo.',
      'I vostri diritti: potete vedere che cosa conserviamo su di voi, farlo correggere, o farlo cancellare quando la legge lo permette. Scrivete a {company}. Potete anche scrivere al Garante per la protezione dei dati personali.',
    ],
    en: [
      'Privacy notice of {company}',
      'For whom: customers, suppliers, visitors and everybody who writes to us.',
      'What we keep: name, company, e-mail, phone, address, and what you write to us. For a made-to-measure garment, the measures too.',
      'Why: to answer you, to make and send what you order, and to make the invoices (GDPR art. 6(1)(b) and (c)).',
      'For how long: invoices and their papers as long as the law asks; the rest as long as we need it for our work together.',
      'Who gets it: the carrier who delivers, the accountant, and whoever runs our programs. We do not sell it.',
      'Your rights: you may see what we keep about you, have it corrected, or have it deleted when the law allows it. Write to {company}. You may also write to the data protection authority of your country.',
    ],
  },
})

/** The sample texts of a notice, by language, with the company's name in them; none for a kind that has no sample. */
export function sampleTexts(kind: NoticeKind, company: string): { readonly locale: keyof typeof SAMPLE_LINES; readonly body: string }[] {
  const texts = TEXTS[kind]
  if (!texts) return []
  return (Object.keys(SAMPLE_LINES) as (keyof typeof SAMPLE_LINES)[]).flatMap((locale) => {
    const lines = texts[locale]
    return lines ? [{ locale, body: [SAMPLE_LINES[locale], ...lines].join('\n\n').replaceAll('{company}', company) }] : []
  })
}

const LINES: readonly string[] = Object.values(SAMPLE_LINES)
const firstLine = (body: string): string => body.trimStart().split('\n', 1)[0]!.trim()

/** The text still says in its first line that it is a sample. */
export const isSampleText = (body: string | null | undefined): boolean => typeof body === 'string' && LINES.includes(firstLine(body))

/** The text without that line (any other text comes back as it is). */
export const withoutSampleLine = (body: string): string => (isSampleText(body) ? body.trimStart().slice(body.trimStart().split('\n', 1)[0]!.length).trimStart() : body)
