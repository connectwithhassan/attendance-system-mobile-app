/**
 * Firestore Security Rules Verification Specification (Dirty Dozen + Owner Access)
 * Matches /firebase-blueprint.json and /firestore.rules for TMS Ultimate.
 */

export interface RuleTestCase {
  name: string;
  actor: 'anonymous' | 'unverified_owner' | 'verified_owner' | 'other_verified_user';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const FIRESTORE_RULE_TEST_MATRIX: RuleTestCase[] = [
  {
    name: '1. Unauthenticated read of workspace is denied',
    actor: 'anonymous',
    operation: 'get',
    path: '/workspaces/user_a',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified email owner cannot read or write workspace',
    actor: 'unverified_owner',
    operation: 'get',
    path: '/workspaces/user_a',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Cross-tenant read of another HR manager employees is denied',
    actor: 'other_verified_user',
    operation: 'list',
    path: '/workspaces/user_a/employees',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Cross-tenant write into another workspace is denied',
    actor: 'other_verified_user',
    operation: 'create',
    path: '/workspaces/user_a/employees/1',
    payload: { ownerId: 'user_b', userId: 1, name: 'Hijack' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Listing root /workspaces collection is denied',
    actor: 'verified_owner',
    operation: 'list',
    path: '/workspaces',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Undeclared extra fields (mass assignment) rejected on workspace create',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a',
    payload: { ownerId: 'user_a', role: 'superadmin', companyName: 'Acme' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Forged client timestamp rejected on employee create',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a/employees/1',
    payload: { ownerId: 'user_a', userId: 1, name: 'Ali', updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Oversized string field (>100 chars) rejected on employee name',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a/employees/1',
    payload: { ownerId: 'user_a', userId: 1, name: 'A'.repeat(150) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Oversized punches array (>6 items) rejected on manual adjustment',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a/adjustments/1_2026-12-01',
    payload: {
      ownerId: 'user_a',
      userId: 1,
      date: '2026-12-01',
      mode: 'MANUAL_PUNCHES',
      punches: ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00'],
      reason: 'Overflow',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Oversized punch batch (>220 timestamps) rejected on punchBatches',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a/punchBatches/2026-12_1',
    payload: {
      ownerId: 'user_a',
      month: '2026-12',
      userId: 1,
      timestamps: Array.from({ length: 221 }, () => '2026-12-01T09:00'),
      source: 'zkteco',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Immutable ownerId / createdAt mutation rejected on workspace update',
    actor: 'verified_owner',
    operation: 'update',
    path: '/workspaces/user_a',
    payload: { ownerId: 'user_b' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Invalid doc ID path traversal rejected',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a/holidays/bad$id',
    payload: { ownerId: 'user_a', date: '2026-12-25', name: 'Holiday' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '13. Verified owner valid workspace create succeeds',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a',
    expected: 'ALLOW',
  },
  {
    name: '14. Verified owner valid subcollection read/write under existing workspace succeeds',
    actor: 'verified_owner',
    operation: 'create',
    path: '/workspaces/user_a/employees/1',
    expected: 'ALLOW',
  },
];
