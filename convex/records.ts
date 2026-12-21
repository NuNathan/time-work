// Reads and writes the synced tables (workplaces, tasks, hours, extra). Every
// write stamps `updatedAt` with the commit time, so devices pull the change.
// No Convex functions are defined here.
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import type { SyncData, SyncTable } from './schema';

export function findRecord(ctx: QueryCtx, userId: Id<'users'>, table: SyncTable, id: string) {
  return ctx.db
    .query(table)
    .withIndex('by_user_record', (q) => q.eq('userId', userId).eq('id', id))
    .unique();
}

/**
 * Saves a record; `data: null` deletes it. Pass `existing` when the row was
 * already read (or null when there is none) to skip looking it up again.
 */
export async function writeRecord<T extends SyncTable>(
  ctx: MutationCtx,
  userId: Id<'users'>,
  table: T,
  id: string,
  data: SyncData[T] | null,
  { editedAt = Date.now(), existing }: { editedAt?: number; existing?: { _id: Id<T> } | null } = {},
) {
  const row = existing === undefined ? await findRecord(ctx, userId, table, id) : existing;
  const fields = { data, editedAt, updatedAt: ctx.db.vars.commitTs };
  // `as never`: TypeScript can't match a field set to one table of the union.
  if (row) await ctx.db.patch(table, row._id as never, fields as never);
  else await ctx.db.insert(table, { userId, id, ...fields } as never);
}
