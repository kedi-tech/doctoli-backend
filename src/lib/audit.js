/** JSON-safe snapshot (BigInt → number, Date → ISO). */
export function snapshot(value) {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
}

/** Audit log (§8): every staff write is attributable to a named person. */
export async function audit(
  db,
  entry,
) {
  await db.auditEntry.create({
    data: {
      actorId: entry.actor?.accountId ?? null,
      actorRole: entry.actor?.role ?? 'system',
      actorApp: entry.actor?.app ?? null,
      action: entry.action,
      subjectType: entry.subjectType,
      subjectId: entry.subjectId,
      before: snapshot(entry.before),
      after: snapshot(entry.after),
      ip: entry.ip ?? null,
    },
  });
}
