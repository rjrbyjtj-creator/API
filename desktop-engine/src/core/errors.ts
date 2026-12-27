export type ErrorCode =
  | "CONFIG" | "INVALID_INPUT" | "UNKNOWN_TOOL" | "BLOCKED" | "DENIED" | "TIMEOUT" | "CANCELLED"
  | "BUSY" | "USER_ABORT" | "UNAUTHORIZED" | "RATE_LIMITED" | "BACKEND" | "PROTOCOL" | "DRIVER" | "STATE" | "OUTCOME_UNKNOWN";

export class ReplicError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = "ReplicError";
  }
}

export const toReplicError = (error: unknown, fallback: ErrorCode = "DRIVER"): ReplicError =>
  error instanceof ReplicError ? error : new ReplicError(fallback, error instanceof Error ? error.message : String(error));

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
