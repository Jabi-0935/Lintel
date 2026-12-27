/**
 * Feature flags controlled via Vite environment variables.
 * Set `VITE_FEATURE_DOCUMENTS=1` to re-enable the Documents & S3 upload UI.
 */
export const FEATURE_DOCUMENTS = import.meta.env.VITE_FEATURE_DOCUMENTS === '1';
