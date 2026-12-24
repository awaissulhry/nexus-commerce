"use client";

import { useState } from "react";
import type { Table } from "@tanstack/react-table";
import type { InventoryItem } from "@/types/inventory";
import { getBackendUrl } from "@/lib/backend-url";
import { useRouter } from "@/lib/workspaces/navigation";
import { pauseOutcomeOf, type PauseResult } from "./pauseOutcome";
import { sendCommand, useCommandKey } from "@/lib/command-key";
import { useConfirm } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { BIN_MAX, BIN_UNDO_MS, binDoneWords, binQuestion, bringBack, moveToBin, readSellingNow } from "@/lib/products/moveToBin";

interface BulkActionBarProps {
  table: Table<InventoryItem>;
}

interface Toast {
  id: string;
  type: "success" | "error" | "info";
  message: string;
}

export default function BulkActionBar({ table }: BulkActionBarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const router = useRouter();
  const pauseKey = useCommandKey();
  const confirm = useConfirm();
  const { toast } = useToast();

  const selectedRows = table.getFilteredSelectedRowModel().rows;
  const count = selectedRows.length;

  if (count === 0) return null;

  // Collect product IDs from selected rows (all rows, not just parents)
  const selectedIds = selectedRows.map((row) => row.original.id);

  // Toast helper
  const showToast = (type: "success" | "error" | "info", message: string, durationMs = 5000) => {
    const id = Date.now().toString();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, durationMs);
  };

  // Pause = a real, recorded stock change (POST /api/stock/pause): each own-warehouse level of the selected products
  // and their whole family goes to its reserved count (nothing left to sell), one audited movement each, cascaded to
  // every listing that follows stock. Amazon FBA units are never written. The toast says exactly what ran.
  const handlePause = async () => {
    if (selectedIds.length === 0) return;
    setLoading(true);
    setDropdownOpen(false);

    try {
      // One press, one pause: the key is kept for a retry whose outcome is unknown (lib/command-key).
      const { response: res, body } = await sendCommand<PauseResult & { ok?: boolean; error?: string }>(pauseKey, `${getBackendUrl()}/api/stock/pause`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: selectedIds }),
      });
      const result = (body ?? {}) as PauseResult & { ok?: boolean; error?: string };
      if (res.ok && result.ok) {
        const outcome = pauseOutcomeOf(result);
        showToast(outcome.tone, outcome.message, outcome.tone === "error" ? 15000 : 8000);
        table.resetRowSelection();
        router.refresh();
      } else {
        // Refused before anything ran (bad or too large a selection): nothing was changed.
        showToast("error", `✗ Nothing was paused: ${result.error || `HTTP ${res.status}`}`, 10000);
      }
    } catch (err) {
      // No answer: part of it may have run. Say so, and show the real numbers.
      const errorMsg = err instanceof Error ? err.message : "Unknown error occurred";
      showToast("error", `✗ Pause did not answer (${errorMsg}). Some stock may have changed: the page is reloaded to show the real numbers.`, 15000);
      router.refresh();
    } finally {
      setLoading(false);
    }
  };

  // The products of the ticked rows go to the bin (Products › Deleted), with their sizes. This button spoke of
  // "listings" and deleted the PRODUCTS for good, past the bin, while their listings stayed on the channels.
  const handleMoveToBin = async () => {
    setDropdownOpen(false);
    if (selectedIds.length > BIN_MAX) {
      toast.error(`At most ${BIN_MAX} products at once; ${selectedIds.length} are selected.`);
      return;
    }
    setLoading(true);
    try {
      if (!(await confirm(binQuestion(count, await readSellingNow(selectedIds))))) return;
      const { changed } = await moveToBin(selectedIds);
      table.resetRowSelection();
      router.refresh();
      toast({
        tone: changed > 0 ? "success" : "info",
        title: binDoneWords(Math.min(count, changed), Math.max(0, changed - count)),
        durationMs: BIN_UNDO_MS,
        ...(changed > 0 ? { action: { label: "Undo", onClick: () => void undoMove(selectedIds) } } : {}),
      });
    } catch (err) {
      toast.error(`Nothing was moved: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  };
  const undoMove = async (ids: string[]) => {
    try {
      await bringBack(ids);
      toast.success("Undone. They are back.");
      router.refresh();
    } catch (err) {
      toast.error(`They did not come back: ${err instanceof Error ? err.message : String(err)}. You find them in Products › Deleted.`);
    }
  };

  return (
    <>
      {/* ── Action Bar ──────────────────────────────────────────── */}
      <div className="flex items-center gap-3 bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5">
        {/* Selection count */}
        <span className="text-sm font-medium text-blue-800">
          {count} item{count !== 1 ? "s" : ""} selected
        </span>

        {/* Divider */}
        <div className="w-px h-5 bg-blue-200" />

        {/* Actions dropdown */}
        <div className="relative">
          <button
            onClick={() => setDropdownOpen(!dropdownOpen)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-blue-700 bg-white border border-blue-300 rounded-md hover:bg-blue-50 transition-colors disabled:opacity-50"
          >
            {loading ? (
              <>
                <svg
                  className="w-4 h-4 animate-spin"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
                Processing…
              </>
            ) : (
              <>
                Actions
                <svg
                  className={`w-4 h-4 transition-transform ${dropdownOpen ? "rotate-180" : ""}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
              </>
            )}
          </button>

          {dropdownOpen && !loading && (
            <div className="absolute left-0 top-full mt-1 w-52 bg-white rounded-lg shadow-lg border border-gray-200 py-1 z-50">
              <button
                className="w-full text-left px-4 py-2 text-sm text-gray-500 cursor-not-allowed"
                disabled
              >
                💰 Match Low Price
                <span className="ml-1 text-xs text-gray-400">(coming soon)</span>
              </button>
              <button
                onClick={handlePause}
                className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
              >
                ⏸️ Pause Listings
              </button>
              <div className="border-t border-gray-100 my-1" />
              <button
                onClick={() => void handleMoveToBin()}
                className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 transition-colors"
              >
                Move {count} {count === 1 ? "product" : "products"} to the bin…
              </button>
            </div>
          )}
        </div>

        {/* Deselect all */}
        <button
          onClick={() => table.resetRowSelection()}
          className="text-sm text-blue-600 hover:text-blue-800 hover:underline transition-colors"
        >
          Clear selection
        </button>
      </div>

      {/* ── Toast Notifications ─────────────────────────────────── */}
      <div className="fixed bottom-4 right-4 z-50 space-y-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`px-4 py-3 rounded-lg shadow-lg text-sm font-medium animate-in fade-in slide-in-from-bottom-2 ${
              toast.type === "success"
                ? "bg-green-50 text-green-800 border border-green-200"
                : toast.type === "error"
                  ? "bg-red-50 text-red-800 border border-red-200"
                  : "bg-blue-50 text-blue-800 border border-blue-200"
            }`}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </>
  );
}
