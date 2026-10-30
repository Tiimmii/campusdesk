export function isIndeterminateInvitationProviderError(error: unknown): boolean;

export function shouldAttemptExistingUserReconciliation(
  error: unknown,
): boolean;

export function isInvitationRecoveryAvailable(input: {
  invitationStatus: string;
  lastOutcome: string | null;
  lastAttemptAt: string | null;
  now?: number;
}): boolean;

export function retryInvitationFinalization<T>(
  operation: () => Promise<T>,
  isSuccessful: (result: T) => boolean,
  maxAttempts?: number,
  delay?: (milliseconds: number) => Promise<void>,
): Promise<T>;
