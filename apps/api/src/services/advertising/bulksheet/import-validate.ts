/**
 * AX-IE.4 — parse and validate an uploaded bulksheet. Writes NOTHING.
 *
 * Two stages, in this order, because the order is the whole design:
 *
 *   Structural (all-or-nothing) — is this even the right kind of file? Wrong
 *     answer here means one clear message, not 40,000 row errors.
 *   Row (never fail fast) — validate EVERY row and collect every problem. The
 *     old importer validated inside the apply loop, so a bad row 900 left rows
 *     1-899 already written with no plan and no record of intent.
 *
 * Nothing is written to Amazon or to our own ad tables here. The output is a
 * plan, which AX-IE.5 previews and AX-IE.6 applies.
 */

import {
  resolveColumn, validateRow, normHeader, HEADERS,
  ROW_KEY_HEADER, BASELINE_HEADER, BULKSHEET_SCHEMA_VERSION,
  type RowVerdict,
} from '@nexus/shared/ads-bulksheet'
import { createReader, LISTS_SHEET, type ParsedSheet } from './spreadsheet-adapter.js'
import { SP_SHEET, DICTIONARY_SHEET, README_SHEET, META_SHEET } from './build-workbook.js'

/**
 * Columns WE add to an annotated return file. On re-upload they are our own
 * output coming back, not operator input, so they are ignored rather than
 * reported as unknown columns — otherwise every corrected file would warn about
 * three columns we put there ourselves.
 */
const ANNOTATION_HEADERS = new Set(['_status', '_errors', '_applied_at'].map(normHeader))

/** Sheets we generate that are never an input. */
// AX-IE.2 — Portfolios left this list once we emitted Amazon's real sheet.
// It carries Product/Entity/Operation like any other input, and the apply path
// now exists, so treating it as documentation would be the silent no-op again.
// `Lists` holds the choices of the drop-down lists. It has a column "Entity" too, and it was read as lines by the slower way.
const NON_DATA_SHEETS = new Set([DICTIONARY_SHEET, README_SHEET, META_SHEET, LISTS_SHEET].map(normHeader))

export interface CellIssue {
  sheet: string
  /** 1-based sheet row, so it matches what the operator sees. */
  rowNumber: number
  column?: string
  /** A1-style address the operator can navigate to, e.g. "Sponsored Products!F412". */
  cellAddress?: string
  /** D4 — the uploaded file's header name for this cell. Authoritative. */
  cellColumn?: string
  message: string
  receivedValue?: string
}

export interface StagedRow {
  sheet: string
  rowNumber: number
  entity: string | null
  operation: string | null
  rowKey: string
  baseline: string
  /** Canonical-header → trimmed string. The plan, frozen. */
  values: Record<string, string>
  status: 'READY' | 'ERROR' | 'NO_OP' | 'PREVIEW_ONLY'
  issues: CellIssue[]
}

/**
 * The place of a line in the kept file, one number for the whole file. On the first sheet it is the number that the person
 * sees; the lines of a further sheet stand after it, because two sheets both have a line 2.
 */
export function linePlaces(): (line: Pick<StagedRow, 'sheet' | 'rowNumber'>) => number {
  const starts = new Map<string, number>()
  let last = 0
  return ({ sheet, rowNumber }) => {
    if (!starts.has(sheet)) starts.set(sheet, last)
    const at = starts.get(sheet)! + rowNumber
    last = Math.max(last, at)
    return at
  }
}

export interface ValidationResult {
  ok: boolean
  /** Set when the file is rejected outright; row validation never ran. */
  structuralError?: string
  sheet?: string
  meta: Record<string, string>
  schemaMismatch?: string
  headers: string[]
  unknownColumns: string[]
  missingColumns: string[]
  counts: { total: number; ready: number; noOp: number; previewOnly: number; errors: number }
  issues: CellIssue[]
  issuesTruncated: boolean
  rows: StagedRow[]
  /**
   * AX-ZD.8 — sheets present in the upload that were deliberately not read, and
   * why. Without this, an operator who edits the Portfolios sheet gets silence:
   * no error, no warning, and nothing applied. Silence reads as success.
   */
  ignoredSheets: Array<{ sheet: string; reason: string }>
}

/**
 * AX-ZD.8 — why a generated sheet is not an input.
 *
 * Portfolios used to be the case that mattered: emitted with real,
 * editable-looking values, ignored on import, and declaring
 * `applySupported: false` — so an edit there was a silent no-op. AX-IE.2 wired
 * the write path and took it out of NON_DATA_SHEETS, so it is now a real input
 * and no longer an example here.
 *
 * What remains are the three genuinely generated sheets below. The rule stands:
 * a sheet we will not read has to SAY so, because silence is indistinguishable
 * from acceptance to the person who just edited it.
 */
export function ignoredSheetReason(sheetName: string): string | null {
  const n = normHeader(sheetName)
  if (n === normHeader(DICTIONARY_SHEET)) return 'Dictionary is generated documentation, not input.'
  if (n === normHeader(README_SHEET)) return 'README is generated documentation, not input.'
  if (n === normHeader(META_SHEET)) return 'Hidden export metadata, not input.'
  return null
}

/** A cap so a garbage file cannot OOM the worker while still being useful. */
export const MAX_ISSUES = 5000
export const MAX_ROWS = 100_000

/** 0-based column index → spreadsheet letters (0 → A, 26 → AA). */
export function columnLetter(index: number): string {
  let n = index + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/**
 * Magic-byte sniff. `.xlsx` is a ZIP, so it must start `PK\x03\x04`. Checking
 * the bytes rather than the filename or the browser-supplied MIME type, both of
 * which are attacker-controlled.
 */
export function looksLikeXlsx(buf: Buffer): boolean {
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
}

/**
 * Zip-bomb defence, run BEFORE any parsing.
 *
 * The upload cap bounds the COMPRESSED size; a 50 MB zip bomb can expand to
 * many gigabytes. Read the central directory ourselves and refuse on entry count
 * or total uncompressed size, so the decompressor is never pointed at it.
 */
export function assertNotZipBomb(
  buf: Buffer,
  opts: { maxEntries?: number; maxUncompressed?: number } = {},
): { entries: number; uncompressed: number } {
  const maxEntries = opts.maxEntries ?? 512
  const maxUncompressed = opts.maxUncompressed ?? 600 * 1024 * 1024

  // End of Central Directory: scan back from the tail (comment is <= 64 KB).
  const scanFrom = Math.max(0, buf.length - 66 * 1024)
  let eocd = -1
  for (let i = buf.length - 22; i >= scanFrom; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Not a readable .xlsx — the ZIP directory is missing or the file is truncated.')

  const entries = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (entries > maxEntries) throw new Error(`Refused: the file contains ${entries} internal entries (limit ${maxEntries}).`)
  // 0xFFFFFFFF means ZIP64, whose sizes live in an extra field we do not parse.
  // Refusing is the safe answer — a legitimate bulksheet is never ZIP64.
  if (cdOffset === 0xffffffff) throw new Error('Refused: ZIP64 archives are not accepted.')

  let p = cdOffset
  let uncompressed = 0
  for (let i = 0; i < entries; i++) {
    if (p + 46 > buf.length) throw new Error('Refused: the ZIP directory is malformed.')
    if (!(buf[p] === 0x50 && buf[p + 1] === 0x4b && buf[p + 2] === 0x01 && buf[p + 3] === 0x02)) {
      throw new Error('Refused: the ZIP directory is malformed.')
    }
    const size = buf.readUInt32LE(p + 24)
    if (size === 0xffffffff) throw new Error('Refused: ZIP64 entry sizes are not accepted.')
    uncompressed += size
    if (uncompressed > maxUncompressed) {
      throw new Error(`Refused: the file expands to more than ${Math.round(maxUncompressed / 1024 / 1024)} MB when decompressed.`)
    }
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  return { entries, uncompressed }
}

/** AX-ZD.8 — generated sheets present in the upload, with the reason each was skipped. */
function collectIgnoredSheets(sheets: ParsedSheet[], chosen: ParsedSheet | null): Array<{ sheet: string; reason: string }> {
  const out: Array<{ sheet: string; reason: string }> = []
  for (const s of sheets) {
    if (chosen && normHeader(s.name) === normHeader(chosen.name)) continue
    const reason = ignoredSheetReason(s.name)
    if (reason) out.push({ sheet: s.name, reason })
  }
  return out
}

/** Pick the data sheet: our own name if present, else whichever looks most like it. */
function pickDataSheet(sheets: ParsedSheet[]): ParsedSheet | null {
  const candidates = sheets.filter((s) => !NON_DATA_SHEETS.has(normHeader(s.name)))
  if (!candidates.length) return null
  const exact = candidates.find((s) => normHeader(s.name) === normHeader(SP_SHEET))
  if (exact) return exact
  // Most recognised headers wins — tolerates a renamed tab, which operators do.
  return candidates
    .map((s) => ({ s, score: s.headers.filter((h) => resolveColumn(h)).length }))
    .sort((a, b) => b.score - a.score)[0]!.s
}

function readMeta(sheets: ParsedSheet[]): Record<string, string> {
  const meta = sheets.find((s) => normHeader(s.name) === normHeader(META_SHEET))
  if (!meta) return {}
  const out: Record<string, string> = {}
  for (const r of meta.rows) {
    const [k, v] = Object.values(r.cells)
    if (k) out[k] = v ?? ''
  }
  return out
}

export async function validateBulksheet(buf: Buffer): Promise<ValidationResult> {
  const empty: ValidationResult = {
    ok: false, meta: {}, headers: [], unknownColumns: [], missingColumns: [],
    counts: { total: 0, ready: 0, noOp: 0, previewOnly: 0, errors: 0 },
    issues: [], issuesTruncated: false, rows: [], ignoredSheets: [],
  }

  const reader = await createReader()
  let sheets: ParsedSheet[]
  try {
    sheets = await reader.read(buf)
  } catch {
    return { ...empty, structuralError: 'Nexus cannot read this file. Open it in Excel, choose "Save as", keep it as a new .xlsx file, and upload that one.' }
  }

  const sheet = pickDataSheet(sheets)
  if (!sheet) return { ...empty, structuralError: 'No data sheet found. Expected a sheet of bulksheet rows alongside README/Dictionary.' }

  const meta = readMeta(sheets)
  const issues: CellIssue[] = []
  let truncated = false
  const result: ValidationResult = {
    ...empty, sheet: sheet.name, meta, headers: sheet.headers,
    ignoredSheets: collectIgnoredSheets(sheets, sheet),
  }

  // AX-IE.2 — a real bulksheet has MORE THAN ONE data sheet.
  //
  // Amazon ships Portfolios, Sponsored Brands (two variants) and Sponsored
  // Display alongside Sponsored Products. Validating only the best-scoring sheet
  // silently dropped every row on the others — no error, no warning, nothing
  // applied. That is the ZD.8 silent no-op again, and it got worse the moment
  // Portfolios stopped reporting itself as ignored.
  //
  // A sheet counts as data if it has an Entity column; anything else is an
  // analyst's scratch tab and is left alone.
  const dataSheets = [sheet, ...sheets.filter((s) =>
    s !== sheet
    && !NON_DATA_SHEETS.has(normHeader(s.name))
    && s.headers.some((h) => h && resolveColumn(h)?.header === 'Entity'))]

  for (const active of dataSheets) {
  const isPrimary = active === sheet
  // ── Structural, all-or-nothing ──────────────────────────────────────
  // Columns are matched by NAME (slug + alias table), never by position:
  // analysts reorder columns and insert scratch ones, and punishing that makes
  // the file hostile to work in. Extra columns are allowed and reported.
  const resolved = new Map<string, string>() // canonical header → the sheet's own header
  const unknown: string[] = []
  for (const h of active.headers) {
    if (!h) continue
    if (h === ROW_KEY_HEADER || h === BASELINE_HEADER) { resolved.set(h, h); continue }
    if (ANNOTATION_HEADERS.has(normHeader(h))) continue
    const col = resolveColumn(h)
    if (col) { if (!resolved.has(col.header)) resolved.set(col.header, h) } else unknown.push(h)
  }
  // Reported from the primary sheet only: an extra sheet legitimately carries a
  // different column set, and listing SD's columns as "unknown" on an SP file
  // would be noise, not information.
  if (isPrimary) result.unknownColumns = unknown

  if (!resolved.has('Entity')) {
    // Only the primary sheet can condemn the file; an extra sheet without an
    // Entity column was already filtered out above.
    if (isPrimary) {
      return {
        ...result,
        structuralError: `This does not look like a bulksheet: no "Entity" column. Found: ${active.headers.filter(Boolean).slice(0, 12).join(', ') || '(none)'}. Download a fresh template and edit that.`,
      }
    }
    continue
  }
  if (isPrimary) result.missingColumns = HEADERS.filter((h) => !resolved.has(h))

  if (meta.schemaVersion && meta.schemaVersion !== BULKSHEET_SCHEMA_VERSION) {
    // A warning, not a rejection: columns are matched by name, so an older file
    // still imports. Say so rather than silently accepting a stale shape.
    result.schemaMismatch = `File was produced with schema ${meta.schemaVersion}; current is ${BULKSHEET_SCHEMA_VERSION}. Columns are matched by name, so this usually still works.`
  }

  if (active.rows.length > MAX_ROWS) {
    return { ...result, structuralError: `File has ${active.rows.length} rows on "${active.name}"; the limit is ${MAX_ROWS}. Split it by campaign type or date range.` }
  }

  // ── Row validation, never fail fast ─────────────────────────────────
  const headerIndex = new Map(active.headers.map((h, i) => [h, i]))
  const addr = (own: string | undefined, rowNumber: number): string | undefined => {
    if (!own) return undefined
    const i = headerIndex.get(own)
    return i == null ? undefined : `${active.name}!${columnLetter(i)}${rowNumber}`
  }

  for (const r of active.rows) {
    // Accessor over CANONICAL headers, resolving whatever the sheet actually calls them.
    const get = (canonical: string): string => {
      const own = resolved.get(canonical)
      return own ? (r.cells[own] ?? '') : ''
    }
    const verdict: RowVerdict = validateRow(get)

    const rowIssues: CellIssue[] = verdict.issues.map((i) => {
      const own = i.column ? resolved.get(i.column) ?? i.column : undefined
      return {
        sheet: active.name,
        rowNumber: r.rowNumber,
        column: i.column,
        cellAddress: addr(own, r.rowNumber),
        // D4 — the header NAME, so annotate never has to decode a column letter
        // back through the CANONICAL column list. The importer supports reordered
        // files, and on exactly those the decode landed on an unrelated column.
        cellColumn: own,
        message: i.message,
        receivedValue: i.column ? get(i.column) || undefined : undefined,
      }
    })

    for (const i of rowIssues) {
      if (issues.length >= MAX_ISSUES) { truncated = true; break }
      issues.push(i)
    }

    const values: Record<string, string> = {}
    for (const canonical of resolved.keys()) {
      const v = get(canonical)
      if (v) values[canonical] = v
    }

    const status: StagedRow['status'] = !verdict.ok ? 'ERROR'
      : verdict.readOnly ? 'NO_OP'
      : verdict.previewOnly ? 'PREVIEW_ONLY'
      : 'READY'

    result.rows.push({
      sheet: active.name,
      rowNumber: r.rowNumber,
      entity: verdict.entity,
      operation: verdict.operation,
      rowKey: get(ROW_KEY_HEADER),
      baseline: get(BASELINE_HEADER),
      values,
      status,
      issues: rowIssues,
    })
  }

  }

  const c = result.counts
  for (const row of result.rows) {
    c.total++
    if (row.status === 'ERROR') c.errors++
    else if (row.status === 'NO_OP') c.noOp++
    else if (row.status === 'PREVIEW_ONLY') c.previewOnly++
    else c.ready++
  }
  result.issues = issues
  result.issuesTruncated = truncated
  // "ok" means the file is usable, not that every row is perfect — refusing
  // 4,000 good rows over 3 bad ones is user-hostile.
  result.ok = c.total > 0
  return result
}

// ── Streaming path ────────────────────────────────────────────────────

/** Everything the buffered result carries EXCEPT the rows, which are handed out in batches. */
export type StreamValidationResult = Omit<ValidationResult, 'rows'>

/**
 * Validate a bulksheet off disk, batching staged rows to a sink.
 *
 * Same verdicts as `validateBulksheet` — it shares `validateRow` — but it never
 * holds the whole plan. The buffered path measured 1.4 GB RSS on a 100k-row
 * file; this one is bounded by the batch size, so the documented 100k cap is a
 * cap we can actually honour rather than one that takes the container down.
 */
export async function validateBulksheetStreaming(
  filePath: string,
  sink: (batch: StagedRow[]) => Promise<void>,
  opts: { batchSize?: number; onProgress?: (rows: number) => void } = {},
): Promise<StreamValidationResult> {
  const batchSize = opts.batchSize ?? 2000
  const { streamWorkbook, isExcelJsStreamOrderingBug } = await import('./spreadsheet-adapter.js')

  /**
   * ExcelJS's streaming reader throws on workbooks whose zip orders
   * `workbook.xml.rels` before `workbook.xml` (its own unguarded `this.model`).
   * The buffered reader does not care about part order, so fall back to it —
   * bounded by size, because buffering is what costs 1.4 GB on a 5.5 MB file and
   * a big file must fail loudly rather than take the process with it.
   */
  const FALLBACK_MAX_BYTES = 8 * 1024 * 1024
  const bufferedFallback = async (): Promise<StreamValidationResult> => {
    const { statSync, readFileSync } = await import('node:fs')
    const size = statSync(filePath).size
    if (size > FALLBACK_MAX_BYTES) {
      return {
        ok: false, meta: {}, headers: [], unknownColumns: [], missingColumns: [],
        counts: { total: 0, ready: 0, noOp: 0, previewOnly: 0, errors: 0 },
        issues: [], issuesTruncated: false, ignoredSheets: [],
        structuralError: 'This workbook is laid out in a way our streaming reader cannot follow, and it is too large to read the slower way. Open it in Excel or Numbers, "Save As" a fresh .xlsx, and upload that.',
      }
    }
    const res = await validateBulksheet(readFileSync(filePath))
    const { rows, ...rest } = res
    for (let i = 0; i < rows.length; i += batchSize) await sink(rows.slice(i, i + batchSize))
    return rest
  }

  const out: StreamValidationResult = {
    ok: false, meta: {}, headers: [], unknownColumns: [], missingColumns: [],
    counts: { total: 0, ready: 0, noOp: 0, previewOnly: 0, errors: 0 },
    issues: [], issuesTruncated: false, ignoredSheets: [],
  }

  // Every sheet with an "Entity" column is read, as the slower way does: a changed line on the sheet Portfolios was left out and nobody said so.
  let resolved: Map<string, string> | null = null
  let headerIndex: Map<string, number> = new Map()
  let dataSheet: string | null = null
  let firstHeaders: string[] | null = null
  let batch: StagedRow[] = []
  let structural: string | null = null

  const flush = async () => {
    if (!batch.length) return
    await sink(batch)
    batch = []
  }

  let streamed: Awaited<ReturnType<typeof streamWorkbook>>
  try {
    streamed = await streamWorkbook(filePath, async (row, headers) => {
      if (structural) return
      if (row.sheet !== dataSheet) {
        dataSheet = row.sheet
        firstHeaders ??= headers
        const known = new Map<string, string>(), unknown: string[] = []
        headerIndex = new Map()
        headers.forEach((h, i) => {
          if (!h) return
          headerIndex.set(h, i)
          if (h === ROW_KEY_HEADER || h === BASELINE_HEADER) { known.set(h, h); return }
          // Our own annotation columns coming back on a corrected file — not
          // operator input, so not "unknown".
          if (ANNOTATION_HEADERS.has(normHeader(h))) return
          const col = resolveColumn(h)
          if (col) { if (!known.has(col.header)) known.set(col.header, h) } else unknown.push(h)
        })
        resolved = known.has('Entity') ? known : null
        // The words about columns are of the first sheet with lines: another one has other columns by right.
        if (resolved && out.sheet === undefined) {
          out.sheet = row.sheet
          out.headers = headers
          out.unknownColumns = unknown
          out.missingColumns = HEADERS.filter((h) => !known.has(h))
        }
      }
      // A sheet without that column is a note of the person.
      if (!resolved) return
      const mine = resolved, sheet = row.sheet

      if (out.counts.total >= MAX_ROWS) {
        structural = `File has more than ${MAX_ROWS} rows. Split it by campaign type or date range.`
        return
      }

      const get = (canonical: string): string => {
        const own = mine.get(canonical)
        return own ? (row.cells[own] ?? '') : ''
      }
      const verdict: RowVerdict = validateRow(get)

      const rowIssues: CellIssue[] = verdict.issues.map((i) => {
        const own = i.column ? mine.get(i.column) ?? i.column : undefined
        const idx = own ? headerIndex.get(own) : undefined
        return {
          sheet,
          rowNumber: row.rowNumber,
          column: i.column,
          cellAddress: idx == null ? undefined : `${sheet}!${columnLetter(idx)}${row.rowNumber}`,
          cellColumn: own, // D4 — see above
          message: i.message,
          receivedValue: i.column ? get(i.column) || undefined : undefined,
        }
      })
      for (const i of rowIssues) {
        if (out.issues.length >= MAX_ISSUES) { out.issuesTruncated = true; break }
        out.issues.push(i)
      }

      const values: Record<string, string> = {}
      for (const canonical of mine.keys()) {
        const v = get(canonical)
        if (v) values[canonical] = v
      }
      const status: StagedRow['status'] = !verdict.ok ? 'ERROR'
        : verdict.readOnly ? 'NO_OP'
        : verdict.previewOnly ? 'PREVIEW_ONLY'
        : 'READY'

      out.counts.total++
      if (status === 'ERROR') out.counts.errors++
      else if (status === 'NO_OP') out.counts.noOp++
      else if (status === 'PREVIEW_ONLY') out.counts.previewOnly++
      else out.counts.ready++

      batch.push({
        sheet, rowNumber: row.rowNumber, entity: verdict.entity, operation: verdict.operation,
        rowKey: get(ROW_KEY_HEADER), baseline: get(BASELINE_HEADER), values, status, issues: rowIssues,
      })
      if (batch.length >= batchSize) {
        await flush()
        opts.onProgress?.(out.counts.total)
        // Yield so a long file cannot monopolise the event loop.
        await new Promise((r) => setImmediate(r))
      }
    }, { skipSheets: (name) => {
      const skip = NON_DATA_SHEETS.has(normHeader(name))
      // AX-ZD.8 — record it on the way past. The streaming reader never
      // materialises these sheets, so this callback is the only point at which
      // we know the operator's file contained one.
      if (skip) {
        const reason = ignoredSheetReason(name)
        if (reason && !out.ignoredSheets.some((x) => normHeader(x.sheet) === normHeader(name))) {
          out.ignoredSheets.push({ sheet: name, reason })
        }
      }
      return skip
    } })
  } catch (e) {
    if (!isExcelJsStreamOrderingBug(e)) throw e
    // Anything already staged is discarded by the caller re-staging from scratch;
    // the fallback re-reads the whole file.
    return bufferedFallback()
  }

  await flush()

  if (structural) return { ...out, structuralError: structural }
  if (out.sheet === undefined && firstHeaders) {
    return { ...out, headers: firstHeaders, structuralError: `This does not look like a bulksheet: no "Entity" column. Found: ${(firstHeaders as string[]).filter(Boolean).slice(0, 12).join(', ') || '(none)'}. Download a fresh template and edit that.` }
  }
  if (out.sheet === undefined) {
    return { ...out, structuralError: 'No data sheet found. Expected a sheet of bulksheet rows alongside README/Dictionary.' }
  }
  // _meta is one of the skipped sheets, so pull it from the sheet list we walked.
  void streamed
  out.ok = out.counts.total > 0
  return out
}
