// Part 4: the HTTP status for a PostgreSQL error, from its SQLSTATE code
// (error.code): a unique violation is 409, a foreign key violation 404 and
// a check violation 400. Anything else is null.
export function httpStatusFor(error: unknown): number | null {
  return null;
}
