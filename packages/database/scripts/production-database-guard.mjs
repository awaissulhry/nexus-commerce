/**
 * The name the self-hosted production database carries, and the one check every loopback-trusting test or seed
 * makes before it writes.
 *
 * Why: "the host is loopback" used to mean "this is a scratch server". Once production runs in Docker on a
 * machine of ours (or is reached through an SSH tunnel), production IS loopback. Its database is named
 * `nexus_production`, a name that matches no test rule (`nexus_development` or a name containing `test`), and a
 * script that is about to create, drop or seed anything first asks the SERVER whether it holds that database. If
 * it does, the script stops before its first write — even when it would only touch a database or schema of its
 * own, because creating roles and databases on the production server is not a test's business either.
 *
 * Plain JavaScript with no dependencies, so the API's test helpers, this package's tests and the web e2e seed
 * share the one rule.
 */
export const PRODUCTION_DATABASE_NAME = 'nexus_production'

/** True when the database NAME itself is production. Pure; opens nothing. */
export function isProductionDatabaseName(name) {
  return typeof name === 'string' && name.trim().toLowerCase() === PRODUCTION_DATABASE_NAME
}

/**
 * Ask the server behind `client` (anything with a pg-style `query(sql, params)`) whether it holds the production
 * database, and throw if it does. `label` names the caller in the refusal.
 */
export async function refuseProductionServer(client, label = 'this script') {
  const result = await client.query('SELECT 1 FROM pg_database WHERE lower(datname) = $1', [PRODUCTION_DATABASE_NAME])
  if (result.rowCount > 0) {
    throw new Error(
      `REFUSED: ${label} is connected to a PostgreSQL server that holds the database "${PRODUCTION_DATABASE_NAME}". ` +
      'That is the PRODUCTION server, even though it answers on loopback. Nothing was written. ' +
      'Point it at a local development or disposable test server instead.',
    )
  }
}
