// Shared domain errors keep API behavior identical across database adapters.
export class IdempotencyConflictError extends Error {}
export class RegistrationCooldownError extends Error {}
export class EmailVerificationError extends Error {}
export class InventoryUnavailableError extends Error {}
