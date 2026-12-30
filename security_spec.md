# AEGIS OneVoice Security Specification

## 1. Data Invariants
1. **Identity Isolation**: User emails reside exclusively in `/users/{userId}` and are readable only by the owner or verified admin.
2. **Evidence & Approval Gate**: A `veritas_cases` document can NEVER transition to `Resolved` unless `isApproved == true`, `supportingDocsCount >= 1`, `resolutionCount >= 1`, `approvedByUid != ''`, and the transition originates from `Under Review` by a verified admin/reviewer.
3. **Immutable Audit Trail**: Documents in `/veritas_cases/{caseId}/audit_logs/{logId}` are append-only (`allow update, delete: if false;`).
4. **No Direct Deletion of Compliance Records**: `veritas_cases`, `resolutions`, `documents`, and `regulus_policies` cannot be deleted by clients (`allow delete: if false;`).
5. **Origin & Ownership Integrity**: `ownerId`, `createdAt`, `caseNumber`, and `dataOrigin` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
6. **Master Gate**: Every subcollection document (`resolutions`, `documents`, `audit_logs`) validates that its parent `/veritas_cases/{caseId}` exists and belongs to the caller (or caller is verified admin).
7. **Strict Query Enforcement**: Every `allow list` checks `resource.data.ownerId == request.auth.uid || isAdmin()`.

## 2. Adversarial "Dirty Dozen" Payloads Blocked by Rules
1. Unauthenticated read of `/veritas_cases` -> DENIED.
2. Shadow field injection (`{ ..., isVerified: true }`) on case create -> DENIED by `hasOnly(...)`.
3. Identity spoofing (`ownerId: "victim_uid"`) on case/resolution/policy create -> DENIED.
4. Direct status shortcut (`Pending` -> `Resolved`) -> DENIED by action transition gate.
5. Resolve without supporting evidence (`supportingDocsCount: 0`, `status: 'Resolved'`) -> DENIED.
6. Self-approve as unverified email spoofing admin string (`email_verified: false`) -> DENIED.
7. Mutate or delete an `audit_logs` document -> DENIED (`allow update, delete: if false`).
8. Oversized ID poisoning (200-char doc ID with spaces/symbols) -> DENIED by `isValidId()`.
9. Oversized payload string (`explanation` > 2000 chars or `extractedExcerpt` > 3500 chars) -> DENIED.
10. Forged client timestamp (`createdAt: "2020-01-01"`) -> DENIED by `== request.time`.
11. Cross-tenant `list` query without owner filter -> DENIED by `resource.data.ownerId == request.auth.uid || isAdmin()`.
12. Role self-escalation (`{ role: 'reviewer' }`) on `/users/{userId}` create or update -> DENIED.
