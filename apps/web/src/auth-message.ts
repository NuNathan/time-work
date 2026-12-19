import type {
  useSignInWithUsernamePassword,
  useSignUpWithUsernamePassword,
} from '@convex-dev/auth/methods/username-password/react';

type SignUpResult = Awaited<ReturnType<ReturnType<typeof useSignUpWithUsernamePassword>['signUp']>>;
type SignInResult = Awaited<ReturnType<ReturnType<typeof useSignInWithUsernamePassword>['signIn']>>;
export type AuthError =
  | Extract<SignUpResult, { status: 'error' }>['userError']
  | Extract<SignInResult, { status: 'error' }>['userError'];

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
    case 'RATE_LIMITED':
      return `Too many attempts. Try again in ${Math.ceil(error.retryAfterMs / 1000)} seconds.`;
    case 'OTHER_ERROR':
      return 'Couldn’t reach the server. Check your connection and try again.';
    default:
      error satisfies never;
      return 'Something went wrong. Try again.';
  }
}
