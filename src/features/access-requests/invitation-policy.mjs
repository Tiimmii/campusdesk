export function isIndeterminateInvitationProviderError(error) {
  if (!error || typeof error !== "object") {
    return false;
  }

  return (
    error.name === "AuthRetryableFetchError" ||
    error.name === "AuthUnknownError" ||
    error.status === 0 ||
    error.status === 408 ||
    error.status === 429 ||
    (typeof error.status === "number" && error.status >= 500)
  );
}

export function shouldAttemptExistingUserReconciliation(error) {
  return (
    Boolean(error) &&
    typeof error === "object" &&
    (error.code === "email_exists" || error.code === "user_already_exists")
  );
}

export function isInvitationRecoveryAvailable(input) {
  if (input.invitationStatus !== "pending" || !input.lastAttemptAt) {
    return false;
  }

  const attemptTime = Date.parse(input.lastAttemptAt);
  if (!Number.isFinite(attemptTime)) {
    return false;
  }

  const age = (input.now ?? Date.now()) - attemptTime;
  if (input.lastOutcome === "claimed" || input.lastOutcome === "unknown") {
    return age >= 15 * 60 * 1000;
  }

  return input.lastOutcome === "pending" && age >= 24 * 60 * 60 * 1000;
}

export async function retryInvitationFinalization(
  operation,
  isSuccessful,
  maxAttempts = 3,
  delay = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
) {
  let result = await operation();

  for (
    let attempt = 1;
    attempt < maxAttempts && !isSuccessful(result);
    attempt += 1
  ) {
    await delay(100 * 2 ** (attempt - 1));
    result = await operation();
  }

  return result;
}
