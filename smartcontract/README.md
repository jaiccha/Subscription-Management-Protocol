# Subscription Manager — Soroban Smart Contract

A Soroban smart contract for decentralized SaaS subscription management on the Stellar blockchain. It handles the full subscription lifecycle — service registration, subscription creation with on-chain payments, recurring billing, pause/resume controls, and permanent cancellation.

## Contract Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                  SubscriptionManagerContract                      │
├──────────────────────────────────────────────────────────────────┤
│  Storage (Instance)                                               │
│  ├── Admin          → Address (protocol administrator)            │
│  ├── TokenId        → Address (SAC for native XLM)                │
│  ├── ServiceCount   → u32 (auto-incrementing counter)             │
│  └── SubCount       → u32 (auto-incrementing counter)             │
│                                                                   │
│  Storage (Persistent)                                             │
│  ├── Service(id)    → Service struct                              │
│  ├── Subscription(id) → Subscription struct                       │
│  └── UserSubs(addr) → Vec<u32> (subscription IDs per user)        │
├──────────────────────────────────────────────────────────────────┤
│  Entry Points                                                     │
│  ├── initialize(admin, token_id)                                  │
│  ├── register_service(admin, name, provider, price, cycle_days)   │
│  ├── subscribe(subscriber, service_id) → u32                      │
│  ├── charge_subscription(caller, sub_id)                          │
│  ├── pause_subscription(subscriber, sub_id)                       │
│  ├── resume_subscription(subscriber, sub_id)                      │
│  ├── cancel_subscription(subscriber, sub_id)                      │
│  ├── get_service(service_id) → Service                            │
│  ├── get_services() → Vec<Service>                                │
│  ├── get_subscription(sub_id) → Subscription                      │
│  ├── get_user_subscriptions(user) → Vec<Subscription>              │
│  ├── get_service_count() → u32                                    │
│  ├── get_subscription_count() → u32                               │
│  └── get_admin() → Address                                        │
└──────────────────────────────────────────────────────────────────┘
```

## Data Structures

### Service
| Field | Type | Description |
|---|---|---|
| `id` | `u32` | Auto-incremented service ID |
| `name` | `String` | Human-readable service name |
| `provider` | `String` | Provider / company name |
| `price` | `i128` | Monthly price in stroops (1 XLM = 10,000,000) |
| `billing_cycle_days` | `u32` | Billing interval in days |

### Subscription
| Field | Type | Description |
|---|---|---|
| `id` | `u32` | Auto-incremented subscription ID |
| `subscriber` | `Address` | Subscriber's Stellar address |
| `service_id` | `u32` | Linked service ID |
| `price` | `i128` | Locked-in price at subscription time |
| `status` | `SubscriptionStatus` | `Active`, `Paused`, or `Cancelled` |
| `next_payment` | `u64` | Ledger timestamp of next due payment |
| `auto_renew` | `bool` | Whether auto-renewal is enabled |
| `created_at` | `u64` | Ledger timestamp of creation |

## Subscription Lifecycle

```
Subscribe (Active) → Pause → Resume (Active) → Cancel
                   ↘ Charge (if due) — advances next_payment
```

1. **Subscribe** — User pays the first billing cycle upfront. A new `Subscription` record is created with `Active` status and `next_payment` set to `now + cycle_days`.
2. **Charge** — Anyone (cron-bot, subscriber) can trigger a charge when `next_payment` has elapsed. The subscriber's token balance is debited and `next_payment` advances.
3. **Pause** — Subscriber halts billing. Status changes to `Paused`.
4. **Resume** — Subscriber resumes. `next_payment` is recalculated from the current timestamp.
5. **Cancel** — Permanent. Status changes to `Cancelled` and `auto_renew` is disabled.

## Prerequisites

- [Rust](https://rustup.rs/) (latest stable)
- WebAssembly target:
  ```bash
  rustup target add wasm32-unknown-unknown
  ```
- [Soroban CLI](https://soroban.stellar.org/docs/getting-started/setup):
  ```bash
  cargo install --locked soroban-cli
  ```

## Build

```bash
cd smartcontract

# Build the WASM binary
soroban contract build

# The output will be at:
# target/wasm32-unknown-unknown/release/subscription_manager_contract.wasm
```

## Test

```bash
cargo test
```

## Deploy to Testnet

```bash
# 1. Configure Testnet identity
soroban keys generate --global deployer --network testnet

# 2. Deploy the contract
soroban contract deploy \
  --wasm target/wasm32-unknown-unknown/release/subscription_manager_contract.wasm \
  --source deployer \
  --network testnet

# This outputs the CONTRACT_ID — save it!

# 3. Wrap native XLM into a Stellar Asset Contract (SAC)
soroban lab token wrap --asset native --network testnet --source deployer

# Save the SAC address — this is the token_id

# 4. Initialize the contract
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source deployer \
  --network testnet \
  -- \
  initialize \
  --admin <ADMIN_ADDRESS> \
  --token_id <XLM_SAC_ADDRESS>
```

## Contract Invocation Examples

```bash
# Register a SaaS service (admin only)
soroban contract invoke --id <CONTRACT_ID> --source deployer --network testnet \
  -- register_service \
  --admin <ADMIN_ADDRESS> \
  --name "Web3 Storage" \
  --provider "IPFS+" \
  --price 250000000 \
  --billing_cycle_days 30

# Subscribe to a service
soroban contract invoke --id <CONTRACT_ID> --source subscriber --network testnet \
  -- subscribe \
  --subscriber <SUBSCRIBER_ADDRESS> \
  --service_id 1

# Pause a subscription
soroban contract invoke --id <CONTRACT_ID> --source subscriber --network testnet \
  -- pause_subscription \
  --subscriber <SUBSCRIBER_ADDRESS> \
  --sub_id 1

# Resume a subscription
soroban contract invoke --id <CONTRACT_ID> --source subscriber --network testnet \
  -- resume_subscription \
  --subscriber <SUBSCRIBER_ADDRESS> \
  --sub_id 1

# Cancel a subscription
soroban contract invoke --id <CONTRACT_ID> --source subscriber --network testnet \
  -- cancel_subscription \
  --subscriber <SUBSCRIBER_ADDRESS> \
  --sub_id 1

# Query all services
soroban contract invoke --id <CONTRACT_ID> --network testnet \
  -- get_services

# Query user subscriptions
soroban contract invoke --id <CONTRACT_ID> --network testnet \
  -- get_user_subscriptions \
  --user <USER_ADDRESS>
```

## File Structure

```
smartcontract/
├── Cargo.toml          # Rust dependencies and build config
├── README.md           # This file
└── src/
    └── lib.rs          # Contract implementation + tests
```
