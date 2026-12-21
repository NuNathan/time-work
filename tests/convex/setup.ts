/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { defineSchema } from 'convex/server';
import schema from '../../convex/schema';
import type { Id } from '../../convex/_generated/dataModel';

// Tests run the real functions in convex/ against an in-memory backend.
const modules = import.meta.glob([
  '../../convex/**/*.{ts,js}',
  '!../../convex/**/*.d.ts',
]);
const authModules = import.meta.glob('./fake-auth/**/*.ts');

// Bank data is sealed with this key. Any 64 hex characters do for tests.
process.env.BANK_DATA_KEY = 'ab'.repeat(32);

export function setup() {
  const t = convexTest(schema, modules);
  t.registerComponent('auth', defineSchema({}), authModules);
  rateLimiter.register(t);
  /** Calls functions as this person. */
  const as = (userId: Id<'users'>) => t.withIdentity({ subject: userId });
  const person = (fullName: string) =>
    t.run((ctx) => ctx.db.insert('users', { fullName, province: 'ON' }));
  return { t, as, person };
}

export const noCursor = { workplaces: 0n, tasks: 0n, hours: 0n, extra: 0n };
