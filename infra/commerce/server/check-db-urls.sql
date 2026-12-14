-- Addresses the DATABASE holds that still name Railway (env-check.sh covers the settings files). The channel apps'
-- OAuth redirect URIs live in "ChannelApp" rows, not in a variable: each one listed here is changed on the move day,
-- together with the channel's own console (the move plan). Read-only.
--
--   docker compose --env-file SETTINGS -f compose.yml exec -T postgres \
--     psql -X -U postgres -d nexus_production -f - < check-db-urls.sql
--
-- Prints channel keys and redirect URIs (public addresses, no secret). 0 rows in the first list = nothing to change.
\pset footer off
\echo 'ChannelApp redirect URIs that name Railway:'
SELECT "channelKey", environment, uri AS redirect_uri
  FROM "ChannelApp", unnest("redirectUris") AS uri
 WHERE uri ~* '(railway\.(app|internal)|rlwy\.net)'
 ORDER BY 1, 2, 3;

\echo 'ChannelApp rows whose "extra" settings name Railway (values not shown):'
SELECT "channelKey", environment
  FROM "ChannelApp"
 WHERE coalesce(extra::text, '') ~* '(railway\.(app|internal)|rlwy\.net)'
 ORDER BY 1, 2;

SELECT count(*) AS channel_apps_naming_railway
  FROM "ChannelApp"
 WHERE array_to_string("redirectUris", ' ') ~* '(railway\.(app|internal)|rlwy\.net)'
    OR coalesce(extra::text, '') ~* '(railway\.(app|internal)|rlwy\.net)';
