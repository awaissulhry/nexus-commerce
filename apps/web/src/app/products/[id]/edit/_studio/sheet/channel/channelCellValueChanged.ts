'use client';
/**
 * A channel sheet's cell edit (Bulk operations PAGE-3a, 2026-12-08): what happens when a person types, fills or pastes a
 * value into a channel cell, moved as it was from `useChannelSheetAdapter` so the product studio and Bulk operations
 * write a cell the same way (no copy): the SKU column's own path, a bullets cell fanned out per position, the gate (a
 * value written through to the shared record asks first), a cell whose formula state is not known yet held until it is,
 * a formula typed or replaced (its own write line), Shopify's own/follow history, and every other value through the
 * writer with its ⌘Z step. The host passes the parts it owns.
 */
import { isFormulaDraft, type CellSaveTracker, type GridApi, type SheetWriter } from '@/design-system/grid';
import { listPositions, stateBefore, takeEditPrior } from '@/design-system/grid/sheet/sheetUndo';
import type { useSheetUndo } from '@/design-system/grid/sheet/useSheetUndo';
import { HELD_EDIT_DROPPED, HELD_FOR_FORMULAS } from '../../formulaReadiness';
import { shopifyHistoryChange, takeShopifyReplayIntent } from '../../shopify/draftHistory';
import type { SaveReporter } from '../../types';
import type { CellFormulas } from '../../useCellFormulas';
import { sendFormulaEdit } from '../formulaUndo';
import { channelResetOffer } from '../sheetReset';
import { slotFanOut } from '../slotListColumns';
import { wholeListWriteField } from './provenance';
import { channelWriteGate, channelWriteIdentity, rowIdOf } from './rows';
import { saleCellsWaitingFor } from './saleParts';
import type { ChannelScopeChannel, ChannelSheetRow, SheetColumn, StudioCellValue } from './types';

/** A content edit that writes through to the shared record, waiting for the person's yes (the gate's "acknowledge"). */
export type PendingContentEdit = {
    rowId: string;
    colId: string;
    value: unknown;
    row: ChannelSheetRow;
    previous: unknown;
};

export interface ChannelCellEdit {
    data?: ChannelSheetRow;
    colDef: {
        colId?: string;
    };
    newValue: unknown;
    source?: string;
    oldValue?: unknown;
}

export interface ChannelCellValueChangedParts {
    getGridApi: () => GridApi<ChannelSheetRow> | null;
    /** The page's columns, read when an edit is made. */
    columns: () => readonly SheetColumn[] | undefined;
    identitySku: { onValueChanged: (e: ChannelCellEdit) => boolean };
    /** The sheet is putting a refused write back (its own change, never written). */
    reverting: { readonly current: boolean };
    /** The person said yes to writing through to the shared record, for this scope. */
    acknowledged: { readonly current: boolean };
    /** Ask before a write through to the shared record. */
    askPending: (edit: PendingContentEdit) => void;
    formulas: CellFormulas;
    tracker: CellSaveTracker;
    undo: Pick<ReturnType<typeof useSheetUndo<ChannelSheetRow>>, 'edit' | 'unsaved' | 'history'>;
    /** The latest handler: a held edit re-enters through it, with the formula state that released it. */
    latest: { readonly current: (e: ChannelCellEdit) => void };
    writer: SheetWriter<ChannelSheetRow>;
    reporterRef: { readonly current: Pick<SaveReporter, 'pending' | 'resolved'> };
    writeSeq: { current: number };
    coord: { channel: ChannelScopeChannel; marketplace: string; accountId?: string; locale?: string; instanceId: string };
}

export function channelCellValueChanged(parts: ChannelCellValueChangedParts): (e: ChannelCellEdit) => void {
    const { getGridApi, columns, identitySku, reverting, acknowledged, askPending, formulas, tracker, undo, latest, writer, reporterRef, writeSeq } = parts;
    const { channel, marketplace, accountId, locale, instanceId: writeInstanceId } = parts.coord;
    const handle = (e: ChannelCellEdit): void => {
        const colId = e.colDef.colId;
        if (!e.data || !colId)
            return;
        if (identitySku.onValueChanged(e))
            return;
        /* Step 4.3 #3 (A-52, R-55) — the one bullets cell is not a field: its change leaves as one dispatch per CHANGED
           position, each through THIS handler under that slot's own column id (gate, acknowledgement, formula check,
           `writer.set`) — exactly the path a typed slot takes. The writer coalesces them into the row's one request. */
        const fanOut = slotFanOut(colId, e.oldValue, e.newValue, columns() ?? []);
        if (fanOut) {
            for (const slot of fanOut)
                handle({ data: e.data, colDef: { colId: slot.colId }, oldValue: slot.oldValue, newValue: e.data.values?.[slot.colId]?.value ?? slot.newValue, source: e.source });
            const node = getGridApi()?.getRowNode(rowIdOf(e.data));
            if (node)
                getGridApi()?.refreshCells({ force: true, rowNodes: [node], columns: [colId] });
            return;
        }
        const gate = channelWriteGate({
            colId,
            source: e.source,
            selfInflicted: reverting.current,
            cell: e.data.values?.[colId],
            acknowledged: acknowledged.current,
        });
        if (gate === 'ignore' || gate === 'blocked')
            return;
        if (gate === 'acknowledge') {
            askPending({
                rowId: e.data.rowId,
                colId,
                value: e.newValue,
                row: e.data,
                previous: (e as {
                    oldValue?: unknown;
                }).oldValue,
            });
            return;
        }
        const shopifyValue = !!columns()?.find(column => column.key === colId)?.shopifyField;
        /* G2/G3 — the cell as the server holds it, with its state (a cell that followed is put back by a reset; a list
           position only when no other position held its own value before). Read once, while the row holds the edited cell. */
        const beforeOf = (row: ChannelSheetRow) => stateBefore(e.oldValue, row, colId, takeEditPrior(row.values?.[colId]), (r, key) => channelResetOffer(r, key),
            listPositions(row, colId, (cell) => wholeListWriteField((cell as StudioCellValue | undefined)?.writeField ?? ''), (key) => undo.history.inOpenStep(row.rowId, key)));
        /* P0 — a cell whose formula state is not known yet keeps the edit and applies it once it is (the formula path if
           the cell turns out to hold one). Never refused: the refusal lost every paste made while formulas loaded. */
        if (!shopifyValue && !formulas.knownFor(e.data.rowId, colId)) {
            const rowId = e.data.rowId;
            const row = e.data;
            tracker.set(rowId, colId, 'saving', HELD_FOR_FORMULAS);
            formulas.whenKnown(rowId, colId, () => {
                if (tracker.get(rowId, colId)?.reason === HELD_FOR_FORMULAS)
                    latest.current(e);
            }, (reason) => {
                tracker.set(rowId, colId, 'refused', reason ?? HELD_EDIT_DROPPED);
                // The edit never left: the cell shows a value the server does not hold (finding 4).
                undo.unsaved({ rowId, colId, before: beforeOf(row), after: e.newValue });
            });
            return;
        }
        const typed = typeof e.newValue === 'string' ? e.newValue : null;
        if (!shopifyValue && ((typed !== null && isFormulaDraft(typed)) || formulas.exprFor(e.data.rowId, colId!))) {
            // Read while the row still holds the edited cell (its noted prior goes with it).
            const before = beforeOf(e.data);
            const row = e.data;
            const prev = row.values?.[colId];
            if (prev) {
                row.values = { ...row.values, [colId]: { ...prev, value: e.oldValue } };
                const node = getGridApi()?.getRowNode(rowIdOf(row));
                if (node)
                    getGridApi()?.refreshCells({ force: true, rowNodes: [node], columns: [colId] });
            }
            const { writeId, subject } = channelWriteIdentity(row.rowId, ++writeSeq.current, { channel, marketplace, accountId, locale, instanceId: writeInstanceId });
            reporterRef.current.pending(writeId, subject);
            /* G4 + G5 — the formula write takes its turn in the row's write line (`../formulaWriteLine.ts`), and the edit is a
               step of ⌘Z, kept only if it is stored (`../formulaUndo.ts`). */
            void sendFormulaEdit({ rowId: row.rowId, colId, value: e.newValue, before, source: e.source }, formulas, undo.edit)
                .then((r) => {
                // Discarded with the sheet's other edits (Reload): the read that follows paints the cell.
                if (r.dropped)
                    return;
                reporterRef.current.resolved(writeId, r.ok, r.error, subject);
                tracker.set(row.rowId, colId, r.ok ? 'saved' : 'refused', r.error);
                if (!r.ok) {
                    const cell = row.values?.[colId];
                    if (cell) {
                        row.values = { ...row.values, [colId]: { ...cell, value: e.newValue } };
                        const n = getGridApi()?.getRowNode(rowIdOf(row));
                        if (n)
                            getGridApi()?.refreshCells({ force: true, rowNodes: [n], columns: [colId] });
                    }
                    // The cell shows the refused value; the history heard the refusal and keeps what the server holds.
                }
            })
                .catch((err: unknown) => {
                const reason = err instanceof Error ? err.message : String(err);
                tracker.set(row.rowId, colId, 'unknown', `Could not confirm this save. Refresh to check: ${reason}`);
                reporterRef.current.resolved(writeId, false, reason, subject);
            });
            return;
        }
        /* Shopify (lane01): the history keeps the cell's own/follow state with its value, and an undo/redo replay writes
           with the intent that state needs (`reset` restores following, also when the values are equal).
           G2/G3 — every other cell keeps its state too (a cell that followed is put back by a reset), and the history keeps
           only what the server stored: the writer reports this edit's outcome. */
        const history = shopifyValue ? shopifyHistoryChange(e.data.values?.[colId], e.oldValue, e.newValue) : null;
        const before = history ? history.before : beforeOf(e.data);
        const onOutcome = undo.edit({ rowId: e.data.rowId, colId, before, after: history ? history.after : e.newValue }, e.source);
        const replay = shopifyValue ? takeShopifyReplayIntent(e.data.values?.[colId]) : undefined;
        writer.set(e.data.rowId, colId, replay === 'reset' ? null : e.newValue, { row: e.data, intent: replay ?? 'set', onOutcome });
        // The parts of an Amazon sale that were refused for want of this one leave with it, as one save and one ⌘Z step.
        if (e.source !== 'undo' && e.source !== 'redo') for (const part of saleCellsWaitingFor(colId, (key) => tracker.get(e.data!.rowId, key)?.state)) {
            const shown = e.data.values?.[part]?.value ?? null;
            const partOutcome = undo.edit({ rowId: e.data.rowId, colId: part, before: shown, after: shown }, e.source);
            writer.set(e.data.rowId, part, shown, { row: e.data, onOutcome: partOutcome });
        }
    };
    return handle;
}
