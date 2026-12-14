/**
 * StageBar (Outbound visual pass D2) — an entry point of its own (no charts barrel). Import this folder
 * (`@/design-system/charts/stage-bar` in the web).
 */
export { StageBar, type StageBarLinkComponent, type StageBarProps, type StageSegment } from './StageBar'
export { STAGE_BAR_LABELS, type StageBarLabels } from './StageBarLabels'
export {
  bracketLines, defaultTone, flowTabStop, flowView, meterView, moveStage, nextStage, sharePercents, shareTabStop, shareView,
  type FlowNodeState, type FlowNodeView, type MeterMarkerInput, type MeterMarkerView, type MeterView, type SharePartView,
  type ShareView, type StageInput, type StageTone,
} from './stageBarModel'
