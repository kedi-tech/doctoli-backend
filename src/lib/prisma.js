import { Prisma, PrismaClient } from '@prisma/client';

/** BigInt aggregate → JSON-safe integer GNF. */
export function gnf(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError('amount exceeds safe integer range');
  return n;
}

export function isUniqueViolation(err) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/** Retry an insert whose generated id may collide on a unique key. */
export async function withIdRetry(fn, attempts = 5) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!isUniqueViolation(err) || i >= attempts - 1) throw err;
    }
  }
}

/** Interactive transaction with a short timeout and serializable-safe defaults. */
export function tx(db, fn) {
  return db.$transaction(fn, { maxWait: 5_000, timeout: 15_000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
