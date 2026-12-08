'use client';
/**
 * The channel scope's ONE writer (Bulk operations PAGE-3a, 2026-12-08): every save a channel sheet makes, moved as it was
 * from `useChannelSheetAdapter` so the product studio and Bulk operations write through the same code (no copy). It builds
 * the `SheetWriter` once — one row's save (`commitChannelRow`, with the reporter's bookkeeping, the in-place settle and
 * the owed quiet read), the batch of an operation (`runBulkOperation`, Shopify's ordered post by default), the read-back
 * after a lost answer, and the reconcile — and the follow-up read a save that could not settle in place owes.
 *
 * What differs per host comes in as inputs: the read-back address (the studio: its one family; Bulk operations: the
 * touched families of its page), the operation's sender (`post`: the studio passes none and keeps Shopify's), and the
 * readiness callbacks. Read once, when the writer is built, as the adapter always did.
 */
import { useEffect, useRef, useState } from 'react';
import { SheetWriter, type CellSaveTracker, type GridApi, type SheetWriteRequest } from '@/design-system/grid';
import { newOperationId, runBulkOperation, type BulkSavePost, type BulkSend } from '@/design-system/grid/sheet/sheetOperation';
import { createShopifyBulkPost, orderShopifyColumnRequests } from '../../shopify/channelSheetWriter';
import type { SaveReporter } from '../../types';
import { preserveContentVersions } from '../contentVersions';
import { columnLanguages } from '../languages';
import { SCOPE_PROGRESS_COLUMN } from '../progressColumns';
import { recoverSheetRow } from '../sheetRecovery';
import { channelWriteIdentity } from './rows';
import { FollowUpRead, rowSettle } from './saveSettle';
import type { ChannelScopeChannel, ChannelSheetRow, SheetColumn } from './types';
import { commitChannelRow, type CreatedListing } from './useChannelSheet';

export interface ChannelSheetWriterInput {
    channel: ChannelScopeChannel;
    marketplace: string;
    accountId?: string;
    locale?: string;
    /** The sheet's instance id (`useId`): a write's identity for the save reporter. */
    writeInstanceId: string;
    tracker: CellSaveTracker;
    getGridApi: () => GridApi<ChannelSheetRow> | null;
    /** The page on screen (its columns) and its rows, read at save time. */
    dataRef: { readonly current: { columns: SheetColumn[] } | null | undefined };
    rowsRef: { readonly current: ChannelSheetRow[] };
    reporterRef: { readonly current: Pick<SaveReporter, 'pending' | 'resolved'> };
    savedAtRef: { readonly current: (at: string) => void };
    onListingsCreatedRef: { readonly current: (created: CreatedListing[]) => void };
    /** A save wrote the shared record (a master field): the host reads the whole family's readiness next. */
    onMasterTouched: () => void;
    /** The readiness read a confirmed save asks for (a burst asks once). */
    refreshReadinessSoonRef: { readonly current: () => void };
    /** The sheet's quiet re-read (edits in flight stay). */
    quietRefresh: (canApply: () => boolean) => Promise<boolean>;
    onRefused: (refusals: ReadonlyArray<{ rowId: string; colId: string; reason?: string }>) => unknown;
    /** Where a read-back reads: the rows a lost answer left unknown, and the languages their cells are in. */
    readBackUrl: (requests: ReadonlyArray<SheetWriteRequest<ChannelSheetRow>>, languages: string[]) => string;
    /** One operation's sender. None (the studio): Shopify's ordered post (`createShopifyBulkPost`). */
    post?: (signal: AbortSignal) => BulkSavePost;
}

export interface ChannelSheetWriter {
    writer: SheetWriter<ChannelSheetRow>;
    /** The quiet read a save that could not settle in place owes (taken when the sheet is idle). */
    followUp: FollowUpRead;
    /** The write sequence (a write's identity for the save reporter). */
    writeSeq: { current: number };
}

export function useChannelSheetWriter(input: ChannelSheetWriterInput): ChannelSheetWriter {
    const { channel, marketplace, accountId, locale, writeInstanceId, tracker, getGridApi, dataRef, rowsRef, reporterRef, savedAtRef, onListingsCreatedRef,
        onMasterTouched, refreshReadinessSoonRef, quietRefresh, readBackUrl, post } = input;
    const announceRefusals = input.onRefused;
    const writeSeq = useRef(0);
    const writerRef = useRef<SheetWriter<ChannelSheetRow> | null>(null);
    const unsettledWrites = useRef(new Map<string, {
        writeId: string;
        subject: string;
    }>());
    /* P2 (I4-4) — a confirmed save the sheet could not settle in place owes ONE quiet read, taken when the sheet is idle;
       P2 review 3 — a read that is dropped (an editor open, a newer write, a failed fetch) stays owed and is tried again. */
    const [followUp] = useState(() => new FollowUpRead({
        idle: () => writerRef.current?.pending === 0 && !tracker.hasOpenChanges && (getGridApi()?.getEditingCells().length ?? 0) === 0,
        read: (canApply) => quietRefresh(canApply),
        sequence: () => writeSeq.current,
        schedule: (run, ms) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
    }));
    useEffect(() => () => followUp.dispose(), [followUp]);
    /** Repaint the cells a save settled in place: the saved columns of the saved row, its progress, the theme token. */
    const repaintSettled = (patched: Set<ChannelSheetRow>, columns: Set<string>, request: SheetWriteRequest<ChannelSheetRow>) => {
        const api = getGridApi();
        if (!api || api.isDestroyed())
            return;
        const nodes = [...patched].flatMap((row) => { const node = api.getRowNode(row.rowId); return node ? [node] : []; });
        /* 2026-10-01 — the request's OWN cells are repainted by the writer's settle a moment later (`SheetWriter.settle`
           repaints every cell it sent); forcing them here too drew each edited cell twice. Every other patched cell —
           another row of the family, another column of this row — is still forced here. */
        const sent = new Set(request.cells.map((cell) => cell.colId));
        const others = nodes.filter((node) => node.id !== request.rowId);
        const own = nodes.find((node) => node.id === request.rowId);
        const ownColumns = [...columns].filter((colId) => !sent.has(colId));
        if (others.length)
            api.refreshCells({ rowNodes: others, columns: [...columns], force: true });
        if (own && ownColumns.length)
            api.refreshCells({ rowNodes: [own], columns: ownColumns, force: true });
        /* The progress cell is compared, not forced: its column's `equals` repaints it only when the reading changed. */
        api.refreshCells({ rowNodes: nodes, columns: [SCOPE_PROGRESS_COLUMN] });
    };
    if (writerRef.current === null) {
        /* ONE row's save, with its reporter bookkeeping. `bulkSend` present = this row is one unit of a sheet operation
           (`runBulkOperation`, `bulkOperation.ts`), which leaves as ONE bulk-save request with every other row it changed. */
        const commitOne = async (req: SheetWriteRequest<ChannelSheetRow>, bulkSend?: BulkSend) => {
            const { writeId, subject } = channelWriteIdentity(req.rowId, ++writeSeq.current, { channel, marketplace, accountId, locale, instanceId: writeInstanceId });
            reporterRef.current.pending(writeId, subject);
            /* VT.2 — the COLUMN's kind, so a `variationTheme` cell can leave by its own route.
               🔴 `dataRef.current`, NOT `data`: this `commit` closure is created once and lives
               for the writer's lifetime, so a captured `data` is whatever it was at mount —
               `undefined` on the first render, which made `kindOf` answer undefined for every
               column and silently disabled the split. Witnessed: a theme pick on Amazon·IT
               reported `set` in the editor's own footer and issued no projection request at all.
               The same ref discipline the formula candidates two hooks above already follow. */
            /* P2 (I4-4) — how this save settled: patched in place from its answer (`savedCellPatch.ts`), or it owes the one
               quiet read. P2 review 1 — only when EVERY cell it sent was reported patched: a part that reports nothing (a
               variation theme, a Shopify field) or asks for a read makes the sheet read (`rowSettle`). */
            const save = rowSettle(req);
            if (save.touchesMaster()) onMasterTouched();
            const result = await commitChannelRow(req, { channel, marketplace, accountId, locale, kindOf: (colId) => dataRef.current?.columns?.find((c) => c.key === colId)?.kind,
                familyRows: () => rowsRef.current, onListingsCreated: (created) => onListingsCreatedRef.current(created), bulkSend,
                onProductVersionsChanged: (changed) => writerRef.current?.seed(changed.map(row => ({ id: row.rowId, version: row.version }))),
                columnOf: (colId) => dataRef.current?.columns?.find((c) => c.key === colId),
                onStored: (outcome) => save.onStored(outcome),
                /* P1 review (2) — the family rows a listing-level eBay save moved: repaint them with their new value and token.
                   P2 — only the saved columns of those rows, never every cell of the family. */
                onFamilyChanged: (changed, columns) => {
                    const api = getGridApi();
                    if (!api || api.isDestroyed())
                        return;
                    const nodes = changed.flatMap((moved) => { const node = api.getRowNode(moved.rowId); if (node?.data && node.data !== moved) node.data.values = moved.values; return node ? [node] : []; });
                    api.refreshCells({ rowNodes: nodes, ...(columns?.length ? { columns } : {}), force: true });
                } });
            const inPlace = save.inPlace(result.ok);
            if (inPlace) repaintSettled(inPlace.rows, inPlace.columns, req);
            else if (result.ok) followUp.owe();
            /* Field stamps (2026-10-13) — a conflict now means the field itself moved: the row is read again quietly once the
               sheet is idle, so the other change shows on every other cell; the refused cell keeps its value and mark. */
            else if (result.conflict) { followUp.owe(); followUp.settle(); }
            if (result.unreachable)
                unsettledWrites.current.set(req.rowId, { writeId, subject });
            else
                reporterRef.current.resolved(writeId, result.ok, result.reason, subject);
            return result;
        };
        /* The scope's read, ONCE, for every row a lost answer left unknown (`readBackBatch`) or for one row (`readBack`). */
        const readScope = async (requests: SheetWriteRequest<ChannelSheetRow>[]) => {
            const recoveryLanguages = columnLanguages(requests.flatMap(request => request.cells.map(cell => cell.colId)));
            const response = await fetch(readBackUrl(requests, recoveryLanguages), { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(30000) });
            if (!response.ok)
                return null;
            const page = await response.json();
            return Promise.all(requests.map(request => recoverSheetRow(page, request, { channel, market: marketplace, accountId, locale })));
        };
        writerRef.current = new SheetWriter<ChannelSheetRow>({
            mergeRow: preserveContentVersions,
            tracker,
            getApi: getGridApi,
            commit: (req: SheetWriteRequest<ChannelSheetRow>) => commitOne(req),
            // A fill, a paste, an undo — every row it changed leaves as ONE request (measured 2026-09-29: one request per
            // row made 224 of 250 rows fail or go unconfirmed).
            // Shopify (lane01): ONE stable action id for the whole batch — the root-creation proof and every cells request
            // carry it, unlike the engine's per-round request keys — and rows in write order (follower detach, sources,
            // follower attach). A batch without Shopify units leaves exactly as before.
            commitBatch: (requests) => runBulkOperation(orderShopifyColumnRequests(requests), commitOne, { retrySignal: writerRef.current!.retrySignal,
                post: post ? post(writerRef.current!.retrySignal) : createShopifyBulkPost(newOperationId(), { signal: writerRef.current!.retrySignal }) }),
            readBackBatch: async (requests) => {
                const reads = await readScope(requests);
                if (!reads)
                    return null;
                return new Map(requests.flatMap((request, i) => reads[i] ? [[request.rowId, reads[i]!] as const] : []));
            },
            onConflict: () => { },
            /* R-VT-15 — the same announcement the master scope makes, from the same shared
               implementation (`useProductSheetInteraction.announceRefusals`), through the one DS toast
               provider this route mounts. Captured once with the writer because it is a stable
               `useCallback`; a changing callback here would rebuild the writer and orphan its queue.
               Before this the channel scope's refusals — including the axis and content-address ones
               this programme measured — appeared only as a red cell mark. */
            onRefused: announceRefusals,
            readBack: async (request) => (await readScope([request]))?.[0] ?? null,
            onReconciled: ({ rowId, ok, savedAt }) => {
                const { writeId, subject } = channelWriteIdentity(rowId, ++writeSeq.current, { channel, marketplace, accountId, locale, instanceId: writeInstanceId });
                const held = unsettledWrites.current.get(rowId);
                ok = ok && !Object.keys(rowsRef.current.find(row => row.rowId === rowId)?.values ?? {}).some(key => tracker.get(rowId, key)?.state === 'refused');
                reporterRef.current.resolved(held?.writeId ?? writeId, ok, ok ? undefined : 'Review the highlighted edits against the stored values.', held?.subject ?? subject);
                unsettledWrites.current.delete(rowId);
                if (ok) {
                    savedAtRef.current(savedAt);
                    refreshReadinessSoonRef.current();
                    // A lost answer is always read back, and that read too stays owed until it lands.
                    followUp.owe();
                    followUp.settle();
                }
            },
            onSettled: ({ ok, savedAt }) => {
                if (!ok)
                    return;
                savedAtRef.current(savedAt);
                refreshReadinessSoonRef.current();
                if (writerRef.current?.pending !== 0)
                    return;
                // P2 (I4-4) — a read only when a save since the last read could not be settled in place.
                followUp.settle();
            },
        });
    }

    return { writer: writerRef.current, followUp, writeSeq };
}
