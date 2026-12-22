import { heldGrains, type Grain } from '@nexus/factory-domain/auth/grains/grains'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { COSTING_RATES_MANAGE } from '@nexus/factory-domain/costing/permissions'
import { PEOPLE_ATTENDANCE_SETTINGS } from '@nexus/factory-domain/people/attendance/permissions'
import { PEOPLE_PRIVACY_MANAGE } from '@nexus/factory-domain/people/privacy/permissions'
import { PLANNING_SETTINGS_MANAGE } from '@nexus/factory-domain/planning/settings/permissions'
import { PRODUCTION_SETTINGS_MANAGE } from '@nexus/factory-domain/production/settings/permissions'
import { QUALITY_SETTINGS_MANAGE } from '@nexus/factory-domain/quality/lab/permissions'
import { SHIPPING_SETTINGS_MANAGE } from '@nexus/factory-domain/shipping/permissions'
import { STANDARD_REVIEW } from '@nexus/factory-domain/people/efficiency/rules'
import { DEFAULT_ATTENDANCE_SETTINGS } from '@nexus/factory-domain/people/attendance/rules'
import { DEFAULT_MINIMUM_GROUP } from '@nexus/factory-domain/people/privacy/groups'
import { AREA_TOLERANCE_PERCENT } from '@nexus/factory-domain/inventory/hides/measure'
import type { RuleAnswer, RuleId } from '@nexus/factory-domain/org/rules'
import { DEFAULT_PLANNING_SETTINGS, USUAL_RUN_TIME } from '@nexus/factory-domain/planning/settings/settings'
import { DEFAULT_SIZE_RUN } from '@nexus/factory-domain/planning/lot-sizing/size-run'
import { DEFAULT_EDIT_RULES } from '@nexus/factory-domain/product/lifecycle/rules'
import { DEFAULT_TOLERANCE } from '@nexus/factory-domain/product/settings/rules'
import { DEFAULT_BUNDLE_SIZE } from '@nexus/factory-domain/production/bundles/rules'
import { DEFAULT_CUTTING_RULES } from '@nexus/factory-domain/production/settings/cutting-rules'
import { DEFAULT_FLOOR_CHECKS, NEW_SITE_FLOOR_CHECKS } from '@nexus/factory-domain/production/settings/floor-rules'
import { DEFAULT_RELEASE_RULE } from '@nexus/factory-domain/quality/rules/duties'
import { RESULT_LIMITS } from '@nexus/factory-domain/quality/rules/results'
import { SALES_SETTINGS_MANAGE } from '@nexus/factory-domain/sales/quotes/permissions'
import { MATCH_SETTINGS } from '@nexus/factory-domain/payables/match'
import { NO_POLICY } from '@nexus/factory-domain/sales/returns/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { getSettings as getCostingSettings } from '../../../modules/costing/rates'
import { getSeparation, saveSeparation } from '../../../modules/inventory/counts-depth/separation'
import { getLeatherTolerance, putLeatherTolerance } from '../../../modules/inventory/hides/tolerance'
import { getRules as stockRules, saveLowStockAlerts, savePostingDates } from '../../../modules/inventory/posting/rules'
import { getPayablesSettings, putPayablesSettings } from '../../../modules/payables/settings'
import { getTolerance } from '../../../modules/payments/write-offs/write-offs'
import { getRemittanceSettings, putRemittanceSettings } from '../../../modules/payables/proposal/remittance'
import { readSettings as attendanceSettings, saveSettings as saveAttendance } from '../../../modules/people/attendance/settings'
import { readReviewRule, saveReviewRule } from '../../../modules/people/efficiency/rule'
import { changeSettings as changePrivacy, companySettings as privacySettings } from '../../../modules/people/privacy/privacy'
import { editSettings, getSettings as planningSettings } from '../../../modules/planning/settings/settings'
import { readLockSettings, setLockSettings } from '../../../modules/plant/requests/settings'
import { readSettings as productSettings } from '../../../modules/product/settings/settings'
import { bundleRules, changeBundleRules } from '../../../modules/production/bundles/site-rules'
import { changeCuttingRules, getCuttingRules } from '../../../modules/production/settings/cutting-rules'
import { changeFloorRules, getFloorRules } from '../../../modules/production/settings/floor-rules'
import { changeBundleSize, getRules as floorSubject } from '../../../modules/production/settings/settings'
import { DEFAULT_CADENCE_DAYS, putReminderTiming } from '../../../modules/purchasing/reminders/chase'
import { getReminderSettings, putReminderSwitch } from '../../../modules/purchasing/reminders/settings'
import { getQualitySettings, saveQualitySettings } from '../../../modules/quality/lab/settings'
import { getRules as qualityRules, saveDuties, saveResults } from '../../../modules/quality/rules/duties'
import { getCollections, putCollections } from '../../../modules/receivables/notices/settings'
import { getCutoffs, saveCutoffs } from '../../../modules/sales/change-requests/settings'
import { getSalesSettings, saveReminderSwitches, saveSalesSettings } from '../../../modules/sales/quotes/settings'
import { getPolicy, savePolicy } from '../../../modules/sales/returns/policy'
import { getSettings as shippingSettings } from '../../../modules/shipping/settings/settings'

/**
 * Where each rule of the list is read: its own part's read, the one its page uses. So the list says what the work does, a person finds a
 * rule here only when that read answers them, and an amount hidden there is hidden here. `trail` names where its changes are written in
 * the audit trail (the settings row's fields). A new rule adds its line here, in factory-domain org/rules and on the page's list.
 */

export interface Found {
  readonly id: RuleId
  readonly now: RuleAnswer
  readonly usual: RuleAnswer
  readonly mayChange: boolean
  readonly trail: { readonly type: string; readonly paths: readonly string[] }
  readonly cost?: { readonly now: number | null; readonly currency: string | null }
  readonly margin?: { readonly nowPct: string; readonly usualPct: string }
  readonly price?: { readonly now: number | null; readonly currency: string | null }
  /**
   * Gives the rule one answer with its own part's save (its right, its code, its trail), all else of the row as it is. Null: not from the
   * list, only on its page (the answer comes from the row of every company, or is more than one value).
   */
  readonly save: ((value: RuleAnswer, how: How) => Promise<unknown>) | null
}

/** How a save is made: a fresh code where the part asks one, the words of why, and the key of the press. */
export interface How {
  readonly stepUp: () => void
  readonly reason: string
  readonly key?: string | undefined
}
type SaveField = (field: string, value: never, how: How) => Promise<unknown>

type CompanyRead = (caller: CommandCaller, companyId: string) => Promise<readonly Found[]>
type SiteRead = (caller: CommandCaller, siteId: string, companyId: string) => Promise<readonly Found[]>

/** The rows of one read: which settings row, may the reader change it, per rule the answer now, the usual one and its field(s), and how one field is saved. */
const rows = (type: string, mayChange: boolean, found: Partial<Record<RuleId, readonly [now: RuleAnswer, usual: RuleAnswer, ...paths: string[]]>>, save: SaveField | null = null): Found[] =>
  Object.entries(found).map(([id, [now, usual, ...paths]]) => ({ id: id as RuleId, now, usual, mayChange, trail: { type, paths }, save: save && ((value, how) => save(paths[0]!, value as never, how)) }))

/** May the reader change it: the right its page's save asks, for a part whose read does not say so. */
const holdsAt = (caller: CommandCaller, permission: Permission, place: { readonly companyId: string; readonly siteId?: string }): boolean => !!caller.factoryContext && can(actorOf(caller.factoryContext), permission, place)

/** Does the reader see this kind of money anywhere? */
const sees = (caller: CommandCaller, grain: Grain): boolean => !!caller.factoryContext && heldGrains(actorOf(caller.factoryContext)).has(grain)

// ---- a company's rules ------------------------------------------------------------------------------------------------------------------

const quotes: CompanyRead = async (caller, companyId) => {
  const { settings } = await getSalesSettings(caller, { companyId })
  const { inForce, defaults, reminders, company: own } = settings
  // The save sends the floor back as it is: only for who sees it, as on its page.
  const ownFloor = sees(caller, 'margin') ? (own?.marginFloorPct as unknown as string | null | undefined) : null
  const may = reminders.canManage
  // A read marks the money, the answer leaves it out later: who may not see margins is asked here, so the rule is not there at all for them.
  const nowPct = sees(caller, 'margin') ? (inForce.marginFloorPct as unknown as string | null | undefined) : null
  const usualPct = defaults.marginFloorPct as unknown as string
  return [
    ...rows('SalesSettings', may, {
      quoteDiscount: [inForce.discountLimitPct, defaults.discountLimitPct, 'discountLimitPct'],
      quoteDays: [inForce.defaultValidityDays, defaults.defaultValidityDays, 'defaultValidityDays'],
      quoteDeposit: [inForce.defaultDepositPct, defaults.defaultDepositPct, 'defaultDepositPct'],
    }, own && ownFloor != null ? (field, value, how) => saveSalesSettings(caller, { companyId, marginFloorPct: ownFloor, discountLimitPct: own.discountLimitPct, defaultValidityDays: own.defaultValidityDays, defaultDepositPct: own.defaultDepositPct, version: own.version, [field]: value }, how.key, how.stepUp) : null),
    ...rows('SalesSettings', may, {
      quoteReminders: [reminders.quoteRemindersEnabled, false, 'quoteRemindersEnabled'],
      fittingReminders: [reminders.fittingRemindersEnabled, false, 'fittingRemindersEnabled'],
    }, own ? (field, value, how) => saveReminderSwitches(caller, { companyId, quoteRemindersEnabled: reminders.quoteRemindersEnabled, fittingRemindersEnabled: reminders.fittingRemindersEnabled, version: own.version, [field]: value }, how.key) : null),
    ...(nowPct == null ? [] : [{ id: 'quoteMargin' as const, now: null, usual: null, mayChange: may, trail: { type: 'SalesSettings', paths: ['marginFloorPct'] }, save: null, margin: { nowPct: String(nowPct), usualPct: String(usualPct) } }]),
  ]
}

/** Until when a customer may cancel or change an order from the portal, and what a cancelled order costs them. */
const orders: CompanyRead = async (caller, companyId) => {
  const { inForce, row: own } = await getCutoffs(caller, { companyId })
  const cutoffs = own?.cutoffs
  return rows('SalesSettings', holdsAt(caller, SALES_SETTINGS_MANAGE, { companyId }), {
    cancelUntil: [inForce.cancelCutoffStatus, null, 'cancelCutoffStatus'],
    cancelDays: [inForce.cancelCutoffDays, null, 'cancelCutoffDays'],
    changeUntil: [inForce.changeCutoffStatus, null, 'changeCutoffStatus'],
    cancelFee: [inForce.cancelFeePct, null, 'cancelFeePct'],
  }, own && cutoffs ? (field, value, how) => saveCutoffs(caller, { companyId, version: own.version, ...cutoffs, [field]: value }, how.key, serverClock) : null)
}

const returns: CompanyRead = async (caller, companyId) => {
  const { policy } = await getPolicy(caller, { companyId })
  const now = policy.inForce
  const own = policy.company
  return rows('SalesSettings', policy.canManage, {
    returnDays: [now.windowDays, NO_POLICY.windowDays, 'windowDays'],
    returnGoodsDays: [now.goodsDueDays, NO_POLICY.goodsDueDays, 'goodsDueDays'],
    returnFreight: [now.freightPaidBy, NO_POLICY.freightPaidBy, 'freightPaidBy'],
    returnFee: [now.restockingFeePct, NO_POLICY.restockingFeePct, 'restockingFeePct'],
  }, own ? (field, value, how) => savePolicy(caller, { companyId, windowDays: own.windowDays, goodsDueDays: own.goodsDueDays, freightPaidBy: own.freightPaidBy, restockingFeePct: own.restockingFeePct, conditions: own.conditions, version: own.version, [field]: value }, how.key) : null)
}

const buying: CompanyRead = async (caller, companyId) => {
  const found = await getReminderSettings(caller, { companyId })
  const own = found.company
  return rows('PurchasingSettings', found.mayChange, {
    supplierReminders: [found.on, false, 'confirmationRemindersEnabled'],
    supplierAnswerHours: [found.timing.confirmByHours, null, 'confirmByHours'],
    supplierReminderDays: [found.timing.cadenceDays, DEFAULT_CADENCE_DAYS, 'reminderCadenceDays', 'cadenceDays'],
  }, own ? (field, value, how) =>
    field === 'confirmationRemindersEnabled'
      ? putReminderSwitch(caller, { companyId, on: value, version: own.version }, how.stepUp, how.key)
      : putReminderTiming(caller, { companyId, confirmByHours: own.confirmByHours, reminderCadenceDays: own.reminderCadenceDays, version: own.version, [field]: value }, how.key) : null)
}

const paying: CompanyRead = async (caller, companyId) => {
  const found = await getRemittanceSettings(caller, { companyId })
  return rows('PayablesSettings', found.mayChange, { paymentMail: [found.on, false, 'remittanceMailOn'] }, found.source === 'COMPANY' ? (_field, value, how) => putRemittanceSettings(caller, { companyId, remittanceMailOn: value, version: found.version ?? undefined }, how.stepUp, how.key) : null)
}

const moneyIn: CompanyRead = async (caller, companyId) => {
  const found = await getCollections(caller, { companyId })
  return rows('ReceivablesSettings', found.mayChange, { moneyInMail: [found.paymentNoticeToCustomerOn, false, 'paymentNoticeToCustomerOn'] }, found.source === 'COMPANY' ? (_field, value, how) => putCollections(caller, { companyId, paymentNoticeToCustomerOn: value, version: found.version ?? undefined }, how.stepUp, how.key) : null)
}

/** How much more than the order a supplier's invoice may ask before somebody has to say yes. */
const supplierInvoices: CompanyRead = async (caller, companyId) => {
  const found = await getPayablesSettings(caller, { companyId })
  const { effective, company: own } = found
  const usual = MATCH_SETTINGS
  const saveOf = (field: 'quantityTolerancePct' | 'priceTolerancePct'): SaveField | null => (own && effective.source[field] === 'COMPANY' ? (_field, value, how) => putPayablesSettings(caller, { companyId, version: own.version, [field]: value }, how.key) : null)
  return [
    ...rows('PayablesSettings', found.mayManage, { invoiceQuantity: [effective.quantityTolerancePct, usual.quantityTolerancePct, 'quantityTolerancePct'] }, saveOf('quantityTolerancePct')),
    ...rows('PayablesSettings', found.mayManage, { invoicePrice: [effective.priceTolerancePct, usual.priceTolerancePct, 'priceTolerancePct'] }, saveOf('priceTolerancePct')),
  ]
}

/** The small rest of an invoice that is not asked for. Only shown: Finance keeps it on its own page. For who sees prices. */
const smallRest: CompanyRead = async (caller, companyId) => {
  if (!sees(caller, 'price')) return []
  const { inForce } = await getTolerance(caller, { companyId })
  const currency = await caller.withClient(async (client) => (await client.company.findUnique({ where: { id: companyId }, select: { currency: true } }))?.currency ?? null)
  return [{ id: 'smallRest', now: null, usual: null, mayChange: false, trail: { type: 'ReceivablesSettings', paths: ['writeOffToleranceAmount'] }, save: null, price: { now: inForce.amount as unknown as number | null, currency } }]
}

/** Whether one person may both make and approve a cost. For who sees costs. */
const costs: CompanyRead = async (caller, companyId) => {
  if (!sees(caller, 'cost')) return []
  const found = await getCostingSettings(caller, { companyId })
  return rows('CostingSettings', holdsAt(caller, COSTING_RATES_MANAGE, { companyId }), { costKeeper: [found.company?.oneKeeperAllowed ?? false, false, 'oneKeeperAllowed'] })
}

const leather: CompanyRead = async (caller, companyId) => {
  const found = await getLeatherTolerance(caller, { companyId })
  const own = found.company
  return rows('PurchasingSettings', found.mayChange, { leatherMore: [found.percent, AREA_TOLERANCE_PERCENT, 'leatherAreaTolerancePct'] }, own?.percent != null ? (_field, value, how) => putLeatherTolerance(caller, { companyId, percent: value, version: own.version }, how.key) : null)
}

const quality: CompanyRead = async (caller, companyId) => {
  const found = await qualityRules(caller, { companyId })
  const { duties, results } = found
  const [ownDuties, ownResults] = [duties.own, results.own]
  return [
    ...rows('QualitySettings', found.mayChange, {
      whoReleases: [duties.inForce.releaseFourEyes.rule, DEFAULT_RELEASE_RULE, 'releaseFourEyes'],
      whoLetsGo: [duties.inForce.placerMayRelease.value, false, 'placerMayRelease'],
    }, ownDuties ? (field, value, how) => saveDuties(caller, { companyId, version: found.version, ...ownDuties, [field]: value, reason: how.reason }, { stepUp: how.stepUp, idempotencyKey: how.key }) : null),
    ...rows('QualitySettings', found.mayChange, {
      stopAtFaults: [results.inForce.stopAtRejectNumber.value, false, 'stopAtRejectNumber'],
      checkUndo: [results.inForce.benchUndoSeconds.value, RESULT_LIMITS.benchUndoDefault, 'benchUndoSeconds'],
    }, ownResults ? (field, value, how) => saveResults(caller, { companyId, version: found.version, ...ownResults, [field]: value }, how.key) : null),
  ]
}

const products: CompanyRead = async (caller, companyId) => {
  const found = await productSettings(caller, { companyId })
  const own = found.editRules.filter((entry) => entry.rule !== DEFAULT_EDIT_RULES[entry.state]).length
  return rows('ProductSettings', found.mayChange, {
    // How many states of a product have another rule than the usual one.
    productStates: [own, 0, ...['Concept', 'Development', 'Sampling', 'Approved', 'InProduction', 'PhaseOut', 'Discontinued'].map((state) => `editRule${state}`)],
    materialMore: [found.tolerance.rule, DEFAULT_TOLERANCE.rule, 'consumptionTolerance'],
  })
}

const stock: CompanyRead = async (caller, companyId) => {
  const found = await stockRules(caller, { companyId })
  const adjust = found.adjustmentApproval.inForce as unknown as { readonly amount?: number | null; readonly set: boolean }
  return [
    ...rows('InventorySettings', found.mayChange, {
      backDays: [found.postingDates.inForce.days, null, 'backDatingDays'],
      lowStock: [found.lowStockAlerts.inForce.on, true, 'lowStockAlerts'],
    }, found.version > 0 ? (field, value, how) =>
      field === 'backDatingDays'
        ? savePostingDates(caller, { companyId, version: found.version, backDatingDays: value, reason: how.reason }, { stepUp: how.stepUp, idempotencyKey: how.key })
        : saveLowStockAlerts(caller, { companyId, version: found.version, on: value }, how.key) : null),
    ...(adjust.amount === undefined
      ? []
      : [{ id: 'adjustYes' as const, now: null, usual: null, mayChange: found.mayChange, trail: { type: 'InventorySettings', paths: ['adjustmentApprovalAmount'] }, save: null, cost: { now: adjust.amount, currency: found.adjustmentApproval.currency } }]),
  ]
}

const separation: CompanyRead = async (caller, companyId) => {
  const found = await getSeparation(caller, { companyId })
  const on = (rule: string) => found.switches.find((entry) => entry.rule === rule)!.inForce.on
  return rows('InventorySettings', found.mayChange, { countYes: [on('COUNTER_NOT_APPROVER'), true, 'counterNotApprover'], receiveYes: [on('RECEIVER_NOT_MATCHER'), true, 'receiverNotMatcher'] }, found.version > 0 ? (field, value, how) => saveSeparation(caller, { companyId, version: found.version, [field]: value, reason: how.reason }, { stepUp: how.stepUp, idempotencyKey: how.key }) : null)
}

const hours: CompanyRead = async (caller, companyId) => {
  const now = await attendanceSettings(caller, { companyId })
  const usual = DEFAULT_ATTENDANCE_SETTINGS
  return rows('PeopleSettings', holdsAt(caller, PEOPLE_ATTENDANCE_SETTINGS, { companyId }), {
    earlyIn: [now.earlyClockInFromShiftStart, usual.earlyClockInFromShiftStart, 'earlyClockInFromShiftStart'],
    lateMinutes: [now.lateGraceMinutes, usual.lateGraceMinutes, 'lateGraceMinutes'],
    overtimeSteps: [now.overtimeUnitMinutes, usual.overtimeUnitMinutes, 'overtimeUnitMinutes'],
    roundTimes: [now.roundingMinutes, usual.roundingMinutes, 'roundingMinutes'],
    closeOpenClock: [now.autoClockOutAfterMinutes, usual.autoClockOutAfterMinutes, 'autoClockOutAfterMinutes'],
    fixedBreaks: [now.fixedBreaks, usual.fixedBreaks, 'fixedBreaks'],
  }, now.version === null ? null : (field, value, how) => {
    const { version, earlyClockInFromShiftStart, lateGraceMinutes, overtimeUnitMinutes, roundingMinutes, autoClockOutAfterMinutes, fixedBreaks } = now
    return saveAttendance(caller, { companyId, version, earlyClockInFromShiftStart, lateGraceMinutes, overtimeUnitMinutes, roundingMinutes, autoClockOutAfterMinutes, fixedBreaks, [field]: value } as Parameters<typeof saveAttendance>[1], how.key)
  })
}

const review: CompanyRead = async (caller, companyId) => {
  const found = await readReviewRule(caller, { companyId })
  return rows('PeopleSettings', found.canManage, {
    standardPercent: [found.tolerancePercent, STANDARD_REVIEW.tolerancePercent, 'standardReview.tolerancePercent'],
    standardBundles: [found.minBundles, STANDARD_REVIEW.minBundles, 'standardReview.minBundles'],
  }, found.version === null ? null : (field, value, how) => saveReviewRule(caller, { companyId, version: found.version, tolerancePercent: found.tolerancePercent, minBundles: found.minBundles, [field.split('.')[1]!]: value }, how.key))
}

const figures: CompanyRead = async (caller, companyId) => {
  const { settings } = await privacySettings(caller, companyId)
  return rows('PeopleSettings', holdsAt(caller, PEOPLE_PRIVACY_MANAGE, { companyId }), { smallestGroup: [settings.minimumGroupSize, DEFAULT_MINIMUM_GROUP, 'minimumGroupSize'] }, settings.version == null ? null : (_field, value, how) => changePrivacy(caller, companyId, { minimumGroupSize: value, figureRoleKeys: settings.figureRoleKeys, version: settings.version ?? undefined, reason: how.reason }, { stepUp: how.stepUp, idempotencyKey: how.key }))
}

const leatherPapers: CompanyRead = async (caller, companyId) => {
  const { settings } = await getQualitySettings(caller, { companyId })
  return rows('QualitySettings', holdsAt(caller, QUALITY_SETTINGS_MANAGE, { companyId }), { leatherReport: [settings.crViEvidenceRule, settings.default, 'crViEvidenceRule'] }, settings.source === 'COMPANY' && settings.version != null ? (_field, value, how) => saveQualitySettings(caller, { companyId, crViEvidenceRule: value, version: settings.version!, reason: how.reason }, { stepUp: how.stepUp, idempotencyKey: how.key }) : null)
}

// ---- a site's rules ---------------------------------------------------------------------------------------------------------------------

const floor: SiteRead = async (caller, siteId) => {
  const { checks, canManage, version } = await getFloorRules(caller, siteId)
  const usual = { ...DEFAULT_FLOOR_CHECKS, ...NEW_SITE_FLOOR_CHECKS }
  return rows('ProductionSettings', canManage, {
    basketsAtPrint: [checks.basketsAtPrint, usual.basketsAtPrint, 'basketsAtPrint'],
    tooMany: [checks.quantityGuard, usual.quantityGuard, 'quantityGuard'],
    stepSkipped: [checks.skippedOperationRule, usual.skippedOperationRule, 'skippedOperationRule'],
    noSkill: [checks.qualificationRule, usual.qualificationRule, 'qualificationRule'],
    scrapLimit: [checks.scrapApprovalLimit, usual.scrapApprovalLimit, 'scrapApprovalLimit'],
  }, (field, value, how) => changeFloorRules(caller, siteId, { [field]: value, reason: how.reason, version: version ?? undefined }, how.key))
}

const bundles: SiteRead = async (caller, siteId, companyId) => {
  const { rules } = await floorSubject(caller, siteId)
  const codes = await bundleRules(caller, siteId)
  return rows('ProductionSettings', holdsAt(caller, PRODUCTION_SETTINGS_MANAGE, { companyId, siteId }), {
    bundleSize: [rules.standardBundleSize, DEFAULT_BUNDLE_SIZE, 'standardBundleSize'],
    bundleCodes: [codes.bundleCodeMode, DEFAULT_FLOOR_CHECKS.bundleCodeMode, 'bundleCodeMode'],
    bundleStuck: [codes.stuckBundleHours, DEFAULT_FLOOR_CHECKS.stuckBundleHours, 'stuckBundleHours'],
  }, (field, value, how) =>
    field === 'standardBundleSize'
      ? changeBundleSize(caller, siteId, { standardBundleSize: value, version: codes.version ?? undefined }, how.key)
      : changeBundleRules(caller, siteId, { [field]: value, version: codes.version ?? undefined }, how.key))
}

const cutting: SiteRead = async (caller, siteId) => {
  const { rules, canManage, version } = await getCuttingRules(caller, siteId)
  const usual = DEFAULT_CUTTING_RULES
  const rest = (value: typeof usual.minimumRemnant) => `${Number(value.area)} ${value.uom}`
  return [
    ...rows('ProductionSettings', canManage, {
      oneShade: [rules.shadeRule, usual.shadeRule, 'shadeRule'],
      hidePhoto: [rules.hidePhotoRequired, usual.hidePhotoRequired, 'hidePhotoRequired'],
    }, (field, value, how) => changeCuttingRules(caller, siteId, { [field]: value, reason: how.reason, version: version ?? undefined }, how.key)),
    ...rows('ProductionSettings', canManage, { smallestRest: [rest(rules.minimumRemnant), rest(usual.minimumRemnant), 'minimumRemnant'] }),
  ]
}

const machines: SiteRead = async (caller, siteId) => {
  const found = await readLockSettings(caller, { siteId })
  return rows('PlantSettings', found.canManage, { lockReport: [found.hazardReportOnLock, true, 'hazardReportOnLock'] }, (_field, value, how) => setLockSettings(caller, { siteId, version: found.version, hazardReportOnLock: value }, how.stepUp, how.key))
}

const sending: SiteRead = async (caller, siteId, companyId) => {
  const { settings } = await shippingSettings(caller, siteId)
  return rows('ShippingSettings', holdsAt(caller, SHIPPING_SETTINGS_MANAGE, { companyId, siteId }), { cutOff: [settings?.cutOffTime ?? null, null, 'cutOffTime'], carriedBy: [settings?.defaultTransportBy ?? 'CARRIER', 'CARRIER', 'defaultTransportBy'] })
}

const planning: SiteRead = async (caller, siteId, companyId) => {
  const { settings } = await planningSettings(caller, siteId)
  const usual = DEFAULT_PLANNING_SETTINGS
  return rows('PlanningSettings', holdsAt(caller, PLANNING_SETTINGS_MANAGE, { companyId, siteId }), {
    morningRun: [settings.scheduledRunTime, USUAL_RUN_TIME, 'scheduledRunTime'],
    planWeeks: [settings.horizonWeeks, usual.horizonWeeks, 'horizonWeeks'],
    planDays: [settings.dayBucketWeeks, usual.dayBucketWeeks, 'dayBucketWeeks'],
    planWeekly: [settings.weekBucketWeeks, usual.weekBucketWeeks, 'weekBucketWeeks'],
    planEfficiency: [settings.defaultEfficiencyPct, usual.defaultEfficiencyPct, 'defaultEfficiencyPct'],
    sizeRuns: [settings.sizeRunRule, DEFAULT_SIZE_RUN.sizeRunRule, 'sizeRunRule'],
  }, (field, value, how) => editSettings(caller, siteId, { [field]: value, ...(settings.version ? { version: settings.version } : {}) }, how.key))
}

export const COMPANY_READS: readonly CompanyRead[] = Object.freeze([quotes, orders, returns, buying, paying, moneyIn, supplierInvoices, smallRest, costs, leather, quality, products, stock, separation, hours, review, figures, leatherPapers])
export const SITE_READS: readonly SiteRead[] = Object.freeze([floor, bundles, cutting, machines, sending, planning])
