# Subscription Management Protocol

A visually stunning decentralized application (dApp) designed to handle recurring SaaS payments using the Stellar network. It provides users with a single dashboard to view available Web3 services, subscribe, pause, or cancel subscriptions seamlessly directly from their browsers.

## Features

- **Real Wallet Integration:** Connect natively with your Freighter Wallet to transact directly on the Stellar testnet without middlemen.
- **Service Discovery:** Explore and subscribe to premium decentralized Web3 services using native XLM limits.
- **Live Blockchain Transactions:** Replaces mock payments with fully constructed XDR transactions, signed by Freighter, and submitted live to the Stellar Horizon API.
- **Smart Contract Powered:** Soroban smart contract manages the full subscription lifecycle — subscribe, charge, pause, resume, and cancel — entirely on-chain.
- **Premium UI/UX:** Built with a beautiful dark glassmorphic design language, animated backgrounds, SVG graphics, and responsive layouts.

## Technology Stack

- **Backend:** Node.js, Express.js (REST API architecture)
- **Frontend (Client Profile):** Semantic HTML5, CSS Variables, Glassmorphism, Vanilla JS bundled with `esbuild`.
- **Blockchain Automation:** `@stellar/stellar-sdk` and `@stellar/freighter-api` directly integrated.
- **Smart Contract:** Soroban (Rust) on Stellar — manages subscription state, token transfers, and billing cycles on-chain.

## Smart Contract Architecture

The protocol includes a Soroban smart contract (`smartcontract/`) that handles all subscription logic on-chain:

```
┌──────────────────────────────────────────────────────────────────┐
│                  SubscriptionManagerContract                      │
├──────────────────────────────────────────────────────────────────┤
│  Storage                                                          │
│  ├── Admin, TokenId     (Instance — protocol config)              │
│  ├── Service(id)        (Persistent — registered SaaS products)   │
│  ├── Subscription(id)   (Persistent — user subscriptions)         │
│  └── UserSubs(address)  (Persistent — per-user sub tracking)      │
├──────────────────────────────────────────────────────────────────┤
│  Key Entry Points                                                 │
│  ├── register_service   — Admin registers a SaaS product          │
│  ├── subscribe          — User subscribes + pays first cycle      │
│  ├── charge_subscription — Process recurring payment              │
│  ├── pause / resume     — Subscriber controls billing             │
│  └── cancel             — Permanent cancellation                  │
└──────────────────────────────────────────────────────────────────┘
```

### Subscription Lifecycle

```
Subscribe (Active) → Pause → Resume (Active) → Cancel
                   ↘ Charge (if due date elapsed)
```

### Frontend Integration

The frontend connects to the deployed contract via `public/js/contractClient.js`, which:
1. Builds Soroban contract invocation transactions
2. Simulates and prepares them via Soroban RPC
3. Hands the XDR to Freighter for wallet-based signing
4. Submits and polls for on-chain confirmation

When the contract is not yet deployed (placeholder `CONTRACT_ID`), the app automatically falls back to the SDK-based payment flow + REST API.

## Security Best Practices
- **XSS Mitigations:** We use a custom `escapeHTML` utility to sanitize all strings before injecting them into the DOM using `innerHTML`. This blocks malicious user inputs and cross-site scripting attacks.
- **Vulnerability Patching:** Handled underlying dependency vulnerabilities manually (patched `axios` in `package.json` resolutions).
- **Strict Mode:** The logic engine utilizes `"use strict";` to catch common coding bloopers.

## Project Structure

```
Subscription Management Protocol/
├── server.js                         # Express backend (REST API + static files)
├── package.json                      # Node.js dependencies
├── public/
│   ├── index.html                    # Main HTML shell
│   ├── css/styles.css                # Glassmorphic design system
│   └── js/
│       ├── app.js                    # Application logic (source)
│       ├── contractClient.js         # Soroban contract bridge
│       └── bundle.js                 # esbuild output (generated)
└── smartcontract/
    ├── Cargo.toml                    # Rust / Soroban dependencies
    ├── README.md                     # Contract docs + deployment guide
    └── src/
        └── lib.rs                    # Soroban contract + tests
```

## How to Run locally

This project uses a Node.js backend to serve frontend files and compile JavaScript assets securely:

1. Clone or download this project.
2. Install the necessary dependencies (Express, CORS, ESBuild, Stellar SDK, Freighter API):
   ```bash
   npm install
   ```
3. Start the application (This will automatically run the build step to bundle your JS assets and start the Node server on port 3000):
   ```bash
   npm start
   ```
4. Open your browser and navigate to `http://localhost:3000`.

## Smart Contract Deployment

To deploy the Soroban contract and enable full on-chain subscription management:

1. Install Rust and the Soroban CLI:
   ```bash
   rustup target add wasm32-unknown-unknown
   cargo install --locked soroban-cli
   ```

2. Build the contract:
   ```bash
   cd smartcontract
   soroban contract build
   ```

3. Deploy to testnet:
   ```bash
   soroban keys generate --global deployer --network testnet

   soroban contract deploy \
     --wasm target/wasm32-unknown-unknown/release/subscription_manager_contract.wasm \
     --source deployer \
     --network testnet
   ```

4. Update the `CONTRACT_ID` in `public/js/contractClient.js` with the deployed contract address.

5. Rebuild the frontend bundle:
   ```bash
   npm run build
   ```

> See `smartcontract/README.md` for full deployment and invocation instructions.

## Testing the Stellar Network
1. Set up the **Freighter Browser Extension** and ensure it's switched to the **Testnet**.
2. Have your wallet funded natively or using the Stellar Lab Friendbot. Keep an eye on the transactions processing seamlessly!
