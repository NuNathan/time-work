import { expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import { setup } from './setup';

// users.canLinkBanks: only accounts with it set can connect a bank.

test('connecting a bank needs canLinkBanks on the account', async () => {
  const { t, as, person } = setup();
  const ana = await person('Ana Lopez');
  const closed = 'Bank connections aren’t turned on for your account.';

  expect((await as(ana).query(api.bank.overview, {}))?.allowed).toBe(false);
  await expect(as(ana).action(api.plaid.createLinkToken, {})).rejects.toThrow(closed);
  await expect(
    as(ana).action(api.plaid.exchangePublicToken, {
      publicToken: 'public-sandbox-x',
      settings: { balances: true, transactions: true, pay: true, household: false },
    }),
  ).rejects.toThrow(closed);

  await t.run((ctx) => ctx.db.patch('users', ana, { canLinkBanks: true }));
  expect((await as(ana).query(api.bank.overview, {}))?.allowed).toBe(true);
});
