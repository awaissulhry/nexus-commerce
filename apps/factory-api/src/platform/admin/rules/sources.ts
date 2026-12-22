import { can, type Permission } from '@nexus/factory-domain/core/permissions'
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
import { NO_POLICY } from '@nexus/factory-domain/sales/returns/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { getSeparation } from '../../../modules/inventory/counts-depth/separation'
import { getLeatherTolerance } from '../../../modules/inventory/hides/tolerance'
import { getRules as stockRules } from '../../../modules/inventory/posting/rules'
import { getRemittanceSettings } from '../../../modules/payables/proposal/remittance'
import { readSettings as attendanceSettings } from '../../../modules/people/attendance/settings'
import { readReviewRule } from '../../../modules/people/efficiency/rule'
import { companySettings as privacySettings } from '../../../modules/people/privacy/privacy'
import { getSettings as planningSettings } from '../../../modules/planning/settings/settings'
import { readLockSettings } from '../../../modules/plant/requests/settings'
import { readSettings as productSettings } from '../../../modules/product/settings/settings'
import { bundleRules } from '../../../modules/production/bundles/site-rules'
import { getCuttingRules } from '../../../modules/production/settings/cutting-rules'
import { getFloorRules } from '../../../modules/production/settings/floor-rules'
import { getRules as floorSubject } from '../../../modules/production/settings/settings'
import { DEFAULT_CADENCE_DAYS } from '../../../modules/purchasing/reminders/chase'
import { getReminderSettings } from '../../../modules/purchasing/reminders/settings'
import { getQualitySettings } from '../../../modules/quality/lab/settings'
import { getRules as qualityRules } from '../../../modules/quality/rules/duties'
import { getCollections } from '../../../modules/receivables/notices/settings'
import { getSalesSettings } from '../../../modules/sales/quotes/settings'
import { getPolicy } from '../../../modules/sales/returns/policy'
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
}

type CompanyRead = (caller: CommandCaller, companyId: string) => Promise<readonly Found[]>
type SiteRead = (caller: CommandCaller, siteId: string, companyId: string) => Promise<readonly Found[]>

/** The rows of one read: which settings row, may the reader change it, and per rule the answer now, the usual one and its field(s). */
const rows = (type: string, mayChange: boolean, found: Partial<Record<RuleId, readonly [now: RuleAnswer, usual: RuleAnswer, ...paths: string[]]>>): Found[] =>
  Object.entries(found).map(([id, [now, usual, ...paths]]) => ({ id: id as RuleId, now, usual, mayChange, trail: { type, paths } }))

/** May the reader change it: the right its page's save asks, for a part whose read does not say so. */
const holdsAt = (caller: CommandCaller, permission: Permission, place: { readonly companyId: string; readonly siteId?: string }): boolean => !!caller.factoryContext && can(actorOf(caller.factoryContext), permission, place)

// ---- a company's rules ------------------------------------------------------------------------------------------------------------------

const quotes: CompanyRead = async (caller, companyId) => {
  const { settings } = await getSalesSettings(caller, { companyId })
  const { inForce, defaults, reminders } = settings
  const may = reminders.canManage
  const nowPct = inForce.marginFloorPct as unknown as string | null | undefined
  const usualPct = defaults.marginFloorPct as unknown as string
  return [
    ...rows('SalesSettings', may, {
      quoteDiscount: [inForce.discountLimitPct, defaults.discountLimitPct, 'discountLimitPct'],
      quoteDays: [inForce.defaultValidityDays, defaults.defaultValidityDays, 'defaultValidityDays'],
      quoteDeposit: [inForce.defaultDepositPct, defaults.defaultDepositPct, 'defaultDepositPct'],
      quoteReminders: [reminders.quoteRemindersEnabled, false, 'quoteRemindersEnabled'],
      fittingReminders: [reminders.fittingRemindersEnabled, false, 'fittingRemindersEnabled'],
    }),
    ...(nowPct == null ? [] : [{ id: 'quoteMargin' as const, now: null, usual: null, mayChange: may, trail: { type: 'SalesSettings', paths: ['marginFloorPct'] }, margin: { nowPct: String(nowPct), usualPct: String(usualPct) } }]),
  ]
}

const returns: CompanyRead = async (caller, companyId) => {
  const { policy } = await getPolicy(caller, { companyId })
  const now = policy.inForce
  return rows('SalesSettings', policy.canManage, {
    returnDays: [now.windowDays, NO_POLICY.windowDays, 'windowDays'],
    returnGoodsDays: [now.goodsDueDays, NO_POLICY.goodsDueDays, 'goodsDueDays'],
    returnFreight: [now.freightPaidBy, NO_POLICY.freightPaidBy, 'freightPaidBy'],
    returnFee: [now.restockingFeePct, NO_POLICY.restockingFeePct, 'restockingFeePct'],
  })
}

const buying: CompanyRead = async (caller, companyId) => {
  const found = await getReminderSettings(caller, { companyId })
  return rows('PurchasingSettings', found.mayChange, {
    supplierReminders: [found.on, false, 'confirmationRemindersEnabled'],
    supplierAnswerHours: [found.timing.confirmByHours, null, 'confirmByHours'],
    supplierReminderDays: [found.timing.cadenceDays, DEFAULT_CADENCE_DAYS, 'reminderCadenceDays', 'cadenceDays'],
  })
}

const paying: CompanyRead = async (caller, companyId) => {
  const found = await getRemittanceSettings(caller, { companyId })
  return rows('PayablesSettings', found.mayChange, { paymentMail: [found.on, false, 'remittanceMailOn'] })
}

const moneyIn: CompanyRead = async (caller, companyId) => {
  const found = await getCollections(caller, { companyId })
  return rows('ReceivablesSettings', found.mayChange, { moneyInMail: [found.paymentNoticeToCustomerOn, false, 'paymentNoticeToCustomerOn'] })
}

const leather: CompanyRead = async (caller, companyId) => {
  const found = await getLeatherTolerance(caller, { companyId })
  return rows('PurchasingSettings', found.mayChange, { leatherMore: [found.percent, AREA_TOLERANCE_PERCENT, 'leatherAreaTolerancePct'] })
}

const quality: CompanyRead = async (caller, companyId) => {
  const found = await qualityRules(caller, { companyId })
  const { duties, results } = found
  return rows('QualitySettings', found.mayChange, {
    whoReleases: [duties.inForce.releaseFourEyes.rule, DEFAULT_RELEASE_RULE, 'releaseFourEyes'],
    whoLetsGo: [duties.inForce.placerMayRelease.value, false, 'placerMayRelease'],
    stopAtFaults: [results.inForce.stopAtRejectNumber.value, false, 'stopAtRejectNumber'],
    checkUndo: [results.inForce.benchUndoSeconds.value, RESULT_LIMITS.benchUndoDefault, 'benchUndoSeconds'],
  })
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
    }),
    ...(adjust.amount === undefined
      ? []
      : [{ id: 'adjustYes' as const, now: null, usual: null, mayChange: found.mayChange, trail: { type: 'InventorySettings', paths: ['adjustmentApprovalAmount'] }, cost: { now: adjust.amount, currency: found.adjustmentApproval.currency } }]),
  ]
}

const separation: CompanyRead = async (caller, companyId) => {
  const found = await getSeparation(caller, { companyId })
  const on = (rule: string) => found.switches.find((entry) => entry.rule === rule)!.inForce.on
  return rows('InventorySettings', found.mayChange, { countYes: [on('COUNTER_NOT_APPROVER'), true, 'counterNotApprover'], receiveYes: [on('RECEIVER_NOT_MATCHER'), true, 'receiverNotMatcher'] })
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
  })
}

const review: CompanyRead = async (caller, companyId) => {
  const found = await readReviewRule(caller, { companyId })
  return rows('PeopleSettings', found.canManage, {
    standardPercent: [found.tolerancePercent, STANDARD_REVIEW.tolerancePercent, 'standardReview.tolerancePercent'],
    standardBundles: [found.minBundles, STANDARD_REVIEW.minBundles, 'standardReview.minBundles'],
  })
}

const figures: CompanyRead = async (caller, companyId) => {
  const { settings } = await privacySettings(caller, companyId)
  return rows('PeopleSettings', holdsAt(caller, PEOPLE_PRIVACY_MANAGE, { companyId }), { smallestGroup: [settings.minimumGroupSize, DEFAULT_MINIMUM_GROUP, 'minimumGroupSize'] })
}

const leatherPapers: CompanyRead = async (caller, companyId) => {
  const { settings } = await getQualitySettings(caller, { companyId })
  return rows('QualitySettings', holdsAt(caller, QUALITY_SETTINGS_MANAGE, { companyId }), { leatherReport: [settings.crViEvidenceRule, settings.default, 'crViEvidenceRule'] })
}

// ---- a site's rules ---------------------------------------------------------------------------------------------------------------------

const floor: SiteRead = async (caller, siteId) => {
  const { checks, canManage } = await getFloorRules(caller, siteId)
  const usual = { ...DEFAULT_FLOOR_CHECKS, ...NEW_SITE_FLOOR_CHECKS }
  return rows('ProductionSettings', canManage, {
    basketsAtPrint: [checks.basketsAtPrint, usual.basketsAtPrint, 'basketsAtPrint'],
    tooMany: [checks.quantityGuard, usual.quantityGuard, 'quantityGuard'],
    stepSkipped: [checks.skippedOperationRule, usual.skippedOperationRule, 'skippedOperationRule'],
    noSkill: [checks.qualificationRule, usual.qualificationRule, 'qualificationRule'],
    scrapLimit: [checks.scrapApprovalLimit, usual.scrapApprovalLimit, 'scrapApprovalLimit'],
  })
}

const bundles: SiteRead = async (caller, siteId, companyId) => {
  const { rules } = await floorSubject(caller, siteId)
  const codes = await bundleRules(caller, siteId)
  return rows('ProductionSettings', holdsAt(caller, PRODUCTION_SETTINGS_MANAGE, { companyId, siteId }), {
    bundleSize: [rules.standardBundleSize, DEFAULT_BUNDLE_SIZE, 'standardBundleSize'],
    bundleCodes: [codes.bundleCodeMode, DEFAULT_FLOOR_CHECKS.bundleCodeMode, 'bundleCodeMode'],
    bundleStuck: [codes.stuckBundleHours, DEFAULT_FLOOR_CHECKS.stuckBundleHours, 'stuckBundleHours'],
  })
}

const cutting: SiteRead = async (caller, siteId) => {
  const { rules, canManage } = await getCuttingRules(caller, siteId)
  const usual = DEFAULT_CUTTING_RULES
  const rest = (value: typeof usual.minimumRemnant) => `${Number(value.area)} ${value.uom}`
  return rows('ProductionSettings', canManage, {
    oneShade: [rules.shadeRule, usual.shadeRule, 'shadeRule'],
    hidePhoto: [rules.hidePhotoRequired, usual.hidePhotoRequired, 'hidePhotoRequired'],
    smallestRest: [rest(rules.minimumRemnant), rest(usual.minimumRemnant), 'minimumRemnant'],
  })
}

const machines: SiteRead = async (caller, siteId) => {
  const found = await readLockSettings(caller, { siteId })
  return rows('PlantSettings', found.canManage, { lockReport: [found.hazardReportOnLock, true, 'hazardReportOnLock'] })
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
  })
}

export const COMPANY_READS: readonly CompanyRead[] = Object.freeze([quotes, returns, buying, paying, moneyIn, leather, quality, products, stock, separation, hours, review, figures, leatherPapers])
export const SITE_READS: readonly SiteRead[] = Object.freeze([floor, bundles, cutting, machines, sending, planning])
