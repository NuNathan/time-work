import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { internal } from './_generated/api';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { syncTables, tables, type SyncData, type SyncTable } from './schema';
import { canView } from './households';

// A push holds at most MAX_PUSH records, and a pull page at most PAGE per table.
// Records written by one push share a commit timestamp, so keeping MAX_PUSH
// below PAGE lets a page always end between two pushes.
export const MAX_PUSH = 100;
const PAGE = 250;

const change = (table: SyncTable) =>
  v.object({
    table: v.literal(table),
    id: v.string(),
    editedAt: v.number(),
    data: v.union(tables[table], v.null()),
  });
const changeValidator = v.union(...syncTables.map(change));
type Change = {
  [T in SyncTable]: { table: T; id: string; editedAt: number; data: SyncData[T] | null };
}[SyncTable];

const cursorValidator = v.object({
  workplaces: v.int64(),
  tasks: v.int64(),
  hours: v.int64(),
  extra: v.int64(),
});

async function requireUser(ctx: QueryCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError('Sign in to sync your data.');
  return userId;
}

function findRecord(ctx: QueryCtx, userId: Id<'users'>, table: SyncTable, id: string) {
  return ctx.db
    .query(table)
    .withIndex('by_user_record', (q) => q.eq('userId', userId).eq('id', id))
    .unique();
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Saves a device's changes. When the server already holds a newer edit of a
 * record, that record is left alone and returned so the device can adopt it.
 */
export const push = mutation({
  args: { changes: v.array(changeValidator) },
  returns: v.object({ rejected: v.array(changeValidator) }),
  handler: async (ctx: MutationCtx, { changes }) => {
    const userId = await requireUser(ctx);
    if (changes.length > MAX_PUSH) throw new ConvexError('Too many changes in one sync.');
    const rejected: Change[] = [];
    for (const c of changes as Change[]) {
      const existing = await findRecord(ctx, userId, c.table, c.id);
      if (existing && existing.editedAt > c.editedAt) {
        rejected.push({
          table: c.table,
          id: c.id,
          editedAt: existing.editedAt,
          data: existing.data,
        } as Change);
        continue;
      }
      if (existing) {
        if (same(existing.data, c.data)) continue;
        await ctx.db.patch(c.table, existing._id, {
          data: c.data,
          editedAt: c.editedAt,
          updatedAt: ctx.db.vars.commitTs,
        } as never);
        // Pay added from bank deposits depends on these; redo it to match.
        if (c.table === 'workplaces' && existing.data && c.data) {
          const before = existing.data as SyncData['workplaces'];
          const after = c.data as SyncData['workplaces'];
          if (
            !!before.takeHome !== !!after.takeHome ||
            (before.employment ?? 'employee') !== (after.employment ?? 'employee')
          )
            await ctx.scheduler.runAfter(0, internal.bankStore.redoWorkplace, {
              userId,
              workplaceId: c.id,
            });
        }
      } else if (c.data !== null) {
        await ctx.db.insert(c.table, {
          userId,
          id: c.id,
          editedAt: c.editedAt,
          data: c.data,
          updatedAt: ctx.db.vars.commitTs,
        } as never);
      }
    }
    return { rejected };
  },
});

/**
 * Records committed after each table's cursor, oldest first, with the cursor
 * to ask for next. `userId` reads another member of the caller's household,
 * for the website. Signed-out callers, and anyone else, get null.
 */
export const pull = query({
  args: { since: cursorValidator, userId: v.optional(v.id('users')) },
  returns: v.union(
    v.null(),
    v.object({ changes: v.array(changeValidator), cursor: cursorValidator, more: v.boolean() }),
  ),
  handler: async (ctx, args) => {
    const { since } = args;
    const me = await getAuthUserId(ctx);
    if (me === null) return null;
    const userId = args.userId ?? me;
    if (!(await canView(ctx, me, userId))) return null;
    const changes: Change[] = [];
    const cursor = { ...since };
    let more = false;
    for (const table of syncTables) {
      const rows = await ctx.db
        .query(table)
        .withIndex('by_user_updated', (q) => q.eq('userId', userId).gt('updatedAt', since[table]))
        .take(PAGE);
      let page = rows;
      if (rows.length === PAGE) {
        // Leave out the last push's records if the page cut through them.
        const last = rows[rows.length - 1].updatedAt;
        page = rows.filter((row) => row.updatedAt !== last);
        more = true;
      }
      for (const row of page)
        changes.push({ table, id: row.id, editedAt: row.editedAt, data: row.data } as Change);
      if (page.length) cursor[table] = page[page.length - 1].updatedAt as bigint;
    }
    return { changes, cursor, more };
  },
});
