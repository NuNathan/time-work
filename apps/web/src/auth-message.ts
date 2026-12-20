import type { FunctionReturnType } from 'convex/server';
import type { api } from '@backend/_generated/api';

type Failure<F> = Extract<F, { status: 'error' }> extends { userError: infer E } ? E : never;
export type AuthError =
  | Failure<FunctionReturnType<typeof api.auth.signUp>>
  | Failure<FunctionReturnType<typeof api.auth.signIn>>
  | Failure<FunctionReturnType<typeof api.auth.signInWithCode>>;

// Same wording as the phone app (apps/mobile/components/work/account.tsx).
export function authMessage(error: AuthError): string {
  switch (error.error) {
    case 'INVALID_CREDENTIALS':
    case 'USER_NOT_FOUND':
      return 'That email and password don’t match an account.';
    case 'USERNAME_TAKEN':
      return 'This email is already registered. Try signing in.';
    case 'USERNAME_TOO_SHORT':
    case 'USERNAME_TOO_LONG':
    case 'USERNAME_HAS_SURROUNDING_WHITESPACE':
    case 'USERNAME_HAS_INVALID_CHARACTERS':
      return 'Enter a valid email address using up to 100 characters.';
    case 'PASSWORD_TOO_SHORT':
      return `Use at least ${error.minimumLength} characters for your password.`;
    case 'PASSWORD_TOO_LONG':
      return `Use at most ${error.maximumLength} characters for your password.`;
    case 'PASSWORD_HAS_SURROUNDING_WHITESPACE':
      return 'Remove the spaces before or after your password.';
    case 'PASSWORD_TOO_COMMON':
      return 'That password is too common. Choose a less predictable one.';
    case 'WRONG_CODE':
      return 'That code didn’t work. Enter the current code from your authenticator app, or a recovery code.';
    case 'EXPIRED':
      return 'Sign-in timed out. Enter your password again.';
    case 'RATE_LIMITED':
      return `Too many attempts. Try again in ${Math.ceil(error.retryAfterMs / 1000)} seconds.`;
    default:
      error satisfies never;
      return 'Something went wrong. Try again.';
  }
}
