# TMS Ultimate — Firestore Security Specification (Phase 0)

## 1. Data Invariants & Relationship Mapping
- **Master Source of Truth**: Every payroll workspace lives at `/workspaces/{ownerId}` where `ownerId == request.auth.uid` and `request.auth.token.email_verified == true`.
- **Master Gate**: Every subcollection (`employees`, `adjustments`, `holidays`, `punchBatches`) verifies both path ownership (`ownerId == request.auth.uid`), document `ownerId == ownerId`, and parent workspace existence via `exists(/databases/$(database)/documents/workspaces/$(ownerId))` (and `get(...).data.ownerId == request.auth.uid` on single-doc operations).
- **Strict Timestamps**: `createdAt` (immutable after create) and `updatedAt` are validated against `request.time`.
- **Bounded Lists & Strings**: Every string has `.size()` bounds; `punches` array is bounded to `<= 6`; `timestamps` array in `punchBatches` is bounded to `<= 220` with element type check on index 0.

## 2. The "Dirty Dozen" Attack Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated read/write** on `/workspaces/uid1` (`auth == null`).
2. **Unverified email write** where `auth.token.email_verified == false`.
3. **Cross-tenant read/list** where `uid2` attempts `get` or `list` on `/workspaces/uid1/employees`.
4. **Identity spoofing on create**: `uid1` writes to `/workspaces/uid1/employees/1` with `ownerId: "uid2"`.
5. **Shadow field injection**: Create or update with extra ghost key `isAdmin: true`.
6. **ID poisoning**: Document ID containing invalid characters or `> 128` chars (`"../../../etc/passwd"`).
7. **Immutable field tampering**: Updating `createdAt` or `ownerId` on `/workspaces/uid1`.
8. **Client timestamp forgery**: Creating/updating with client-fabricated `updatedAt` != `request.time`.
9. **Value poisoning on whitelisted key**: Updating `fixedSalaryCap` to a string `"999999"` or negative number `-500`.
10. **Array overflow / type poisoning**: Writing `punches` with 10 elements or `[12345]` (non-string) on `adjustments`, or `timestamps` with `> 220` items on `punchBatches`.
11. **Orphaned subcollection write**: Writing `/workspaces/uid1/employees/1` before `/workspaces/uid1` parent exists.
12. **Unbounded string DoS**: Writing a 5,000-character `name` or `reason` field.
