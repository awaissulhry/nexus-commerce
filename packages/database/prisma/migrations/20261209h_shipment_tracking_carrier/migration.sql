-- T8 (Outbound redesign, N2 / G9 / G23) — the real carrier of a shipment, for each channel's tracking upload.
--
-- `Shipment.trackingCarrier`: a key of the tracking-carrier registry (@nexus/shared/tracking-carriers, e.g. 'BRT',
-- 'POSTE_ITALIANE'), or the carrier's own name as free text when the registry does not list it. The Sendcloud label,
-- the Sendcloud webhook, the Buy Shipping label and PATCH /api/fulfillment/shipments/:id/tracking set it; the upload
-- builders send each channel the registry's name for it (before: carrierCode 'SENDCLOUD' / 'MANUAL' → Amazon "Other").
--
-- Additive only: one nullable column on an existing business-owned table. No policy change (the table's row-level
-- security covers every column). Backfill: MANUAL rows whose service name (the carrier the operator typed) is a name
-- the registry knows get its key; every other row keeps null (the builders fall back to the service name, then the
-- old value). The name list below is the registry's keys, labels, channel names and aliases, normalised to lower-case
-- letters and digits, as of this migration.

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "trackingCarrier" TEXT;

-- Backfill MANUAL rows from serviceName where it maps
UPDATE "Shipment" AS s
SET "trackingCarrier" = m.carrier_key
FROM (VALUES
    ('bartolini', 'BRT'),
    ('brt', 'BRT'),
    ('brtbartolini', 'BRT'),
    ('brtit', 'BRT'),
    ('chronopost', 'CHRONOPOST'),
    ('chronopostfr', 'CHRONOPOST'),
    ('chronopostfrance', 'CHRONOPOST'),
    ('colissimo', 'COLISSIMO'),
    ('laposte', 'COLISSIMO'),
    ('lapostecolissimo', 'COLISSIMO'),
    ('correos', 'CORREOS'),
    ('correoses', 'CORREOS'),
    ('correosspain', 'CORREOS'),
    ('dhl', 'DHL'),
    ('dhlde', 'DHL'),
    ('dhlecommerce', 'DHL'),
    ('dhlexpress', 'DHL'),
    ('dhlpaket', 'DHL'),
    ('dhlparcel', 'DHL'),
    ('dpd', 'DPD'),
    ('dpdde', 'DPD'),
    ('dpdfr', 'DPD'),
    ('dpdit', 'DPD'),
    ('dpdlocal', 'DPD'),
    ('dpdnl', 'DPD'),
    ('dpduk', 'DPD'),
    ('evri', 'EVRI'),
    ('evrihermesuk', 'EVRI'),
    ('hermesuk', 'EVRI'),
    ('myhermes', 'EVRI'),
    ('myhermesuk', 'EVRI'),
    ('federalexpress', 'FEDEX'),
    ('fedex', 'FEDEX'),
    ('fedexit', 'FEDEX'),
    ('gls', 'GLS'),
    ('glsde', 'GLS'),
    ('glses', 'GLS'),
    ('glseu', 'GLS'),
    ('glsfr', 'GLS'),
    ('glsgroup', 'GLS'),
    ('glsit', 'GLS'),
    ('glsitaly', 'GLS'),
    ('glsnl', 'GLS'),
    ('hermes', 'HERMES'),
    ('hermesde', 'HERMES'),
    ('hermesgermany', 'HERMES'),
    ('inpost', 'INPOST'),
    ('inpostes', 'INPOST'),
    ('inpostit', 'INPOST'),
    ('inpostpaczkomaty', 'INPOST'),
    ('inpostpl', 'INPOST'),
    ('inpostuk', 'INPOST'),
    ('paczkomaty', 'INPOST'),
    ('mondialrelay', 'MONDIAL_RELAY'),
    ('mondialrelayfr', 'MONDIAL_RELAY'),
    ('crono', 'POSTE_ITALIANE'),
    ('poste', 'POSTE_ITALIANE'),
    ('postedelivery', 'POSTE_ITALIANE'),
    ('postedeliverybusiness', 'POSTE_ITALIANE'),
    ('posteitaliane', 'POSTE_ITALIANE'),
    ('ptcrono', 'POSTE_ITALIANE'),
    ('postnl', 'POSTNL'),
    ('postnlinternational', 'POSTNL'),
    ('royalmail', 'ROYAL_MAIL'),
    ('royalmailv2', 'ROYAL_MAIL'),
    ('sda', 'SDA'),
    ('sdait', 'SDA'),
    ('sdaitaly', 'SDA'),
    ('seur', 'SEUR'),
    ('seures', 'SEUR'),
    ('spanishseur', 'SEUR'),
    ('tnt', 'TNT'),
    ('tntexpress', 'TNT'),
    ('tntit', 'TNT'),
    ('ups', 'UPS'),
    ('upsde', 'UPS'),
    ('upsit', 'UPS'),
    ('upsstandard', 'UPS')
) AS m(name_norm, carrier_key)
WHERE s."carrierCode" = 'MANUAL'
  AND s."trackingCarrier" IS NULL
  AND s."serviceName" IS NOT NULL
  AND regexp_replace(lower(s."serviceName"), '[^a-z0-9]', '', 'g') = m.name_norm;
