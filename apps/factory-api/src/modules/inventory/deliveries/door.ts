import type { Uom } from '@nexus/factory-db'
import { ConflictError, DomainError, ForbiddenError, ValidationError, type Issue, inWords } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { doorCode, sameName, type DoorKind } from '@nexus/factory-domain/inventory/deliveries/own'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { newParty } from '@nexus/factory-domain/parties/rules'
import { PRODUCT_MATERIALS_MANAGE } from '@nexus/factory-domain/product/materials/permissions'
import { newMaterialAtTheDoor } from '@nexus/factory-domain/product/materials/rules'
import type { CommandTools } from '../../../core/command'
import { insertParty, mayWrite as mayWriteParty } from '../../parties/store'
import { insertMaterial, mayWrite as mayWriteMaterial } from '../../product/materials/store'
import { actorOf } from '../../../core/context'
import type { Actor } from '@nexus/factory-domain/core/permissions'

/**
 * A supplier and a material made in the press that takes their goods in, from a name (and, for a material, what it is and its unit), by who
 * may make them on their own pages: no new right. The supplier starts as every new one does, a possible supplier: no order goes to it before
 * somebody approves it. A name that is there already is that one, never a second.
 */
export const mayMakeSupplier = (actor: Actor, companyId: string): boolean => mayWriteParty(actor, PARTIES_MANAGE, { id: newId(), companyId })
export const mayMakeMaterial = (actor: Actor, companyId: string): boolean => mayWriteMaterial(actor, PRODUCT_MATERIALS_MANAGE, companyId)

const TURNS = 50

async function freeCode(of: 'party' | 'material', name: string, taken: (code: string) => Promise<boolean>): Promise<string> {
  for (let turn = 1; turn <= TURNS; turn += 1) {
    const code = doorCode(of, name, turn)
    if (!(await taken(code))) return code
  }
  throw new ConflictError('Too many records have a code like this name: give it another name.', 'Troppi record hanno un codice come questo nome: dagli un altro nome.')
}
const refused = (path: string, issues: readonly Issue[]): never => {
  throw new ValidationError(issues[0]!.message, issues.map((issue) => ({ path: `${path}/name`, message: issue.message })))
}

export async function supplierAtTheDoor(tools: CommandTools, companyId: string, name: string): Promise<{ readonly id: string; readonly made: boolean }> {
  const { tx } = tools
  if (!mayMakeSupplier(actorOf(tools.context), companyId)) throw new ForbiddenError('Adding a supplier needs the right to keep companies and people.', 'Per aggiungere un fornitore serve il permesso di gestire aziende e persone.')
  const plain = name.trim().replace(/\s+/g, ' ')
  const like = await tx.party.findMany({
    where: { OR: [{ companyId: null }, { companyId }], AND: [{ OR: [{ legalName: { equals: plain, mode: 'insensitive' } }, { tradeName: { equals: plain, mode: 'insensitive' } }] }] },
    orderBy: { id: 'asc' },
    select: { id: true, legalName: true, tradeName: true, roles: true, status: true },
  })
  const known = like.find((party) => sameName(party.legalName, plain) || sameName(party.tradeName ?? '', plain))
  if (known) {
    // The path says which: the screen has its own words for each.
    const stands = known.status === 'BLOCKED' ? ['BLOCKED', 'is blocked'] : known.status === 'ARCHIVED' ? ['ARCHIVED', 'is archived'] : known.roles.includes('SUPPLIER') ? null : ['NO_SUPPLIER', 'is not a supplier yet: add that on its page']
    if (stands) {
      const itIs = stands[0] === 'BLOCKED' ? 'è bloccato' : stands[0] === 'ARCHIVED' ? 'è archiviato' : 'non è ancora un fornitore: aggiungilo nella sua pagina'
      const who = known.tradeName ?? known.legalName
      throw new DomainError('conflict', `${who} ${stands[1]}.`, [{ path: `body/newSupplier/${stands[0]}`, ...inWords(stands[1]!, itIs) }], { en: `${who} ${stands[1]}.`, it: `${who} ${itIs}.` })
    }
    return { id: known.id, made: false }
  }
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { country: true, locale: true } })
  const code = await freeCode('party', plain, async (tried) => (await tx.party.findFirst({ where: { code: tried }, select: { id: true } })) !== null)
  const outcome = newParty({ code, legalName: plain, roles: ['SUPPLIER'], country: company.country, language: company.locale })
  if (!outcome.ok) return refused('body/newSupplier', outcome.issues)
  const id = await insertParty(tools, { id: newId(), companyId, status: 'PROSPECT', fields: outcome.party, identity: null, addresses: [], contacts: [] }, PARTIES_MANAGE)
  return { id, made: true }
}

export interface DoorMaterial {
  readonly name: string
  readonly kind: DoorKind
  readonly uom: Uom
}
export async function materialAtTheDoor(tools: CommandTools, companyId: string, thing: DoorMaterial, supplierId: string, path: string): Promise<{ readonly id: string; readonly made: boolean }> {
  const { tx } = tools
  if (!mayMakeMaterial(actorOf(tools.context), companyId)) throw new ForbiddenError('Adding a material needs the right to keep materials.', 'Per aggiungere un materiale serve il permesso di gestire i materiali.')
  const plain = thing.name.trim().replace(/\s+/g, ' ')
  const like = await tx.item.findMany({ where: { OR: [{ companyId: null }, { companyId }], name: { equals: plain, mode: 'insensitive' } }, orderBy: { id: 'asc' }, select: { id: true, name: true, status: true, kind: true, baseUom: true } })
  const same = like.find((item) => item.status === 'ACTIVE' && item.kind === thing.kind && item.baseUom === thing.uom)
  if (same) return { id: same.id, made: false }
  if (like[0]) {
    const stands = like.some((item) => item.kind === 'FINISHED') ? ['PRODUCT', 'is a finished product of ours'] : like.some((item) => item.status === 'ACTIVE') ? ['OTHER', 'is one of our materials already, as something else or in another unit: pick it from the list'] : ['ARCHIVED', 'is in the archive']
    throw new DomainError('conflict', `${like[0].name} ${stands[1]}.`, [{ path: `${path}/newItem/${stands[0]}`, message: stands[1]! }])
  }
  const code = await freeCode('material', plain, async (tried) => (await tx.item.findFirst({ where: { code: tried }, select: { id: true } })) !== null)
  const outcome = newMaterialAtTheDoor({ code, name: plain, kind: thing.kind, baseUom: thing.uom, defaultSupplierId: supplierId })
  if (!outcome.ok) return refused(`${path}/newItem`, outcome.issues)
  return { id: await insertMaterial(tools, { companyId, fields: outcome.material, standardCost: null, currency: 'EUR', colours: [] }, PRODUCT_MATERIALS_MANAGE), made: true }
}
