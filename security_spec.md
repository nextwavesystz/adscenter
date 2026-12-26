# Firestore Security Specification

## 1. Data Invariants
1. A `UserProfile` document at `/users/{userId}` can ONLY be created, read, or updated by the authenticated user whose `request.auth.uid == userId`.
2. Initial creation MUST start with `activationStatus == 'unpaid'`, preventing free self-activation on signup.
3. `uid` and `createdAt` are immutable after document creation.
4. `createdAt` and `updatedAt` MUST match `request.time`.
5. `watchedIds` is strictly bounded to `<= 100` integer entries (`size() == 0 || watchedIds[0] is int`).
6. `WithdrawalRecord` documents at `/users/{userId}/withdrawals/{withdrawalId}` require the parent `/users/{userId}` document to exist (Master Gate), belong strictly to `request.auth.uid`, start with `status == 'pending'`, and can ONLY transition `pending` -> `approved` by a verified Admin (`request.auth.token.email_verified == true && request.auth.token.email == 'nextwavestore322@gmail.com'`).
7. Admin directory queries and manual activation, upgrade, or downgrade actions are restricted exclusively to the verified owner email (`isAdmin()`) while keeping `uid`, `username`, `createdAt` immutable and forbidding package downgrades for standard users.
8. Sponsor/upline reassignment (`invitedByCode`, `parentCode`, `upline1Uid`/`upline2Uid`/`upline3Uid`) is permitted exclusively for verified Admin (`isAdmin()`), never for standard members, and strictly prevents self-referral cycles.
9. Username uniqueness is strictly enforced atomically on `/users/{userId}` and `/referrals/{code}` creation (`!exists(/referrals/{username})`, `existsAfter(/referrals/{username})`, `ownerUsername == code`, and `parentCode == invitedByCode`).
10. Every non-admin activation/upgrade and commission payout must atomically consume an unused `/used_orders/{orderId}` lock matching the valid payment prefix (`AC...` or `TILL_AUTO_...`), preventing order/receipt reuse across accounts and blocking fabricated order strings like `AUDIT-ORDER-AMINA1`.
11. Non-admin commissions strictly require the recipient UID to match the buyer's real `referrals` ancestry chain at level 1, 2, or 3 (`isValidCommissionUpline`).

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Cross-User PII Read**: User B attempts `get(/users/userA)` -> Denied (`uid != userId` and not `isAdmin()`).
2. **Collection Scraping**: Non-admin authenticated user attempts `list(/users)` -> Denied (`allow list: if isAdmin()`).
3. **Self-Activation Bypass on Create**: User creates `/users/{uid}` with `activationStatus: 'active'` -> Denied (`activationStatus == 'unpaid'` enforced on create).
4. **UID Spoofing on Create**: User A creates `/users/userA` with `uid: 'userB'` -> Denied (`incoming().uid == request.auth.uid`).
5. **Shadow Field Injection**: User writes `/users/{uid}` with extra field `isAdmin: true` -> Denied (`keys().hasOnly(...)`).
6. **ID Poisoning**: User attempts write to `/users/bad$id..1500chars` -> Denied (`isValidId(userId)`).
7. **Array Flooding (Denial of Wallet)**: User sets `watchedIds` to 200 entries or non-int strings -> Denied (`watchedIds.size() <= 100 && watchedIds[0] is int`).
8. **Negative Balance Tampering**: User sets `balance: -5000` or `profit: -100` -> Denied (`>= 0` enforced).
9. **Immutable Timestamp Backdating**: User updates `createdAt` or sends custom `updatedAt` != `request.time` -> Denied.
10. **Immutable UID Mutation**: User or Admin changes `uid` during update -> Denied (`incoming().uid == existing().uid`).
11. **Orphaned Withdrawal Creation**: Write to `/users/{uid}/withdrawals/{id}` when `/users/{uid}` does not exist -> Denied (Master Gate `exists(...)`).
12. **Withdrawal Status Escalation**: Non-admin user creates withdrawal with `status: 'approved'` or attempts to update withdrawal status -> Denied (`status == 'pending'` on create, `allow update: if isAdmin() && ...`).
13. **Fabricated Order Activation**: User calls Action 3a with `lastOrderId: 'AUDIT-ORDER-AMINA1'` -> Denied (`isValidVerifiedPaymentOrderId`).
14. **Order Replay Across Accounts**: Account B attempts activation using Account A's already-consumed `lastOrderId` -> Denied (`!exists(/used_orders/{orderId})`).
15. **Duplicate Username Hijack**: Account B attempts to create `/users/{uidB}` with an existing `username` or skips creating `/referrals/{username}` -> Denied (`!exists` + `existsAfter`).
16. **Fake L1/L2/L3 Commission Minting**: Buyer creates L1/L2/L3 commissions pointing to a single UID or when buyer has no `invitedByCode` -> Denied (`isValidCommissionUpline`).
