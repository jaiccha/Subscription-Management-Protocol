/**
 * Soroban Contract Client — Subscription Manager
 *
 * Provides helper functions to interact with the deployed
 * SubscriptionManagerContract on Stellar Testnet via Soroban RPC.
 * Uses Freighter wallet for transaction signing.
 */
import * as StellarSdk from '@stellar/stellar-sdk';
import { signTransaction } from '@stellar/freighter-api';

// ─── Configuration ───────────────────────────────────────────────────────────

const SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;

/**
 * Deployed contract ID on Stellar Testnet.
 * Replace this with your actual contract ID after deployment.
 * See smartcontract/README.md for deployment instructions.
 */
export const CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const rpcServer = new StellarSdk.SorobanRpc.Server(SOROBAN_RPC_URL);

// ─── Core Helpers ────────────────────────────────────────────────────────────

/**
 * Build, simulate, prepare, and submit a Soroban contract invocation.
 * Signing is handled by Freighter wallet extension.
 *
 * @param {string} publicKey - The user's Stellar public key
 * @param {string} method    - Contract method name
 * @param {...*}   args      - Contract method arguments (ScVal)
 * @returns {Promise<Object>} Transaction response
 */
async function invokeContract(publicKey, method, ...args) {
    const account = await rpcServer.getAccount(publicKey);
    const contract = new StellarSdk.Contract(CONTRACT_ID);

    const tx = new StellarSdk.TransactionBuilder(account, {
        fee: '100',
        networkPassphrase: NETWORK_PASSPHRASE,
    })
        .addOperation(contract.call(method, ...args))
        .setTimeout(60)
        .build();

    // Simulate the transaction to get the prepared version
    const simulated = await rpcServer.simulateTransaction(tx);

    if (StellarSdk.SorobanRpc.Api.isSimulationError(simulated)) {
        throw new Error(`Simulation failed: ${simulated.error}`);
    }

    const preparedTx = StellarSdk.SorobanRpc.assembleTransaction(tx, simulated).build();

    // Sign using Freighter
    const signedXdr = await signTransaction(preparedTx.toXDR(), {
        network: 'TESTNET',
        networkPassphrase: NETWORK_PASSPHRASE,
    });

    const signedTx = StellarSdk.TransactionBuilder.fromXDR(
        signedXdr,
        NETWORK_PASSPHRASE
    );

    const sendResponse = await rpcServer.sendTransaction(signedTx);

    if (sendResponse.status === 'ERROR') {
        throw new Error(`Transaction submission failed: ${sendResponse.errorResult}`);
    }

    // Poll for completion
    let getResponse;
    let attempts = 0;
    const maxAttempts = 30;

    do {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        getResponse = await rpcServer.getTransaction(sendResponse.hash);
        attempts++;
    } while (getResponse.status === 'NOT_FOUND' && attempts < maxAttempts);

    if (getResponse.status === 'SUCCESS') {
        return getResponse;
    } else {
        throw new Error(`Transaction failed: ${getResponse.status}`);
    }
}

/**
 * Read-only contract call (no signing needed).
 * Uses a dummy keypair and only simulates — no submission.
 *
 * @param {string} method - Contract method name
 * @param {...*}   args   - Contract method arguments (ScVal)
 * @returns {Promise<*>} The return value from the simulation
 */
async function queryContract(method, ...args) {
    const dummyKeypair = StellarSdk.Keypair.random();
    const contract = new StellarSdk.Contract(CONTRACT_ID);

    const account = new StellarSdk.Account(dummyKeypair.publicKey(), '0');

    const tx = new StellarSdk.TransactionBuilder(account, {
        fee: '100',
        networkPassphrase: NETWORK_PASSPHRASE,
    })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();

    const simulated = await rpcServer.simulateTransaction(tx);

    if (StellarSdk.SorobanRpc.Api.isSimulationError(simulated)) {
        throw new Error(`Query failed: ${simulated.error}`);
    }

    return simulated.result?.retval;
}

// ─── Public API: Write Operations ────────────────────────────────────────────

/**
 * Subscribe to a service on-chain.
 * Transfers the first payment from the subscriber to the contract.
 *
 * @param {string} publicKey - Subscriber's Stellar public key
 * @param {number} serviceId - ID of the service to subscribe to
 * @returns {Promise<number|null>} Subscription ID
 */
export async function subscribe(publicKey, serviceId) {
    const response = await invokeContract(
        publicKey,
        'subscribe',
        StellarSdk.nativeToScVal(publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(serviceId, { type: 'u32' })
    );

    if (response.returnValue) {
        return StellarSdk.scValToNative(response.returnValue);
    }
    return null;
}

/**
 * Pause an active subscription on-chain.
 *
 * @param {string} publicKey - Subscriber's Stellar public key
 * @param {number} subId     - Subscription ID
 */
export async function pauseSubscription(publicKey, subId) {
    await invokeContract(
        publicKey,
        'pause_subscription',
        StellarSdk.nativeToScVal(publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(subId, { type: 'u32' })
    );
}

/**
 * Resume a paused subscription on-chain.
 *
 * @param {string} publicKey - Subscriber's Stellar public key
 * @param {number} subId     - Subscription ID
 */
export async function resumeSubscription(publicKey, subId) {
    await invokeContract(
        publicKey,
        'resume_subscription',
        StellarSdk.nativeToScVal(publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(subId, { type: 'u32' })
    );
}

/**
 * Permanently cancel a subscription on-chain.
 *
 * @param {string} publicKey - Subscriber's Stellar public key
 * @param {number} subId     - Subscription ID
 */
export async function cancelSubscription(publicKey, subId) {
    await invokeContract(
        publicKey,
        'cancel_subscription',
        StellarSdk.nativeToScVal(publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(subId, { type: 'u32' })
    );
}

/**
 * Trigger a recurring charge for a subscription on-chain.
 *
 * @param {string} publicKey - Caller's Stellar public key
 * @param {number} subId     - Subscription ID to charge
 */
export async function chargeSubscription(publicKey, subId) {
    await invokeContract(
        publicKey,
        'charge_subscription',
        StellarSdk.nativeToScVal(publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(subId, { type: 'u32' })
    );
}

// ─── Public API: Read-Only Queries ───────────────────────────────────────────

/**
 * Fetch all registered services from the contract.
 *
 * @returns {Promise<Array>} Array of service objects
 */
export async function fetchServices() {
    try {
        const result = await queryContract('get_services');
        if (!result) return [];

        const services = StellarSdk.scValToNative(result);

        return services.map((s) => ({
            id: `s${s.id}`,
            contractId: Number(s.id),
            name: s.name,
            provider: s.provider,
            price: (Number(s.price) / 10_000_000).toFixed(2),
            currency: 'XLM',
            billingCycle: `${s.billing_cycle_days} days`,
            billingCycleDays: Number(s.billing_cycle_days),
            icon: s.name.charAt(0).toUpperCase(),
        }));
    } catch (err) {
        console.warn('Failed to fetch services from contract:', err.message);
        return [];
    }
}

/**
 * Fetch all subscriptions for a specific user.
 *
 * @param {string} publicKey - User's Stellar public key
 * @returns {Promise<Array>} Array of subscription objects
 */
export async function fetchUserSubscriptions(publicKey) {
    try {
        const result = await queryContract(
            'get_user_subscriptions',
            StellarSdk.nativeToScVal(publicKey, { type: 'address' })
        );
        if (!result) return [];

        const subs = StellarSdk.scValToNative(result);

        return subs.map((sub) => ({
            subId: `sub-${sub.id}`,
            contractSubId: Number(sub.id),
            serviceId: Number(sub.service_id),
            productId: `s${sub.service_id}`,
            price: (Number(sub.price) / 10_000_000).toFixed(2),
            status: parseStatus(sub.status),
            nextPayment: formatTimestamp(sub.next_payment),
            autoRenew: sub.auto_renew,
            createdAt: formatTimestamp(sub.created_at),
        }));
    } catch (err) {
        console.warn('Failed to fetch user subscriptions:', err.message);
        return [];
    }
}

/**
 * Fetch a single subscription by ID.
 *
 * @param {number} subId - Subscription ID
 * @returns {Promise<Object|null>} Subscription object or null
 */
export async function fetchSubscription(subId) {
    try {
        const result = await queryContract(
            'get_subscription',
            StellarSdk.nativeToScVal(subId, { type: 'u32' })
        );
        if (!result) return null;

        const sub = StellarSdk.scValToNative(result);

        return {
            subId: `sub-${sub.id}`,
            contractSubId: Number(sub.id),
            serviceId: Number(sub.service_id),
            productId: `s${sub.service_id}`,
            price: (Number(sub.price) / 10_000_000).toFixed(2),
            status: parseStatus(sub.status),
            nextPayment: formatTimestamp(sub.next_payment),
            autoRenew: sub.auto_renew,
            createdAt: formatTimestamp(sub.created_at),
        };
    } catch (err) {
        console.warn('Failed to fetch subscription:', err.message);
        return null;
    }
}

// ─── Internal Utilities ──────────────────────────────────────────────────────

/**
 * Map Soroban enum variant to a lowercase status string.
 */
function parseStatus(status) {
    if (typeof status === 'string') return status.toLowerCase();
    // Soroban enums come back as objects like { "Active": [] }
    const key = Object.keys(status)[0];
    return key ? key.toLowerCase() : 'active';
}

/**
 * Convert a ledger timestamp (seconds since epoch) to ISO date string.
 */
function formatTimestamp(ts) {
    if (!ts || ts === 0) return 'N/A';
    return new Date(Number(ts) * 1000).toISOString().split('T')[0];
}
