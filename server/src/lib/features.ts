/** Plan features — the one list (STANDARD.md §3.3). Plans switch them on; a missing feature is hidden, not disabled. */
export const FEATURES = {
  legalHolds: 'Legal holds',
  sso: 'Single sign-on (SSO) and SCIM',
  auditorRole: 'Auditor role',
  prioritySupport: 'Priority support',
} as const;

export type Feature = keyof typeof FEATURES;
export type FeatureSet = Partial<Record<Feature, boolean>>;

/** Only known features, as booleans. */
export function resolveFeatures(raw: Record<string, unknown> | null | undefined): Record<Feature, boolean> {
  return Object.fromEntries((Object.keys(FEATURES) as Feature[]).map((f) => [f, raw?.[f] === true])) as Record<Feature, boolean>;
}
