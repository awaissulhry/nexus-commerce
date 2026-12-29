/**
 * Unified channel-connections endpoint.
 *
 * Reads directly from the ChannelConnection table for all connectors —
 * eBay grants are written by the OAuth callback flow, Amazon's
 * synthetic env-managed row is written by seedEnvManagedConnections()
 * on API startup (apps/api/src/index.ts). Shopify/Woo/Etsy don't have
 * adapters yet; we emit "pending" placeholder rows so the UI can
 * still render their cards.
 *
 * Generic-first read with legacy fallback: `displayName`/`tokenExpiresAt`/
 * `accessToken` came from the H.2 schema unification (2026-05-06) and
 * are populated by the same migration's backfill UPDATE plus the
 * dual-writes in ebay-auth.service.ts. The `r.ebay*` fallbacks remain
 * until the legacy columns are dropped in a follow-up migration.
 */

import type { FastifyPluginAsync } from "fastify";
import type { ChannelConnection } from "@prisma/client";
import prisma from "../db.js";
import { FEATURES } from "@nexus/shared/permissions";
import { permissionCheckerFor } from "./studio-matrix.routes.js";
import { logger } from "../utils/logger.js";
import { writeSettingsAudit } from "../utils/settings-audit.js";
import { scopeDriftOf, tryGetChannelSpec, channelKeyOf } from "../services/cx/catalog.js";
import { connectionLabel } from "../services/connection-label.js";
import { channelFootprint } from "../services/channel-footprint.service.js";
import { isOwnConnection } from "../services/connection-resolver.service.js";

type Channel = "AMAZON" | "EBAY" | "SHOPIFY" | "WOOCOMMERCE" | "ETSY" | "GOOGLE" | "META";
type IsManagedBy = "oauth" | "env" | "pending";

interface ConnectionRow {
  id: string;
  channel: Channel;
  isActive: boolean;
  isManagedBy: IsManagedBy;
  connectMode?: 'website_oauth' | 'self_authorization';
  sellerName: string | null;
  storeName: string | null;
  storeFrontUrl: string | null;
  tokenExpiresAt: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  createdAt: string;
  updatedAt: string;
  // ── CX.1 — measured connection core ─────────────────────────────
  authStatus: string;
  region: string | null;
  grantedScopes: string[];
  scopeDrift: string[];
  accessTokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  lastRefreshAt: string | null;
  lastHeartbeatAt: string | null;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  identity: Record<string, unknown> | null;
}

const CHANNEL_ORDER: Record<Channel, number> = {
  AMAZON: 0,
  EBAY: 1,
  SHOPIFY: 2,
  WOOCOMMERCE: 3,
  ETSY: 4,
  GOOGLE: 5,
  META: 6,
};
const ALL_CHANNELS: Channel[] = ["AMAZON", "EBAY", "SHOPIFY", "WOOCOMMERCE", "ETSY"];
// Google Ads step 1a — Google has a detail page (/settings/channels/google) but no card in the padded GET /connections
// grid: its card comes from the catalogue and C1 (/api/google-ads/connections), so it is allowed for the detail only.
// Meta step 2 — the same for Meta (/settings/channels/meta; C1 is /api/meta-ads/connections).
const DETAIL_CHANNELS: Channel[] = [...ALL_CHANNELS, "GOOGLE", "META"];

/**
 * Convert a raw DB row to the API contract. Generic columns win;
 * legacy ebay* serve as fallbacks for fields the migration didn't
 * (or couldn't) backfill — e.g. ebayStoreName/ebayStoreFrontUrl were
 * never lifted to generic equivalents because they're eBay-specific.
 */
function toConnectionRow(r: ChannelConnection): ConnectionRow {
  const channel = r.channelType as Channel;
  const managed = (r.managedBy ?? "oauth") as IsManagedBy;
  return {
    id: r.id,
    channel,
    isActive: r.isActive,
    isManagedBy: managed,
    connectMode: channel === 'AMAZON' && process.env.AMAZON_SP_AUTH_MODE === 'self' ? 'self_authorization' : 'website_oauth',
    sellerName: connectionLabel(r).label,
    storeName: r.ebayStoreName ?? null,
    storeFrontUrl: r.ebayStoreFrontUrl ?? null,
    tokenExpiresAt:
      (r.tokenExpiresAt ?? r.ebayTokenExpiresAt)?.toISOString() ?? null,
    lastSyncAt: r.lastSyncAt?.toISOString() ?? null,
    lastSyncStatus: r.lastSyncStatus,
    lastSyncError: r.lastSyncError,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    authStatus: r.authStatus,
    region: r.region,
    grantedScopes: r.grantedScopes,
    scopeDrift: (() => {
      const spec = tryGetChannelSpec(channelKeyOf(r.channelType));
      return spec ? scopeDriftOf(spec, r.grantedScopes) : [];
    })(),
    accessTokenExpiresAt: r.accessTokenExpiresAt?.toISOString() ?? null,
    refreshTokenExpiresAt: r.refreshTokenExpiresAt?.toISOString() ?? null,
    lastRefreshAt: r.lastRefreshAt?.toISOString() ?? null,
    lastHeartbeatAt: r.lastHeartbeatAt?.toISOString() ?? null,
    lastInboundAt: r.lastInboundAt?.toISOString() ?? null,
    lastOutboundAt: r.lastOutboundAt?.toISOString() ?? null,
    lastErrorAt: r.lastErrorAt?.toISOString() ?? null,
    lastError: r.lastError,
    consecutiveFailures: r.consecutiveFailures,
    identity: (r.identity as Record<string, unknown> | null) ?? null,
  };
}

/**
 * What a person reads of an account who works on listings but does not manage connections: enough to choose a market in the studio and
 * in Publish. Without it every channel of the studio said "Unavailable" to them (25 December 2026).
 *
 * A list of names: what does not stand here is left out, also what somebody adds to ConnectionRow later. So no day on which a key ends,
 * no rights given to us, no error of a channel, no identity.
 */
const FOR_LISTINGS = ["id", "channel", "sellerName", "isActive", "isPrimary", "authStatus"] as const;
type Listed = ConnectionRow & { isPrimary?: boolean; accountLabel?: string | null };
function forListings(row: Listed): Record<string, unknown> {
  // The day stays here; that it is over is the state of the sign-in, as the studio reads it for everybody else.
  const over = row.accessTokenExpiresAt !== null && Date.parse(row.accessTokenExpiresAt) <= Date.now();
  const said: Record<string, unknown> = { ...row, authStatus: over && row.authStatus !== "revoked" ? "expired" : row.authStatus };
  return Object.fromEntries(FOR_LISTINGS.filter((name) => name in said).map((name) => [name, said[name]]));
}

const PROCESS_START = new Date().toISOString();

function pendingRow(channel: Channel): ConnectionRow {
  return {
    id: `pending:${channel}`,
    channel,
    isActive: false,
    isManagedBy: "pending",
    sellerName: null,
    storeName: null,
    storeFrontUrl: null,
    tokenExpiresAt: null,
    lastSyncAt: null,
    lastSyncStatus: null,
    lastSyncError: null,
    createdAt: PROCESS_START,
    updatedAt: PROCESS_START,
    authStatus: "disconnected",
    region: null,
    grantedScopes: [],
    scopeDrift: [],
    accessTokenExpiresAt: null,
    refreshTokenExpiresAt: null,
    lastRefreshAt: null,
    lastHeartbeatAt: null,
    lastInboundAt: null,
    lastOutboundAt: null,
    lastErrorAt: null,
    lastError: null,
    consecutiveFailures: 0,
    identity: null,
  };
}

const connectionsRoutes: FastifyPluginAsync = async (fastify) => {
  // P3b S1 (docs/attributes/PLAN.md §10.9) — the business's channel footprint: the channels with an active account
  // (oauth or env; an expired token still counts) and their switched-on markets. Read-only; the rule lives in the service.
  fastify.get("/channel-footprint", async () => channelFootprint());

  fastify.get("/connections", async (request, reply) => {
    try {
      // Pull every real row (oauth + env). Order: active first, then
      // most recently updated — handles the rare case where a channel
      // has multiple revoked rows alongside a fresh one.
      const managesConnections = permissionCheckerFor(request)(FEATURES.settingsIntegrationsManage);
      const rows = (await prisma.channelConnection.findMany({
        where: {
          OR: [{ managedBy: "oauth" }, { managedBy: "env" }],
        },
        orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
      // An account for ads is no place to sell: only who manages connections sees it here.
      })).filter((r) => managesConnections || ALL_CHANNELS.includes(r.channelType as Channel));
      const answer = (list: Listed[]) => reply.send({ success: true, connections: managesConnections ? list : list.map(forListings) });

      if ((request.query as { all?: string }).all === 'true') {
        // An account another business shares with this one is never this business's primary.
        return answer(rows.map(r => ({ ...toConnectionRow(r), isPrimary: r.isPrimary && isOwnConnection(r), accountLabel: r.accountLabel })))
      }
      // Keep one row per channel — first wins given the orderBy above, this business's own accounts before any another
      // business shares with it.
      const byChannel = new Map<Channel, ConnectionRow>();
      for (const r of [...rows.filter(isOwnConnection), ...rows.filter((r) => !isOwnConnection(r))]) {
        const channel = r.channelType as Channel;
        if (!byChannel.has(channel)) {
          byChannel.set(channel, toConnectionRow(r));
        }
      }

      // Pad missing channels with pending placeholders so the FE can
      // render a complete grid without per-channel branching.
      const result: ConnectionRow[] = ALL_CHANNELS.map(
        (c) => byChannel.get(c) ?? pendingRow(c),
      ).sort((a, b) => CHANNEL_ORDER[a.channel] - CHANNEL_ORDER[b.channel]);

      return answer(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("GET /api/connections failed", { error: message });
      return reply.status(500).send({
        success: false,
        error: message,
      });
    }
  });

  // ── Phase F.2 — per-channel deep detail ─────────────────────────
  // Surfaces the data the redesigned /settings/channels/[type] page
  // needs in one round-trip: the full connection row, parsed
  // metadata (scopes + activeMarketplaces, both optional), and the
  // last 50 inbound webhook events for that channel.
  fastify.get<{ Params: { type: string } }>(
    "/settings/channels/:type/detail",
    async (request, reply) => {
      try {
        const channel = request.params.type.toUpperCase() as Channel;
        if (!DETAIL_CHANNELS.includes(channel)) {
          return reply.code(400).send({ error: `Unknown channel: ${channel}` });
        }
        // Pick the freshest connection for this channel (active wins,
        // then updatedAt — mirrors the GET /connections ordering).
        const rows = await prisma.channelConnection.findMany({
          where: {
            channelType: channel,
            OR: [{ managedBy: "oauth" }, { managedBy: "env" }],
          },
          orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
          take: 1,
        });
        const row = rows[0];
        const connection = row ? toConnectionRow(row) : pendingRow(channel);

        // connectionMetadata is a free-form JSON column; we read two
        // optional keys here. Anything else (per-channel adapter
        // diagnostics, e.g.) stays untouched.
        const meta = (row?.connectionMetadata ?? {}) as Record<string, unknown>;
        // CX.1 — scopes are what the grant actually carries (`grantedScopes`,
        // captured at consent + re-read by the heartbeat), never a list from
        // metadata that nothing wrote. Drift = catalogue wants − grant has.
        const scopes = row?.grantedScopes?.length
          ? row.grantedScopes
          : Array.isArray(meta.scopes)
            ? meta.scopes.filter((s): s is string => typeof s === "string")
            : [];
        const scopeDrift = connection.scopeDrift;
        const permissionModel = tryGetChannelSpec(channelKeyOf(channel))?.auth.permissionModel ?? "oauth_scopes";
        const connectionScopes = row
          ? await prisma.connectionScope.findMany({
              where: { connectionId: row.id },
              orderBy: [{ kind: "asc" }, { externalId: "asc" }],
              select: { kind: true, externalId: true, label: true, isActive: true },
            })
          : [];
        const activeMarketplaces = Array.isArray(meta.activeMarketplaces)
          ? meta.activeMarketplaces.filter(
              (s): s is string => typeof s === "string",
            )
          : [];

        // Last 50 inbound webhook events for this channel — used to
        // populate the "Recent webhook events" table.
        const events = await prisma.webhookEvent.findMany({
          where: { channel },
          orderBy: { createdAt: "desc" },
          take: 50,
          select: {
            id: true,
            eventType: true,
            externalId: true,
            isProcessed: true,
            processedAt: true,
            error: true,
            createdAt: true,
          },
        });
        // Cheap rollup over the same set so the UI can show a
        // "success rate over the last 50 events" chip without a
        // separate query.
        const stats = events.reduce(
          (acc, e) => {
            if (e.isProcessed && !e.error) acc.success++;
            else if (e.error) acc.failed++;
            else acc.pending++;
            return acc;
          },
          { success: 0, failed: 0, pending: 0 },
        );

        return {
          connection,
          scopes,
          scopeDrift,
          permissionModel,
          connectionScopes,
          activeMarketplaces,
          // Per-channel diagnostics namespaced under `meta` so the
          // UI can render an "Advanced" details block without us
          // having to enumerate every adapter's quirks here.
          meta: row?.connectionMetadata ?? null,
          recentEvents: events.map((e) => ({
            id: e.id,
            eventType: e.eventType,
            externalId: e.externalId,
            isProcessed: e.isProcessed,
            processedAt: e.processedAt?.toISOString() ?? null,
            error: e.error,
            createdAt: e.createdAt.toISOString(),
          })),
          eventStats: { ...stats, total: events.length },
        };
      } catch (err: any) {
        logger.error("GET /api/settings/channels/:type/detail failed", {
          error: err?.message ?? String(err),
        });
        return reply.code(500).send({ error: err?.message ?? String(err) });
      }
    },
  );

  // ── Phase F.3 — per-marketplace toggle ──────────────────────────
  // Updates connectionMetadata.activeMarketplaces. We deliberately
  // store this in the JSON column rather than a new schema column —
  // it's lightweight, doesn't need indexed query, and avoids another
  // migration this session. Channel-specific guardrails:
  //   • Amazon EU marketplaces: IT, DE, FR, ES, UK
  //   • eBay EU marketplaces:   IT, DE, FR, ES, UK
  //   • Shopify: single-store, marketplaces concept doesn't apply
  //     — endpoint accepts the call but persists an empty array.
  fastify.patch<{
    Params: { type: string };
    Body: { marketplaces?: string[] };
  }>("/settings/channels/:type/marketplaces", async (request, reply) => {
    try {
      const channel = request.params.type.toUpperCase() as Channel;
      if (!ALL_CHANNELS.includes(channel)) {
        return reply.code(400).send({ error: `Unknown channel: ${channel}` });
      }
      const incoming = Array.isArray(request.body?.marketplaces)
        ? request.body!.marketplaces!
        : [];
      const allowed = ALLOWED_MARKETPLACES[channel] ?? [];
      // Normalise (uppercase, dedupe) + reject unknown values up
      // front so we never write garbage to the JSON column.
      const next = Array.from(
        new Set(incoming.map((m) => String(m).toUpperCase())),
      );
      const invalid = next.filter((m) => !allowed.includes(m));
      if (invalid.length > 0) {
        return reply.code(400).send({
          error: `Unsupported marketplaces for ${channel}: ${invalid.join(", ")}. Allowed: ${allowed.join(", ") || "(none)"}.`,
        });
      }

      const existing = await prisma.channelConnection.findFirst({
        where: {
          channelType: channel,
          OR: [{ managedBy: "oauth" }, { managedBy: "env" }],
        },
        orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
      });
      if (!existing) {
        return reply.code(404).send({
          error: `No active connection for ${channel}. Connect the channel before scoping marketplaces.`,
        });
      }

      const meta = (existing.connectionMetadata ?? {}) as Record<string, unknown>;
      const before = Array.isArray(meta.activeMarketplaces)
        ? meta.activeMarketplaces
        : [];
      const updated = await prisma.channelConnection.update({
        where: { id: existing.id },
        data: {
          connectionMetadata: {
            ...meta,
            activeMarketplaces: next,
          },
        },
      });

      // Audit the marketplace scope change — operators may need to
      // explain "why didn't we publish to UK last week" later.
      await writeSettingsAudit({
        key: "company", // closest existing key; Phase G adds 'channels'
        action: "update",
        before: { [`${channel}.activeMarketplaces`]: before },
        after: { [`${channel}.activeMarketplaces`]: next },
        metadata: { event: "channel_marketplaces_updated", channel },
      });

      return {
        ok: true,
        connectionId: updated.id,
        channel,
        activeMarketplaces: next,
      };
    } catch (err: any) {
      logger.error("PATCH /api/settings/channels/:type/marketplaces failed", {
        error: err?.message ?? String(err),
      });
      return reply.code(500).send({ error: err?.message ?? String(err) });
    }
  });
};

// ── Per-channel marketplace allowlist ───────────────────────────────
// Mirrors the operator's "active channel scope" — IT primary, DE/FR/
// ES/UK supplementary. Single-store channels get an empty allowlist
// so the UI knows to render a "Marketplaces don't apply" message.
const ALLOWED_MARKETPLACES: Record<Channel, string[]> = {
  AMAZON: ["IT", "DE", "FR", "ES", "UK"],
  EBAY: ["IT", "DE", "FR", "ES", "UK"],
  SHOPIFY: [],
  WOOCOMMERCE: [],
  ETSY: [],
  GOOGLE: [],
  META: [],
};

export default connectionsRoutes;
