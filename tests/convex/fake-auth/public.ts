import { queryGeneric } from 'convex/server';
import { v } from 'convex/values';

// Stands in for Convex Auth's core component in tests. getAuthUserId asks it
// who a session belongs to; here a session id is the user's id, so a test
// calls as a user with t.withIdentity({ subject: userId }).
export const getSession = queryGeneric({
  args: { sessionId: v.string() },
  handler: async (_ctx, { sessionId }) => ({ userId: sessionId }),
});
