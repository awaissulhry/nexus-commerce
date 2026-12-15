import { DEFAULT_DPI, layoutFor } from '@nexus/shared/barcode'
import prisma from '../db.js'

export interface TemplateRow {
  id: string
  badgeText: string
  valueSource: 'productName' | 'color' | 'size' | 'gender' | 'sku' | 'asin' | 'custom'
  customValue: string
  show: boolean
  fontScale: number
  textTransform: 'uppercase' | 'none' | 'capitalize'
  boldValue: boolean
}

export interface TemplateConfig {
  labelSize: { widthMm: number; heightMm: number; preset: string }
  columnSplitPct: number
  paddingMm: number
  showColumnDivider: boolean
  logoUrl: string
  showLogo: boolean
  showSizeBox: boolean
  sizeBoxLabel?: string
  barcodeHeightPct: number
  barcodeWidthPct: number
  showListingTitle: boolean
  listingTitleLines: number
  showCondition: boolean
  condition: string
  fontFamily: string
  badgeFontScale: number
  valueFontScale: number
  labelRadiusMm?: number
  sizeValueScale?: number
  sizeHeaderScale?: number
  fnskuTextScale?: number
  listingTitleScale?: number
  conditionScale?: number
  logoHeightPct?: number
  titleTruncationMode?: 'lines' | 'smart'
  titleFirstWords?: number
  titleLastWords?: number
  sheetCols?: number
  sheetMarginMm?: number
  sheetGapMm?: number
  showCropMarks?: boolean
  /** Printer resolution (plan D2): 203 or 300; an old template without it prints at 203. */
  dpi?: 203 | 300
  /** Plan D1: 'stacked' or the old 'two-column' (an old template without it keeps two columns). */
  layout?: 'two-column' | 'stacked'
  rows: TemplateRow[]
}

/** The template a new one starts from; also what FBA labels (FB-16) print with when no template is the default. */
export const DEFAULT_CONFIG: TemplateConfig = {
  labelSize: { widthMm: 101.6, heightMm: 76.2, preset: '4x3in' },
  columnSplitPct: 38,
  paddingMm: 2,
  showColumnDivider: true,
  logoUrl: '',
  showLogo: true,
  showSizeBox: true,
  sizeBoxLabel: 'SIZE',
  barcodeHeightPct: 32,
  barcodeWidthPct: 100,
  showListingTitle: true,
  listingTitleLines: 2,
  showCondition: true,
  condition: 'New',
  fontFamily: 'Helvetica',
  badgeFontScale: 1.0,
  valueFontScale: 1.0,
  labelRadiusMm: 5,
  sizeValueScale: 1.0,
  sizeHeaderScale: 1.0,
  fnskuTextScale: 1.0,
  listingTitleScale: 1.0,
  conditionScale: 1.0,
  logoHeightPct: 22,
  titleTruncationMode: 'lines' as const,
  titleFirstWords: 5,
  titleLastWords: 4,
  dpi: DEFAULT_DPI,
  rows: [
    { id: '1', badgeText: 'MODEL', valueSource: 'productName', customValue: '', show: true, fontScale: 1.0, textTransform: 'uppercase', boldValue: true },
    { id: '2', badgeText: 'COLOR', valueSource: 'color',       customValue: '', show: true, fontScale: 1.0, textTransform: 'uppercase', boldValue: true },
    { id: '3', badgeText: 'GEN.',  valueSource: 'gender',      customValue: '', show: true, fontScale: 1.0, textTransform: 'uppercase', boldValue: true },
  ],
}

export async function listTemplates() {
  return prisma.fnskuLabelTemplate.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] })
}

export async function createTemplate(name: string, config?: Partial<TemplateConfig>) {
  const merged: TemplateConfig = { ...DEFAULT_CONFIG, ...config }
  // A NEW template names its layout: under 75 mm wide it starts stacked (plan D1), else two columns.
  if (merged.layout !== 'stacked' && merged.layout !== 'two-column') merged.layout = layoutFor(merged.labelSize?.widthMm ?? 101.6)
  return prisma.fnskuLabelTemplate.create({ data: { name, config: merged as any } })
}

export async function updateTemplate(id: string, data: { name?: string; config?: Partial<TemplateConfig>; isDefault?: boolean }) {
  const write = {
    ...(data.name !== undefined && { name: data.name }),
    ...(data.isDefault !== undefined && { isDefault: data.isDefault }),
    ...(data.config !== undefined && { config: data.config as any }),
  }
  // Set default (plan PR 6): the old default loses its star in the same transaction, so there is never none or two.
  if (data.isDefault) {
    return prisma.$transaction(async (tx) => {
      await tx.fnskuLabelTemplate.updateMany({ where: { isDefault: true, NOT: { id } }, data: { isDefault: false } })
      return tx.fnskuLabelTemplate.update({ where: { id }, data: write })
    })
  }
  return prisma.fnskuLabelTemplate.update({ where: { id }, data: write })
}

/** Prisma's "record to update / delete not found". */
export const isMissing = (err: unknown): boolean => (err as { code?: string } | null)?.code === 'P2025'

export async function deleteTemplate(id: string) {
  return prisma.fnskuLabelTemplate.delete({ where: { id } })
}
