/**
 * What a law paper says about itself: kind, number, rule, class, test house, days. Read from its words by plain patterns in five
 * languages; what is not clearly there stays empty, and a person looks at all of it before "Save". Pure.
 */
export type PaperKind = 'CE' | 'EU_DECLARATION' | 'EN_1621' | 'REACH' | 'OTHER'
export interface PaperFacts { kind: PaperKind | null; number: string | null; rule: string | null; level: string | null; givenBy: string | null; from: string | null; until: string | null }

const MONTHS = ['jan|gen|ene|janv', 'feb|fév|fev', 'mar|mär|mrz', 'apr|avr|abr', 'may|mag|mai', 'jun|giu|juin', 'jul|lug|juil', 'aug|ago|aoû|aou', 'sep|set', 'oct|ott|okt', 'nov', 'dec|dic|dez|déc']
const iso = (y: number, m: number, d: number) => { const at = new Date(Date.UTC(y, m - 1, d)); return y > 1990 && y < 2100 && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null }
/** "05/01/2027", "5.1.2027", "2027-01-05", "5 January 2027": the day comes first, as in Europe. */
export function dayIn(text: string): string | null {
  const a = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text), b = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(text), c = /(\d{1,2})(?:st|nd|rd|th|\.|er)?\s+(?:de\s+)?(\p{L}{3,})\.?,?\s+(?:de\s+)?(\d{4})/u.exec(text)
  const found = [a && { at: a.index, day: iso(+a[1], +a[2], +a[3]) }, b && { at: b.index, day: iso(+b[3], +b[2], +b[1]) }, c && { at: c.index, day: iso(+c[3], MONTHS.findIndex((m) => new RegExp(`^(?:${m})`, 'i').test(c[2])) + 1, +c[1]) }].filter((x): x is { at: number; day: string } => !!x && !!x.day)
  return found.sort((x, y) => x.at - y.at)[0]?.day ?? null
}
const after = (text: string, words: RegExp, take: number): string | null => { const m = words.exec(text); return m ? text.slice(m.index + m[0].length, m.index + m[0].length + take) : null }

export function readPaper(text: string): PaperFacts {
  const rule = /\bEN\s?(?:ISO\s?)?(17092|13594|13634|1621|13595|343|20471)(?:\s?[-–]\s?(\d))?(?:\s?:\s?(\d{4}))?/i.exec(text), norm = rule ? `EN ${rule[1]}${rule[2] ? `-${rule[2]}` : ''}${rule[3] ? `:${rule[3]}` : ''}` : null
  const declares = /\b(?:EU|EC|UE|CE)[\s-]+(?:declaration of conformity|dichiarazione di conformit|konformitätserkl|déclaration de conformit|declaración de conformidad)|dichiarazione di conformit[àa]\s+(?:UE|CE)|(?:declaration of conformity|konformitätserklärung|déclaration UE de conformité)/i.test(text)
  const examined = /type[\s-]examination|esame (?:UE |CE )?del tipo|baumusterprüf|examen (?:UE |CE )?de (?:tipo|type)/i.test(text)
  const kind: PaperKind | null = examined ? (rule?.[1] === '1621' ? 'EN_1621' : 'CE') : declares ? 'EU_DECLARATION' : /\bREACH\b|1907\/2006|chrom(?:ium|e)?\s?(?:\(?VI\)?|6)\b|cromo VI/i.test(text) ? 'REACH' : rule?.[1] === '1621' ? 'EN_1621' : rule ? 'CE' : null
  const number = /(?:certificat[eo]?|zertifikat|bescheinigung|attestat(?:o|ion)|report|certificado)[^\n]{0,40}?(?:no|n|nr|num(?:ber|ero|éro)?)\s?[.°º:]{0,2}\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/._]{4,30}[A-Z0-9])/i.exec(text)?.[1] ?? /(?:certificate|certificato|zertifikat)[^\n]{0,30}\n\s*([A-Z0-9]{2,}[-/][A-Z0-9\-/.]{3,30})/i.exec(text)?.[1] ?? null
  const cls = /\b(?:class|classe|klasse|clase)\s*[:.]?\s*["“]?(AAA|AA|A|B|C)\b/.exec(text) ?? /\b(?:CLASS|CLASSE|KLASSE|Class|Classe|Klasse|Clase)\s*[:.]?\s*["“]?(AAA|AA|A|B|C)\b/.exec(text), lvl = /\b(?:level|livello|stufe|niveau|nivel|performance level|livello di prestazione)\s*[:.]?\s*([12])\b/i.exec(text)
  const body = /(?:notified body|organismo notificato|notifizierte stelle|organisme notifié|organismo notificado)[^\d\n]{0,60}?\b(\d{4})\b/i.exec(text), by = after(text, /(?:issued by|rilasciat[oa] da|ausgestellt von|délivré(?:e)? par|expedido por|name of (?:the )?notified body|test house)\s*[:.]?\s*/i, 90)?.split('\n')[0].trim().replace(/[\s,;.]+$/, '') || null
  const until = after(text, /(?:valid (?:until|to|till)|expir(?:y|es|ation)(?: date)?(?: on)?|date of expiry|scadenza|valid[oa] fino al?|gültig bis|valable jusqu[’'a-zà ]*|válido hasta)/i, 50), from = after(text, /(?:date of issue|issue date|issued on|first issue|data di (?:emissione|rilascio)|ausstellungsdatum|ausgestellt am|date d[’']émission|délivré le|fecha de (?:emisión|expedición)|valid from)/i, 50)
  return {
    kind, number, rule: norm, level: kind === 'EN_1621' ? (lvl ? `level ${lvl[1]}` : null) : cls ? cls[1] : lvl ? `level ${lvl[1]}` : null,
    givenBy: by && !dayIn(by) ? [by.length > 60 ? by.slice(0, 60) : by, body && !by.includes(body[1]) ? body[1] : null].filter(Boolean).join(', ') : body ? `Notified body ${body[1]}` : null,
    from: from ? dayIn(from) : null, until: until ? dayIn(until) : null,
  }
}
export const nothingRead = (f: PaperFacts) => Object.values(f).every((v) => v === null)
