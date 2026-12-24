'use client';

import { useState } from 'react';
import {
  Download,
  Zap,
  ChevronDown,
  Package,
  AlertCircle,
} from 'lucide-react';

interface MarketplaceActionsDropdownProps {
  /** Counts the Amazon products Nexus has. It imports nothing. */
  onCountAmazon: () => Promise<void>;
  /** Opens the look before the import. */
  onImportEbay: () => void;
  /** Asks first, then sends. */
  onSyncAll: () => void;
}

export function MarketplaceActionsDropdown({ onCountAmazon, onImportEbay, onSyncAll }: MarketplaceActionsDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  // The action says itself what it did (or that it failed). This menu said "complete" after every press, also after three
  // buttons that did nothing at all ("Sync All to Amazon / eBay / Shopify"): those are gone.
  const run = async (action: () => Promise<void>) => {
    setIsOpen(false);
    setIsSyncing(true);
    try {
      await action();
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="relative inline-block">
      {/* Main Dropdown Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        disabled={isSyncing}
        className="px-4 py-2 text-sm font-medium text-white bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 rounded-lg transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed border border-blue-500"
        title="Multi-channel marketplace actions"
      >
        <Package className="w-4 h-4" />
        Marketplace Hub
        <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Dropdown Menu */}
      {isOpen && !isSyncing && (
        <div className="absolute top-full mt-2 left-0 bg-white border border-gray-200 rounded-lg shadow-xl z-50 min-w-64">
          {/* Section 1: Import (Pull) */}
          <div className="border-b border-gray-200 p-3">
            <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2 flex items-center gap-2">
              <Download className="w-3 h-3" />
              Import from Marketplaces
            </div>
            <div className="space-y-1">
              <button
                onClick={() => void run(onCountAmazon)}
                className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-orange-50 rounded transition-colors flex items-center gap-2 group"
              >
                <span className="text-lg">🔶</span>
                <span className="group-hover:text-orange-600">Count Amazon products</span>
              </button>
              <button
                onClick={() => { setIsOpen(false); onImportEbay(); }}
                className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-red-50 rounded transition-colors flex items-center gap-2 group"
              >
                <span className="text-lg">🔴</span>
                <span className="group-hover:text-red-600">Import from eBay…</span>
              </button>
              <button
                disabled
                className="w-full text-left px-3 py-2 text-sm text-gray-400 hover:bg-green-50 rounded transition-colors flex items-center gap-2 opacity-50 cursor-not-allowed"
                title="Coming soon"
              >
                <span className="text-lg">🟢</span>
                <span>Import from Shopify</span>
                <span className="ml-auto text-xs bg-gray-200 text-gray-600 px-2 py-0.5 rounded">Soon</span>
              </button>
            </div>
          </div>

          {/* Master Button */}
          <div className="p-3 bg-gradient-to-r from-blue-50 to-purple-50">
            <button
              onClick={() => { setIsOpen(false); onSyncAll(); }}
              className="w-full px-3 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 rounded-lg transition-all flex items-center justify-center gap-2 border border-blue-500"
            >
              <Zap className="w-4 h-4" />
              🚀 Sync All to All Channels
            </button>
            <p className="text-xs text-gray-600 mt-2 flex items-start gap-1">
              <AlertCircle className="w-3 h-3 mt-0.5 flex-shrink-0" />
              Syncs all products to every configured marketplace
            </p>
          </div>
        </div>
      )}

      {/* Overlay to close dropdown */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40"
          onClick={() => setIsOpen(false)}
        />
      )}
    </div>
  );
}
