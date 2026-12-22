export type ExitCode = 0 | 1 | 2 | 3 | 4 | 5 | 130;

export const EXIT = {
  ok: 0,
  failure: 1,
  usage: 2,
  stepLimit: 3,
  loopGuard: 4,
  blocked: 5,
  cancelled: 130,
} as const satisfies Record<string, ExitCode>;

/** A CLI error with a stable code, exit code, and a next step for the user. */
export class NozyError extends Error {
  readonly code: string;
  readonly exitCode: ExitCode;
  readonly suggestion: string | undefined;

  constructor(code: string, message: string, exitCode: ExitCode = 1, suggestion?: string) {
    super(message);
    this.name = "NozyError";
    this.code = code;
    this.exitCode = exitCode;
    this.suggestion = suggestion;
  }
}

export class ProviderError extends NozyError {
  readonly status: number | undefined;
  readonly retryable: boolean;

  constructor(message: string, status?: number, retryable = false) {
    super(status === 401 || status === 403 ? "PROVIDER_AUTH" : "PROVIDER_ERROR", message, 1, nextStepForStatus(status));
    this.name = "ProviderError";
    this.status = status;
    this.retryable = retryable;
  }
}

function nextStepForStatus(status: number | undefined): string | undefined {
  if (status === 401 || status === 403) return "Check the API key for this provider, then try again.";
  if (status === 429) return "Wait a moment or switch to another model with --model.";
  if (status !== undefined && status >= 500) return "The provider is having trouble. Try again later.";
  return undefined;
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof error === "object" && error !== null && "name" in error && (error as { name?: string }).name === "AbortError")
  );
}
