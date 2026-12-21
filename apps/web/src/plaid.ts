import { useState } from 'react';
import { useAction } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import type { BankSettings } from './bank-data';

// Plaid Link: the window where someone picks their bank and signs in to it.
// It runs on Plaid's site in a frame, so their bank password never reaches
// Timework. The script is loaded only when someone connects a bank.

const SCRIPT = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';

type LinkMetadata = { institution: { name: string; institution_id: string } | null };
type LinkHandler = { open(): void; exit(): void; destroy(): void };
declare global {
  interface Window {
    Plaid?: {
      create(options: {
        token: string;
        onSuccess(publicToken: string, metadata: LinkMetadata): void;
        onExit(error: { display_message?: string | null; error_message?: string } | null): void;
      }): LinkHandler;
    };
  }
}

let loading: Promise<void> | null = null;
function loadLink() {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('Couldn’t load Plaid. Check your connection and try again.'));
    };
    document.head.append(script);
  });
  return loading;
}

const message = (e: unknown) =>
  e instanceof ConvexError
    ? String(e.data)
    : e instanceof Error && e.message.startsWith('Couldn’t')
      ? e.message
      : 'Couldn’t reach the server. Check your connection and try again.';

/** Waits for the person to finish in Plaid Link. Resolves with the public token, or null if they left. */
function runLink(token: string) {
  return new Promise<string | null>((resolve, reject) => {
    const handler = window.Plaid!.create({
      token,
      onSuccess: (publicToken) => {
        handler.destroy();
        resolve(publicToken);
      },
      onExit: (error) => {
        handler.destroy();
        if (error) reject(new ConvexError(error.display_message ?? 'The bank sign-in didn’t finish.'));
        else resolve(null);
      },
    });
    handler.open();
  });
}

/**
 * Connects a new bank with the chosen settings, or with `item`, signs in to a
 * connected bank again. Resolves true once it's connected.
 */
export function usePlaidLink() {
  const createLinkToken = useAction(api.plaid.createLinkToken);
  const exchange = useAction(api.plaid.exchangePublicToken);
  const relinked = useAction(api.plaid.relinked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open(
    options: { settings: BankSettings } | { item: Id<'plaidItems'> },
  ) {
    setBusy(true);
    setError('');
    try {
      const [token] = await Promise.all([
        createLinkToken('settings' in options ? {} : { item: options.item }),
        loadLink(),
      ]);
      const publicToken = await runLink(token);
      if (!publicToken) return false;
      if ('settings' in options) await exchange({ publicToken, settings: options.settings });
      else await relinked({ item: options.item });
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { open, busy, error, clearError: () => setError('') };
}
