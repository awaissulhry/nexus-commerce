/**
 * MAP.0 / MAP.1 — accounts.
 *
 * Two read-only endpoints:
 *
 *   GET /api/accounts              the list the top-right account chip renders
 *   GET /api/accounts/diagnostics  MAP.0's proof of the current single-account state
 *
 * Why this exists alongside `/api/connections`: that endpoint deliberately
 * collapses to ONE row per channel (`connections.routes.ts` — "Keep one row per
 * channel — first wins") and pads missing channels with `pending` placeholders.
 * That shape is correct for the settings grid and wrong for an account switcher,
 * which must be able to show two eBay accounts side by side. Rather than change a
 * contract `ChannelsClient` depends on, accounts get their own uncollapsed read.
 *
 * Neither endpoint writes anything.
 *
 * ── Two measured decisions that shaped this file ──────────────────────────
 *
 * 1. **Health is derived from `lastSyncStatus` only, never from token expiry.**
 *    `EbayAuthService.getValidToken` (`ebay-auth.service.ts:228`) refreshes any
 *    access token within 5 minutes of expiry, on demand. eBay access tokens live
 *    ~2 hours, so `tokenExpiresAt` is *always* imminent — measured on prod
 *    2026-08-19, the healthy eBay row expired in under two hours. A
 *    "token expiring soon" rule would paint a working account amber forever.
 *    The field is still returned so the settings page can show it; it just does
 *    not drive the dot.
 *
 * 2. **`markets` comes only from `connectionMetadata.activeMarketplaces`, and is
 *    empty today.** Measured on prod: `connectionMetadata` is NULL on all 11 rows.
 *    Falling back to the per-channel allowlist would render five market badges
 *    that nothing configured — the `reference_fleet_stale_constant_class` defect
 *    this phase exists to retire. An empty array means the UI renders nothing.
 */

import type { FastifyPluginAsync, FastifyReply } from "fastify";
import prisma from "../db.js";
import { logger } from "../utils/logger.js";
import { SIGN_IN_ENDED_STATES } from "../services/cx/sign-in-ended.service.js";
import {
  listActiveConnections,
  CONNECTION_PUBLIC_SELECT,
} from "../services/connection-resolver.service.js";
import { tryGetChannelSpec, channelKeyOf } from "../services/cx/catalog.js";
import { revoke } from "../services/cx/token.service.js";
import { listAccountRows, toAccountRow } from "../services/accounts/account-rows.service.js";
import { listSharesFor, listSharedWithCurrent, revokeShare, shareAccount } from "../services/channel-account-grant.service.js";
import { WorkspaceError } from "../lib/workspace-context.js";

export type { AccountRow } from "../services/accounts/account-rows.service.js";

/** Rows that reference an account — what disconnecting it would orphan. */
async function blastRadius(connectionId: string) {
  const [listings, variantListings, memberships, orders, policies, campaigns] = await Promise.all([
    prisma.channelListing.count({ where: { channelConnectionId: connectionId } }),
    prisma.variantChannelListing.count({ where: { channelConnectionId: connectionId } }),
    prisma.sharedListingMembership.count({ where: { channelConnectionId: connectionId } }),
    prisma.order.count({ where: { channelConnectionId: connectionId } }),
    prisma.syncChannelPolicy.count({ where: { channelConnectionId: connectionId } }),
    prisma.ebayCampaign.count({ where: { channelConnectionId: connectionId } }).catch(() => 0),
  ]);
  return { listings, variantListings, memberships, orders, policies, campaigns };
}

const accountsRoutes: FastifyPluginAsync = async (fastify) => {
  // ── MAP.1 — the chip's source ────────────────────────────────────
  fastify.get<{ Querystring: { includeDisconnected?: string } }>("/accounts", async (request, reply) => {
    try {
      // ACTIVE rows only. Measured on prod 2026-08-19: 11 rows exist, 9 of them
      // revoked eBay grants from the reconnect history. Those are not accounts
      // the operator is "using", and listing them would make the panel unreadable.
      // /accounts/diagnostics reports the full population.
      // MCP full control P3: the rows are read by services/accounts/account-rows.service.ts.
      const { accounts, notConnected, canSwitch } = await listAccountRows({
        includeDisconnected: process.env.NEXUS_WORKSPACES_ENABLED === '1' && request.query.includeDisconnected === '1',
      });
      return reply.send({ success: true, accounts, notConnected, canSwitch });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("GET /api/accounts failed", { error: message });
      return reply.status(500).send({ success: false, error: message });
    }
  });

  // ── MAP.0 — the proof ────────────────────────────────────────────
  // Read-only. Answers "can a second account exist today, and if not, what
  // exactly is stopping it" with measurements rather than assertions.
  fastify.get("/accounts/diagnostics", async (_request, reply) => {
    try {
      const rows = await prisma.channelConnection.findMany({
        orderBy: [{ channelType: "asc" }, { isActive: "desc" }, { updatedAt: "desc" }],
      });

      const byChannel = new Map<
        string,
        { total: number; active: number; managedBy: Record<string, number> }
      >();
      for (const r of rows) {
        const e =
          byChannel.get(r.channelType) ?? { total: 0, active: 0, managedBy: {} as Record<string, number> };
        e.total++;
        if (r.isActive) e.active++;
        const m = r.managedBy ?? "oauth";
        e.managedBy[m] = (e.managedBy[m] ?? 0) + 1;
        byChannel.set(r.channelType, e);
      }

      // The blocker, read from the live catalog rather than from the migration
      // file. `indexname`/`indexdef` are pg `name` columns — they must be cast
      // to text or Prisma fails to deserialise them (P2010).
      const indexes = await prisma.$queryRaw<Array<{ name: string; def: string }>>`
        SELECT indexname::text AS name, indexdef::text AS def
        FROM pg_indexes
        WHERE tablename = 'ChannelConnection'
        ORDER BY indexname
      `;
      const singleton = indexes.find((i) => i.name === "ChannelConnection_channelType_marketplace_active_key");

      return reply.send({
        success: true,
        measuredAt: new Date().toISOString(),
        totals: {
          rows: rows.length,
          active: rows.filter((r) => r.isActive).length,
          inactive: rows.filter((r) => !r.isActive).length,
        },
        byChannel: Object.fromEntries(byChannel),
        singletonIndex: {
          present: !!singleton,
          name: singleton?.name ?? null,
          definition: singleton?.def ?? null,
          // While this index exists, a second ACTIVE connection for a channel
          // fails with P2002 at the end of the OAuth callback — after the
          // operator has already consented at the marketplace. MAP.2 drops it.
          blocksSecondActiveAccount: !!singleton,
        },
        indexes,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("GET /api/accounts/diagnostics failed", { error: message });
      return reply.status(500).send({ success: false, error: message });
    }
  });
  // ── MAP.4 — what disconnecting this account would affect ─────────
  fastify.get<{ Params: { id: string } }>("/accounts/:id/blast-radius", async (request, reply) => {
    const row = await prisma.channelConnection.findUnique({ where: { id: request.params.id } });
    if (!row) return reply.code(404).send({ success: false, error: "Account not found" });
    const counts = await blastRadius(row.id);
    return reply.send({
      success: true,
      accountId: row.id,
      channel: row.channelType,
      isPrimary: row.isPrimary,
      counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
    });
  });

  // ── MAP.4 — the operator's own name, colour and ordering ─────────
  fastify.patch<{
    Params: { id: string };
    Body: { accountLabel?: string | null; accountColor?: string | null; sortOrder?: number };
  }>("/accounts/:id", async (request, reply) => {
    const { accountLabel, accountColor, sortOrder } = request.body ?? {};
    const row = await prisma.channelConnection.findUnique({ where: { id: request.params.id } });
    if (!row) return reply.code(404).send({ success: false, error: "Account not found" });

    // A colour drives an identity chip, so it has to be a colour — an arbitrary
    // string here would end up interpolated into a style attribute.
    if (accountColor != null && accountColor !== "" && !/^#[0-9a-fA-F]{6}$/.test(accountColor)) {
      return reply.code(400).send({ success: false, error: "accountColor must be #rrggbb" });
    }

    const updated = await prisma.channelConnection.update({
      where: { id: row.id },
      data: {
        ...(accountLabel !== undefined ? { accountLabel: accountLabel?.trim() || null } : {}),
        ...(accountColor !== undefined ? { accountColor: accountColor || null } : {}),
        ...(sortOrder !== undefined ? { sortOrder } : {}),
      },
    });
    return reply.send({ success: true, account: toAccountRow(updated, updated.isPrimary) });
  });

  // ── MAP.4 — which account a channel defaults to ──────────────────
  fastify.post<{ Params: { id: string } }>("/accounts/:id/primary", async (request, reply) => {
    const row = await prisma.channelConnection.findUnique({ where: { id: request.params.id } });
    if (!row) return reply.code(404).send({ success: false, error: "Account not found" });
    if (!row.isActive) {
      return reply.code(409).send({ success: false, error: "This account is disconnected, so it cannot be the main account." });
    }
    // Work that names no account goes to the main one: with an ended sign-in nothing of it would arrive.
    if (SIGN_IN_ENDED_STATES.includes(row.authStatus)) {
      return reply.code(409).send({ success: false, error: "The sign-in of this account ended. Sign in again first, then make it the main account." });
    }
    const before = await prisma.channelConnection.findFirst({ where: { channelType: row.channelType, isPrimary: true }, select: { id: true, displayName: true, accountLabel: true } });
    if (before?.id === row.id) return reply.send({ success: true, before: row.id });

    // Order matters. `ChannelConnection_channelType_primary_key` is a partial
    // unique index on (channelType) WHERE isPrimary — so the outgoing primary
    // must be cleared BEFORE the incoming one is set, or the second write
    // collides with the first. Both in one transaction so a failure between them
    // cannot leave the channel with no primary at all, which is a state the
    // resolver's DECLARED scope would refuse to work with.
    await prisma.$transaction([
      prisma.channelConnection.updateMany({
        where: { channelType: row.channelType, isPrimary: true },
        data: { isPrimary: false },
      }),
      prisma.channelConnection.update({ where: { id: row.id }, data: { isPrimary: true } }),
    ]);

    logger.info("MAP.4 primary account changed", { channel: row.channelType, accountId: row.id });
    const nameOf = (account: { displayName: string | null; accountLabel: string | null } | null) => account?.accountLabel?.trim() || account?.displayName?.trim() || null;
    await prisma.auditLog.create({ data: {
      userId: (request as { authUser?: { id?: string } }).authUser?.id ?? null, ip: request.ip, entityType: "ChannelConnection", entityId: row.id, action: "main-account",
      before: { mainAccount: nameOf(before), name: nameOf(row) }, after: { mainAccount: nameOf(row), name: nameOf(row) }, metadata: { channel: row.channelType, was: before?.id ?? null },
    } });
    // `before`: the page offers the way back.
    return reply.send({ success: true, before: before?.id ?? null });
  });

  // ── MAP.4 — disconnect, without destroying anything ──────────────
  fastify.post<{ Params: { id: string } }>("/accounts/:id/disconnect", async (request, reply) => {
    const row = await prisma.channelConnection.findUnique({ where: { id: request.params.id } });
    if (!row) return reply.code(404).send({ success: false, error: "Account not found" });

    // Through the resolver, like every other "what accounts exist" question — a
    // direct findFirst/count here is indistinguishable, to the MAP.3 audit, from
    // the singleton assumption coming back. (Also avoids Prisma's `NOT` dropping
    // NULL rows, per reference_prisma_not_excludes_null.)
    const siblings = (await listActiveConnections(row.channelType)).filter(
      (c) => c.id !== row.id,
    ).length;
    if (row.isPrimary && siblings > 0) {
      return reply.code(409).send({
        success: false,
        error:
          "This is the main account of the channel. Make another account the main one first: " +
          "new listings and photos that name no account go to it.",
        code: "PRIMARY_ACCOUNT",
      });
    }

    if (row.managedBy === "env") {
      return reply.code(409).send({
        success: false,
        code: "ENV_MANAGED",
        error: "This account still uses environment credentials. Sign in through the channel first to replace them with a revocable grant.",
      });
    }

    // Deactivate; never delete. The rows that reference it (MAP.2a attributed
    // them) keep their attribution, so history still says which account it came
    // from — the FKs are ON DELETE SET NULL precisely so a delete could not
    // quietly erase that, and this path does not delete at all.
    // Tokens for OTHER accounts are untouched (feedback_preserve_sensitive_config).
    //
    // CX.0 (S11): every catalogue OAuth channel goes through the token service,
    // which attempts provider revocation when supported and always clears every
    // encrypted and legacy plaintext credential locally.
    let revokedAtChannel = false;
    const key = channelKeyOf(row.channelType);
    if (row.managedBy === "oauth" && key && tryGetChannelSpec(key)) {
      ({ revokedAtChannel } = await revoke(
        row.id,
        { kind: "operator", userId: (request as { authUser?: { id?: string } }).authUser?.id ?? null },
        "operator",
      ));
    } else {
      // Legacy, non-catalogue OAuth rows still lose all local credentials.
      await prisma.channelConnection.update({
        where: { id: row.id },
        data: {
          credentialsEnc: null,
          credentialsKeyId: null,
          accessToken: null,
          refreshToken: null,
          tokenExpiresAt: null,
          ebayAccessToken: null,
          ebayRefreshToken: null,
          ebayTokenExpiresAt: null,
          accessTokenExpiresAt: null,
          isActive: false,
          isPrimary: false,
          authStatus: "disconnected",
          lastSyncStatus: "FAILED",
          lastSyncError: "Disconnected by operator",
        },
      });
    }

    /**
     * P6.4 — say what actually happened at the CHANNEL, and where to finish the job.
     *
     * Measured 2026-09-21: of the five channels **only eBay declares a `revokeUrl`**.
     * For the other four this endpoint clears our credentials and the grant keeps
     * existing at the channel — the honest state, and one nothing said: this route
     * already returned `revokedAtChannel` and **no web caller read it**.
     *
     * So an operator saw "disconnected" for an account the channel still considers
     * connected, with nothing to click. `revokeHint` is that sentence and that link.
     */
    const spec = key ? tryGetChannelSpec(key) : null;
    const revokeHint = !revokedAtChannel ? (spec?.auth.revokeHint ?? null) : null;
    logger.info("MAP.4 account disconnected", { channel: row.channelType, accountId: row.id, revokedAtChannel });
    return reply.send({
      success: true,
      revokedAtChannel,
      // null when the channel really did revoke it — there is nothing left to do.
      revokeHint,
      blastRadius: await blastRadius(row.id),
    });
  });

  // ── BP.S1c/BP.S3 — sharing an account with another business, read-only or to publish ──
  //
  // These live under /api/accounts deliberately: the operator manages them on the
  // same Accounts tab, and the prefix is already mapped in permissions-manifest.ts.
  // The manifest entry for `/api/accounts/:id/grants` sits BEFORE the broad
  // `/api/accounts` one (first match wins) so the READ is not merely dashboard-level
  // — the list names other businesses.
  //
  // Authority is NOT in the route permission, which is role-based and knows nothing
  // about businesses. It is in the service (OWNER of both sides, re-read from live
  // membership) with RLS as the backstop.

  fastify.get<{ Params: { id: string } }>("/accounts/:id/grants", async (request, reply) =>
    respond(reply, async () => ({ success: true, grants: await listSharesFor(request.params.id) })),
  );

  /** Which of the accounts on this page belong to someone else. */
  fastify.get("/accounts/shared-with-me", async (_request, reply) =>
    respond(reply, async () => ({ success: true, shared: await listSharedWithCurrent() })),
  );

  fastify.post<{
    Params: { id: string };
    Body: { destinationWorkspaceId?: string; mode?: string; marketplaces?: unknown };
  }>("/accounts/:id/grants", async (request, reply) =>
    respond(reply, async () => ({
      success: true,
      grant: await shareAccount({
        connectionId: request.params.id,
        destinationWorkspaceId: String(request.body?.destinationWorkspaceId ?? ""),
        mode: request.body?.mode,
        marketplaces: request.body?.marketplaces,
      }),
    })),
  );

  // POST, not DELETE: revoking writes `revokedAt` and keeps the row, so the record
  // of who had access survives. A DELETE verb would promise otherwise.
  fastify.post<{ Params: { id: string; workspaceId: string } }>(
    "/accounts/:id/grants/:workspaceId/revoke",
    async (request, reply) =>
      respond(reply, async () => {
        const result = await revokeShare({ connectionId: request.params.id, workspaceId: request.params.workspaceId });
        // 404 rather than a silent success: "already revoked" and "no such grant"
        // look identical to the caller otherwise, and the UI would show a
        // confirmation for something it did not do.
        if (!result.revoked) throw new WorkspaceError("grant_not_found", "That share has already been revoked.", 404);
        return { success: true, revoked: true };
      }),
  );
};

/**
 * WorkspaceError carries the status and a sentence written for the operator.
 * Rethrowing anything else keeps an unexpected fault a 500 with a stack, rather
 * than a tidy 400 that hides it.
 */
async function respond<T extends object>(reply: FastifyReply, work: () => Promise<T>) {
  try {
    return reply.send(await work());
  } catch (error) {
    if (error instanceof WorkspaceError) {
      return reply.code(error.statusCode).send({ success: false, error: error.message, code: error.code });
    }
    throw error;
  }
}

export default accountsRoutes;
