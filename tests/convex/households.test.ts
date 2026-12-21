import { describe, expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import { setup } from './setup';

// convex/households.ts and the household budget's edit lock in convex/budgets.ts.

const budget = (name: string) => ({
  income: { source: 'tracked' as const },
  categories: [{ id: 'rent', name, amount: 1500, kind: 'spending' as const, split: { mode: 'equal' as const } }],
});

async function household() {
  const { t, as, person } = setup();
  const anaId = await person('Ana Lee');
  const benId = await person('Ben Roy');
  const ana = as(anaId);
  const ben = as(benId);
  await ana.mutation(api.households.create, { name: 'Home' });
  const { code } = (await ana.query(api.households.mine, {}))!;
  await ben.mutation(api.households.join, { code });
  await ana.mutation(api.households.approve, { userId: benId });
  return { t, ana, ben, anaId, benId };
}

describe('households', () => {
  test('when the creator leaves the next member takes over, and the last to leave deletes it', async () => {
    const { t, ana, ben, benId } = await household();
    await ana.mutation(api.budgets.save, { scope: 'household', budget: budget('Rent') });
    await ana.mutation(api.households.leave, {});
    const mine = await ben.query(api.households.mine, {});
    expect(mine!.members.map((m) => m.userId)).toEqual([benId]);
    expect(mine!.isOwner).toBe(true);
    await ben.mutation(api.households.leave, {});
    const left = await t.run(async (ctx) => ({
      households: await ctx.db.query('households').collect(),
      budgets: await ctx.db.query('budgets').collect(),
    }));
    expect(left).toEqual({ households: [], budgets: [] });
  });
});

describe('shared costs edit lock', () => {
  test('one member edits at a time, and others can’t save meanwhile', async () => {
    const { ana, ben } = await household();
    expect(await ana.mutation(api.budgets.startEditing, {})).toMatchObject({ ok: true });
    expect(await ben.mutation(api.budgets.startEditing, {})).toEqual({ ok: false, name: 'Ana' });
    expect(await ben.query(api.budgets.editor, {})).toMatchObject({ name: 'Ana', mine: false });
    await expect(
      ben.mutation(api.budgets.save, { scope: 'household', budget: budget('Hydro'), version: 0 }),
    ).rejects.toThrow(/Ana is editing/);
    await expect(
      ben.mutation(api.budgets.moveToHousehold, {
        lines: [{ id: 'gym', name: 'Gym', amount: 50, kind: 'spending' }],
      }),
    ).rejects.toThrow(/Ana is editing/);
    // Saving releases the lock.
    await ana.mutation(api.budgets.save, { scope: 'household', budget: budget('Rent'), version: 0 });
    expect(await ben.query(api.budgets.editor, {})).toBeNull();
    expect(await ben.mutation(api.budgets.startEditing, {})).toMatchObject({ ok: true });
  });

  test('an edit started before someone else’s save can’t overwrite it', async () => {
    const { ana, ben } = await household();
    // Ben started editing at version 0, then his lock lapsed and Ana saved.
    await ana.mutation(api.budgets.save, { scope: 'household', budget: budget('Rent'), version: 0 });
    await expect(
      ben.mutation(api.budgets.save, { scope: 'household', budget: budget('Hydro'), version: 0 }),
    ).rejects.toThrow(/changed after you started editing/);
    const saved = await ben.query(api.budgets.get, { scope: 'household' });
    expect(saved).toMatchObject({ version: 1, categories: [{ name: 'Rent' }] });
  });

  test('a lock nobody renews runs out', async () => {
    const { t, ana, ben } = await household();
    await ana.mutation(api.budgets.startEditing, {});
    await t.run(async (ctx) => {
      const lock = (await ctx.db.query('budgetLocks').first())!;
      await ctx.db.patch('budgetLocks', lock._id, { until: Date.now() - 1 });
    });
    expect(await ben.mutation(api.budgets.startEditing, {})).toMatchObject({ ok: true });
  });

  test('a member who left no longer holds the lock', async () => {
    const { ana, ben } = await household();
    await ben.mutation(api.budgets.startEditing, {});
    await ben.mutation(api.households.leave, {});
    expect(await ana.mutation(api.budgets.startEditing, {})).toMatchObject({ ok: true });
  });

  test('joining waits for the owner, who can approve or decline', async () => {
    const { as, person } = setup();
    const anaId = await person('Ana Lee');
    const benId = await person('Ben Roy');
    const camId = await person('Cam Diaz');
    const [ana, ben, cam] = [as(anaId), as(benId), as(camId)];
    await ana.mutation(api.households.create, { name: 'Home' });
    const { code } = (await ana.query(api.households.mine, {}))!;
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

    expect(await ben.mutation(api.households.join, { code: code.toLowerCase() })).toEqual({
      ok: true,
      householdName: 'Home',
    });
    await cam.mutation(api.households.join, { code });
    // Waiting isn't membership.
    expect(await ben.query(api.households.mine, {})).toBeNull();
    expect(await ben.query(api.households.pending, {})).toEqual({ householdName: 'Home' });
    const mine = (await ana.query(api.households.mine, {}))!;
    expect(mine.members.map((m) => m.userId)).toEqual([anaId]);
    expect(mine.requests.map((r) => r.fullName)).toEqual(['Ben Roy', 'Cam Diaz']);

    await ana.mutation(api.households.approve, { userId: benId });
    expect((await ben.query(api.households.mine, {}))!.members).toHaveLength(2);
    expect(await ben.query(api.households.pending, {})).toBeNull();
    // Only the owner sees and answers requests.
    expect((await ben.query(api.households.mine, {}))!.requests).toEqual([]);
    await expect(ben.mutation(api.households.approve, { userId: camId })).rejects.toThrow(
      /Only the person who created/,
    );

    await ana.mutation(api.households.decline, { userId: camId });
    expect(await cam.query(api.households.pending, {})).toBeNull();
    expect(await cam.query(api.households.mine, {})).toBeNull();
    await expect(ana.mutation(api.households.approve, { userId: camId })).rejects.toThrow(
      /request is gone/,
    );
  });

  test('a person can cancel their request, and wrong codes are rate limited', async () => {
    const { as, person } = setup();
    const ana = as(await person('Ana Lee'));
    const benId = await person('Ben Roy');
    const ben = as(benId);
    await ana.mutation(api.households.create, { name: 'Home' });
    const { code } = (await ana.query(api.households.mine, {}))!;
    await ben.mutation(api.households.join, { code });
    await ben.mutation(api.households.cancelRequest, {});
    expect((await ana.query(api.households.mine, {}))!.requests).toEqual([]);

    for (let i = 0; i < 10; i++) {
      const wrong = await ben.mutation(api.households.join, { code: 'ZZZZZZZZ' });
      expect(wrong).toEqual({ ok: false, error: expect.stringMatching(/No household/) });
    }
    const limited = await ben.mutation(api.households.join, { code });
    expect(limited).toEqual({ ok: false, error: expect.stringMatching(/Too many wrong codes/) });
  });

  test('deleting the household drops its waiting requests', async () => {
    const { t, as, person } = setup();
    const ana = as(await person('Ana Lee'));
    const ben = as(await person('Ben Roy'));
    await ana.mutation(api.households.create, { name: 'Home' });
    const { code } = (await ana.query(api.households.mine, {}))!;
    await ben.mutation(api.households.join, { code });
    await ana.mutation(api.households.leave, {});
    expect(await t.run((ctx) => ctx.db.query('joinRequests').collect())).toEqual([]);
    expect(await ben.query(api.households.pending, {})).toBeNull();
  });
});
