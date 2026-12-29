import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Fields that save themselves when they are left ask the one rule (./field.ts, through ./use-typed-field.tsx). Two ways of doing it by hand write
 * what nobody meant: the field takes over what the server says under the typing hand, or it keeps the old words while the cursor stands in it and,
 * left without a key, writes them back over somebody else's. A guard sees the shape both have: an effect that puts a prop of the server into the text of
 * a field, in a file whose field also writes when it is left.
 */
const SRC = fileURLToPath(new URL('../../', import.meta.url))
const EFFECT = /useEffect\(\s*\(\)\s*=>\s*(?:\{[^}]*?)?\b(set[A-Z]\w*)\(([^;]*?)\)[;\s]*(?:\}[^\[]*)?,\s*\[([^\]]*)\]\s*\)/g

/** By hand, with why. The guard sees the plain shape only; `lib/lines-grid/view/QuickField.tsx` does it with refs and is not seen. */
const BY_HAND: readonly string[] = [
  'areas/admin/audit/search/view/SearchFilters.tsx', // the words of a search: they write nothing
]

/** Drawn anew by a version, still to be looked at one by one. */
const BY_VERSION: readonly string[] = [
  'areas/admin/automation/approval-rules/view/ApprovalRules.tsx',
  'areas/admin/automation/view/AutomationView.tsx',
  'areas/home/alerts/view/AlertsView.tsx',
  'areas/plant/jobs/view/JobsView.tsx',
  'areas/plant/risk/view/MeasureParts.tsx',
  'areas/production/settings/cutting/CuttingRulesView.tsx',
  'areas/production/settings/view/FloorRulesView.tsx',
  'areas/production/settings/view/W2bCards.tsx',
  'areas/products/materials/properties/view/KindPropertiesCard.tsx',
  'areas/products/materials/record/view/MaterialRecordView.tsx',
  'areas/products/operations/depth/view/MachineSettingsTab.tsx',
  'areas/products/operations/record/view/OperationRecordView.tsx',
  'areas/products/sizes/depth/view/GradeRuleDialog.tsx',
  'areas/products/sizes/record/view/ScaleRecordView.tsx',
  'areas/quality/capa/record/view/ActionDrawer.tsx',
  'areas/quality/capa/record/view/ActionsTab.tsx',
  'areas/quality/holds/view/HoldDetailModal.tsx',
  'areas/quality/holds/view/HoldsView.tsx',
  'areas/quality/inspections/view/InspectionsView.tsx',
  'areas/quality/ncr/record/view/ContainmentTab.tsx',
  'areas/quality/ncr/record/view/DispositionTab.tsx',
  'areas/warehouse/locations/record/view/LocationRecordView.tsx',
]

describe('a field that saves itself when it is left', () => {
  const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx')).map((file) => ({ file, text: readFileSync(`${SRC}${file}`, 'utf8') }))

  it('has its words from the one rule, never by an effect of its own', () => {
    expect(files.length).toBeGreaterThan(1500)
    const byHand = files
      .filter(({ text }) => /onBlur=/.test(text))
      .filter(({ text }) =>
        [...text.matchAll(EFFECT)].some(([, setter, , deps]) => {
          const state = setter!.slice(3, 4).toLowerCase() + setter!.slice(4)
          const field = new RegExp(`value=\\{${state}\\}`).test(text) && new RegExp(`onChange=\\{[^\\n]*\\b${setter}\\(`).test(text)
          return field && /^(value|shown|saved|stored|current|read|initial)\b/.test(deps!.trim())
        }),
      )
      .map(({ file }) => file)
    expect(byHand.sort()).toEqual([...BY_HAND].sort())
  })

  it('is used where money, counts and addresses are typed', () => {
    const uses = files.filter(({ text }) => /\buseTypedField\b/.test(text)).map(({ file }) => file)
    for (const file of ['lib/agreed-grid/view/AgreedCells.tsx', 'areas/warehouse/counts/record/view/LinesTab.tsx', 'areas/warehouse/transfers/record/view/LinesTab.tsx', 'areas/purchasing/subcontracting/record/view/OperationsTab.tsx', 'areas/products/styles/bom/depth/view/DepthDialogs.tsx', 'portal/customer/book/view/BookInput.tsx']) expect(uses).toContain(file)
  })

  it('is one field for one record: where the page stays and walks to the next one, it is drawn with that record\'s key', () => {
    const drawn = (file: string, tag: string) => [...files.find((one) => one.file === file)!.text.matchAll(new RegExp(`<${tag}\\b([^>]*)`, 'g'))].map(([, props]) => props!)
    for (const [file, tag, count] of [
      ['areas/quality/defects/view/DefectDrawer.tsx', 'WordsField', 4],
      ['areas/warehouse/counts/record/view/LinesTab.tsx', 'CountField', 1],
      ['areas/warehouse/transfers/record/view/LinesTab.tsx', 'QuantityField', 1],
      ['portal/customer/book/view/BookInput.tsx', 'BookField', 1],
      ['portal/customer/book/BookRoute.tsx', 'CustomerPage', 1],
    ] as const) {
      const all = drawn(file, tag)
      expect([file, all.length, all.filter((props) => /\bkey=\{/.test(props)).length]).toEqual([file, count, count])
    }
  })

  it('is never drawn anew because the record has a new version: what is half typed would be gone. This list only gets shorter', () => {
    const withVersion = files.flatMap(({ file, text }) => (/\bkey=\{(?:`[^`\n]*\bversion\b[^`\n]*`|[\w.?!]+\.version)\}/.test(text) ? [file] : []))
    expect(withVersion.sort()).toEqual([...BY_VERSION].sort())
  })
})
