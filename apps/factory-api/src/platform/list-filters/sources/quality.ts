import { QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { CAPA_FILTERS, COMPLAINT_FILTERS, HOLD_FILTERS, INSPECTION_FILTERS, NCR_FILTERS, PLAN_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import { QUALITY_CAPA_VIEW } from '@nexus/factory-domain/quality/capa/permissions'
import { QUALITY_COMPLAINTS_VIEW } from '@nexus/factory-domain/quality/complaints/permissions'
import { QUALITY_HOLDS_VIEW } from '@nexus/factory-domain/quality/holds/permissions'
import { QUALITY_NCR_VIEW } from '@nexus/factory-domain/quality/ncr/permissions'
import { QUALITY_PLANS_VIEW } from '@nexus/factory-domain/quality/plans/permissions'
import { officeOf as capaDoor } from '../../../modules/quality/capa/access'
import { capasSay } from '../../../modules/quality/capa/reads'
import { officeOf as complaintsDoor } from '../../../modules/quality/complaints/access'
import { complaintScope, complaintsSay } from '../../../modules/quality/complaints/bar'
import { officeOf as inspectionsDoor } from '../../../modules/quality/final/access'
import { heldCustomers, holdsSay } from '../../../modules/quality/holds/bar'
import { officeOf as holdsDoor } from '../../../modules/quality/holds/holds'
import { assignedInspectors, inspectedLots, inspectedSites, inspectedWorkOrders } from '../../../modules/quality/inspections-bar'
import { ncrCustomers, ncrsSay } from '../../../modules/quality/ncr/bar'
import { officeOf as ncrDoor } from '../../../modules/quality/ncr/ncr'
import { planOwners } from '../../../modules/quality/plans/bar'
import { officeOf as plansDoor } from '../../../modules/quality/plans/store'
import { filterSource, orderChoices, partyChoices, peopleOf, reasonChoices, rowChoices, siteChoices, styleChoices, withWords, workOrderChoices, type ChoicesRead, type FilterSource } from '../source'

type IdsOf = (caller: Parameters<ChoicesRead>[0]) => Promise<readonly string[]>
/** Choices of rows read in code (their wall needs more than a where): the ids they name first, then the choices among those. */
const among =
  (idsOf: IdsOf, choices: (ids: string[]) => ChoicesRead): ChoicesRead =>
  async (caller, ask) =>
    choices([...(await idsOf(caller))])(caller, ask)
const partiesAmong = (idsOf: IdsOf, shown?: 'shown'): ChoicesRead => among(idsOf, (ids) => partyChoices(() => ({ id: { in: ids } }), shown))
const stylesAmong = (idsOf: IdsOf): ChoicesRead => among(idsOf, (ids) => styleChoices(() => ({ id: { in: ids } })))
const sitesOf = (idsOf: IdsOf): ChoicesRead => among(idsOf, (ids) => siteChoices(() => ({ id: { in: ids } })))
/** Defects of the library, by code and name in the reader's language. */
const defectsAmong = (idsOf: IdsOf): ChoicesRead =>
  rowChoices(async (caller) => {
    const defects = await caller.db.defectCode.findMany({ where: { id: { in: [...(await idsOf(caller))] } }, select: { id: true, code: true, labelIt: true, labelEn: true } })
    return defects.map((defect) => ({ value: defect.id, label: `${defect.code} · ${defect.labelEn || defect.labelIt}`, names: { en: `${defect.code} · ${defect.labelEn || defect.labelIt}`, it: `${defect.code} · ${defect.labelIt || defect.labelEn}` } }))
  })

/** N33 — the choices of the filter bars of the quality pages, each through the list's own door and wall. */
export const QUALITY_FILTERS: readonly FilterSource[] = [
  // Inspections: the three kinds of rows, each behind its own right; a bench inspector is never named (nor in the list).
  filterSource(INSPECTION_FILTERS, inspectionsDoor, QUALITY_INSPECTIONS_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: inspectedWorkOrders(actor) } })),
    workOrder: workOrderChoices(inspectedWorkOrders),
    product: styleChoices((actor) => ({ workOrders: { some: inspectedWorkOrders(actor) } })),
    supplier: partyChoices((actor) => ({ lots: { some: inspectedLots(actor) } }), 'shown'),
    inspector: withWords(
      [
        { value: 'none', label: 'Not assigned', names: { en: 'Not assigned', it: 'Non assegnata' } },
        { value: 'bench', label: 'A bench inspector', names: { en: 'A bench inspector', it: 'Un ispettore al banco' } },
      ],
      peopleOf(({ db, actor }) => assignedInspectors(db, actor)),
    ),
    site: sitesOf(({ db, actor }) => inspectedSites(db, actor)),
  }),
  filterSource(HOLD_FILTERS, holdsDoor, QUALITY_HOLDS_VIEW, {
    customer: partiesAmong(({ db, actor }) => heldCustomers(db, actor)),
    reason: reasonChoices('HOLD', ({ db, actor }) => holdsSay(db, actor, 'reasonCode')),
    owner: peopleOf(({ db, actor }) => holdsSay(db, actor, 'ownerId')),
    site: sitesOf(({ db, actor }) => holdsSay(db, actor, 'siteId')),
  }),
  filterSource(NCR_FILTERS, ncrDoor, QUALITY_NCR_VIEW, {
    customer: partiesAmong(({ db, actor }) => ncrCustomers(db, actor)),
    supplier: partiesAmong(({ db, actor }) => ncrsSay(db, actor, 'supplierId'), 'shown'),
    product: stylesAmong(({ db, actor }) => ncrsSay(db, actor, 'styleId')),
    defect: defectsAmong(({ db, actor }) => ncrsSay(db, actor, 'defectCodeId')),
    owner: peopleOf(({ db, actor }) => ncrsSay(db, actor, 'ownerId')),
    site: sitesOf(({ db, actor }) => ncrsSay(db, actor, 'siteId')),
  }),
  filterSource(CAPA_FILTERS, capaDoor, QUALITY_CAPA_VIEW, {
    customer: partiesAmong(({ db, actor }) => capasSay(db, actor, 'customerId')),
    owner: peopleOf(({ db, actor }) => capasSay(db, actor, 'ownerId')),
  }),
  filterSource(COMPLAINT_FILTERS, complaintsDoor, QUALITY_COMPLAINTS_VIEW, {
    customer: partiesAmong(({ db, actor }) => complaintsSay(db, actor, 'partyId')),
    order: orderChoices((actor) => ({ complaints: { some: complaintScope(actor) } })),
    owner: peopleOf(({ db, actor }) => complaintsSay(db, actor, 'ownerId')),
    product: stylesAmong(({ db, actor }) => complaintsSay(db, actor, 'styleId')),
  }),
  filterSource(PLAN_FILTERS, plansDoor, QUALITY_PLANS_VIEW, {
    owner: withWords([{ value: 'none', label: 'Nobody yet', names: { en: 'Nobody yet', it: 'Ancora nessuno' } }], peopleOf(({ db, actor }) => planOwners(db, actor))),
  }),
]
