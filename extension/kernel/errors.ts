export type ErrorCode =
  | 'CATALOG_UNAVAILABLE' | 'CATALOG_EXPIRED' | 'CATALOG_ROLLBACK'
  | 'SIGNATURE_INVALID' | 'ARTIFACT_INVALID' | 'HOST_INCOMPATIBLE' | 'APP_UNAVAILABLE'
  | 'CORE_CONFIG_UNAVAILABLE' | 'TASK_INTERRUPTED' | 'TASK_PAUSED' | 'TASK_STEP_FAILED' | 'STORAGE_WRITE_FAILED';

export class PlatformError extends Error {
  constructor(public readonly code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}
