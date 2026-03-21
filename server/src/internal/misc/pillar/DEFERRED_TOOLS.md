# Deferred Pillar Tools

The following Pillar tools were scoped out of the initial implementation because their
corresponding API handlers contain multi-step orchestration logic that isn't encapsulated
in a single service function. Calling them from Pillar today would require duplicating
handler internals, which is brittle and hard to maintain.

Each section describes what the tool would do, which handler it maps to, and what
refactoring would unblock a clean Pillar implementation.

---

## Balance Mutations

### `create_balance`

**API endpoint:** `POST /balances.create`
**Handler:** `server/src/internal/balances/handlers/handleCreateBalance.ts`

The handler orchestrates 6 steps with no encapsulating function:

1. Feature lookup in `ctx.features`
2. `CusService.getFull` (load customer with entities)
3. `validateCreateBalanceParams` (boolean conflict check, entity self-balance check, balance_id uniqueness)
4. `prepareNewBalanceForInsertion` → returns `{ newEntitlement, newCustomerEntitlement }`
5. `EntitlementService.insert` (insert entitlement row)
6. `CusEntService.insert` (insert customer_entitlement row)

**Refactor request:** Extract a single `createBalance({ ctx, params })` action function
(similar to `deleteBalance`) that encapsulates steps 1-6 and handles cache invalidation.
This would live in `server/src/internal/balances/createBalance/` and be callable from
both the HTTP handler and Pillar tools.

### `update_balance`

**API endpoint:** `POST /balances.update`
**Handler:** `server/src/internal/balances/handlers/handleUpdateBalance.ts`

The handler applies up to 4 independent update paths in a single request:

1. `runUpdateBalanceV2` — set `remaining` balance or `add_to_balance`
2. `runUpdateUsage` — set `usage` value directly
3. `updateGrantedBalance` — change `included_grant` (requires `current_balance`)
4. `updateNextResetAt` — change `next_reset_at` timestamp

Each path loads or refreshes `fullCustomer` and passes it to the next. There is no single
function that accepts the full `UpdateBalanceParamsV0` and runs all applicable paths.

**Refactor request:** Extract a single `updateBalance({ ctx, params })` action function
that accepts `UpdateBalanceParamsV0`, loads the customer once, runs all applicable update
paths, and handles cache invalidation. This would live in
`server/src/internal/balances/updateBalance/`.

### `delete_balance`

**API endpoint:** `POST /balances.delete`
**Handler:** `server/src/internal/balances/handlers/handleDeleteBalance.ts`

This one is actually simple — the handler just calls `deleteBalance({ ctx, params })`.
However, `deleteBalance` internally does significant work: loads customer, resolves
entitlements via `buildCustomerEntitlementFilters`, rejects paid balances, deletes
customer_entitlements, marks customer_product as custom, and invalidates cache.

**Status:** Could be added to Pillar as-is since `deleteBalance` is already a single
entrypoint. Was deferred only because it was grouped with the other balance mutations.

---

## Entity CRUD

### `create_entity`

**API endpoint:** `POST /entities.create`
**Handler:** `server/src/internal/entities/handlers/handleCreateEntity/handleCreateEntityV2.ts`

Uses `entityActions.batchCreate` which internally:

1. Validates and resolves input entities
2. Creates entity rows per customer_product via `createEntityForCusProduct`
3. Attaches default products to entities via `attachDefaultProductsToEntities`
4. Returns API entity objects via `getApiEntity`

**Refactor request:** `entityActions.batchCreate` is already a reasonable entrypoint, but
the caller needs to set `ctx.skipCache = true` before calling, and the handler also
extracts `customerData` from the body to pass separately. A thin wrapper that handles
these concerns would make Pillar integration cleaner.

### `get_entity`

**API endpoint:** `POST /entities.get`
**Handler:** `server/src/internal/entities/handlers/handleGetEntity/handleGetEntityV2.ts`

Uses `getApiEntity({ ctx, customerId, entityId })`. When only `entity_id` is provided
(no `customer_id`), the handler calls `findCustomerForEntity` to resolve the customer.

**Status:** Could be added to Pillar relatively easily since the handler logic is
minimal. Was deferred only because it was grouped with the other entity tools.

### `update_entity`

**API endpoint:** `POST /entities.update`
**Handler:** `server/src/internal/entities/handlers/handleUpdateEntity/handleUpdateEntity.ts`

The handler:

1. Resolves `customer_id` from `entity_id` via `findCustomerForEntity` if not provided
2. Calls `entityActions.update`
3. Fetches and returns the updated entity via `getApiEntity`

**Refactor request:** Minor — `entityActions.update` is already a clean entrypoint.
The customer resolution step (`findCustomerForEntity`) could be moved into the action.

### `delete_entity`

**API endpoint:** `POST /entities.delete`
**Handler:** `server/src/internal/entities/handlers/handleDeleteEntity/handleDeleteEntityV2.ts`

Uses `entityActions.delete` which internally:

1. Loads full customer and finds the target entity
2. Iterates over customer_products and linked customer_entitlements
3. Adjusts allowances (`adjustAllowance`)
4. Replaces or removes entity from customer_entitlements
5. Cancels subscriptions for the entity (`cancelSubsForEntity`)
6. Deletes the entity row

**Refactor request:** `entityActions.delete` already encapsulates this, but the amount
of cross-cutting logic (allowance adjustment, subscription cancellation, entitlement
cleanup) means it touches many parts of the codebase. Testing in isolation from Pillar
would be important.

---

## Referrals

### `create_referral_code`

**API endpoint:** `POST /referrals.create_code`
**Handler:** `server/src/internal/api/rewards/handlers/referrals/handleGetReferralCode.ts`

The handler:

1. Loads reward program via `RewardProgramService.get`
2. Loads customer via `CusService.get`
3. Checks for existing code via `RewardProgramService.getCodeByCustomerAndRewardProgram`
4. If none exists, generates code and calls `RewardProgramService.createReferralCode`

**Status:** Moderate complexity. Could be added to Pillar by replicating the 4-step
flow. Was deferred because it's grouped with the more complex redeem flow.

### `redeem_referral_code`

**API endpoint:** `POST /referrals.redeem_code`
**Handler:** `server/src/internal/api/rewards/handlers/referrals/handleRedeemReferral.ts`

The handler has substantial inline validation and conditional logic:

1. Load customer and referral code (with reward program)
2. Check max redemptions per code (`RewardProgramService.getCodeRedemptionCount`)
3. Check customer hasn't already redeemed in this program (`RewardRedemptionService.getByCustomer`)
4. Block self-redemption (by customer ID or fingerprint match)
5. Insert redemption record (`RewardRedemptionService.insert`)
6. Conditionally trigger immediate reward:
   - If `RewardCategory.FreeProduct` → `triggerFreeProduct`
   - Otherwise → `triggerRedemption`

**Refactor request:** Extract a `redeemReferralCode({ ctx, params })` action function
that encapsulates steps 1-6. This would live in `server/src/internal/api/rewards/`
or `server/src/internal/rewards/` and be callable from both the HTTP handler and
Pillar tools.

---

## Summary

| Tool | Complexity | Blocker | Quick Win? |
|------|-----------|---------|------------|
| `create_balance` | High | No single entrypoint | No |
| `update_balance` | High | 4 independent update paths | No |
| `delete_balance` | Low | Already has `deleteBalance()` | Yes |
| `create_entity` | Medium | `batchCreate` exists but needs wrapper | Maybe |
| `get_entity` | Low | `getApiEntity` + `findCustomerForEntity` | Yes |
| `update_entity` | Low | `entityActions.update` exists | Yes |
| `delete_entity` | Medium | `entityActions.delete` exists but touches many systems | Maybe |
| `create_referral_code` | Medium | 4-step flow, no single function | Maybe |
| `redeem_referral_code` | High | Inline validation + conditional rewards | No |

The "Quick Win" tools (`delete_balance`, `get_entity`, `update_entity`) could be added
to Pillar without refactoring. The "No" tools need their handler logic extracted into
reusable action functions first.
