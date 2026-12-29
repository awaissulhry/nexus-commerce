/**
 * The name of a role in the language of who reads it. The server keeps one name for each role; for the roles of the app itself that name is English, and it stood in
 * the Italian pages ("Quality inspector"). A role that somebody made has the name they gave it, in every language. The words are those of Admin › Roles
 * (`admin.json`, held equal by the test); they stand here because a small part (a choice, a tag) says a role's name on nearly every page.
 */
const NAMES = {
  owner: { en: 'Owner', it: 'Titolare' },
  admin: { en: 'Administrator', it: 'Amministratore' },
  finance: { en: 'Finance', it: 'Amministrazione contabile' },
  sales: { en: 'Sales', it: 'Commerciale' },
  planner: { en: 'Planner', it: 'Pianificatore' },
  buyer: { en: 'Buyer', it: 'Acquisti' },
  warehouse: { en: 'Warehouse', it: 'Magazzino' },
  production_manager: { en: 'Production manager', it: 'Responsabile di produzione' },
  quality_inspector: { en: 'Quality inspector', it: 'Ispettore qualità' },
  floor_supervisor: { en: 'Floor supervisor', it: 'Capo reparto' },
  read_only: { en: 'Read-only', it: 'Sola lettura' },
  designer: { en: 'Factory designer', it: 'Designer della fabbrica' },
  operator: { en: 'Operator', it: 'Operatore' },
  cutting_operator: { en: 'Cutting operator', it: 'Tagliatore' },
  floor_inspector: { en: 'Floor inspector', it: 'Collaudatore di reparto' },
  team_leader: { en: 'Team leader', it: 'Capo squadra' },
  maintenance: { en: 'Maintenance', it: 'Manutenzione' },
  technician: { en: 'Maintenance technician', it: 'Manutentore' },
  hr: { en: 'HR', it: 'Risorse umane' },
  safety_officer: { en: 'Safety officer', it: 'Responsabile sicurezza' },
  company_doctor: { en: 'Occupational doctor', it: 'Medico competente' },
  extra_allow_production: { en: 'Allow production', it: 'Consenti produzione' },
  extra_pack_and_send: { en: 'Pack and send', it: 'Imballa e spedisci' },
  extra_print_and_start: { en: 'Print and start the work', it: 'Stampa e avvia il lavoro' },
} as const

type SystemRole = keyof typeof NAMES
export interface NamedRole {
  /** Absent where an answer gives the name alone: the role is found by its kept English name. */
  readonly key?: string | null
  readonly name: string
}

const BY_NAME: ReadonlyMap<string, SystemRole> = new Map((Object.keys(NAMES) as SystemRole[]).map((key) => [NAMES[key].en.toLowerCase(), key]))
const systemOf = ({ key, name }: NamedRole): SystemRole | undefined => (key ? (Object.hasOwn(NAMES, key) ? (key as SystemRole) : undefined) : BY_NAME.get(name.trim().toLowerCase()))

export function roleName(role: NamedRole, locale: string): string {
  const system = systemOf(role)
  return system ? NAMES[system][locale === 'it' ? 'it' : 'en'] : role.name
}

/** Several of them in one text, as the server joins them ("Administrator, Sales"; "Sales · Night shift lead"). */
export const roleNames = (names: string, locale: string): string =>
  names
    .split(/(, | · )/)
    .map((part) => (/^(, | · )$/.test(part) ? part : roleName({ name: part }, locale)))
    .join('')

/** A sentence that the server wrote with a role's kept name in it (whom it tells, or who decides, stands last: "Finance invoice over 500 → Finance"). */
export function saysRole(sentence: string, role: NamedRole | null, locale: string): string {
  const at = role && role.name !== '' ? sentence.lastIndexOf(role.name) : -1
  return role && at >= 0 ? sentence.slice(0, at) + roleName(role, locale) + sentence.slice(at + role.name.length) : sentence
}

/** Who decides a request: a role is called in the reader's language, a person has their name. */
export interface NamedApprover {
  readonly kind: 'ROLE' | 'PERSON'
  readonly name: string
}
export const approverName = (approver: NamedApprover, locale: string): string => (approver.kind === 'ROLE' ? roleName({ name: approver.name }, locale) : approver.name)
export const saysApprover = (sentence: string, approver: NamedApprover, locale: string): string => (approver.kind === 'ROLE' ? saysRole(sentence, { name: approver.name }, locale) : sentence)
