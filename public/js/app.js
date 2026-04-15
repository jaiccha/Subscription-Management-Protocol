import { isConnected, setAllowed, getPublicKey, signTransaction } from '@stellar/freighter-api';
import * as StellarSdk from '@stellar/stellar-sdk';
import {
    subscribe as contractSubscribe,
    pauseSubscription as contractPause,
    resumeSubscription as contractResume,
    cancelSubscription as contractCancel,
    fetchServices as contractFetchServices,
    fetchUserSubscriptions as contractFetchUserSubs,
    CONTRACT_ID,
} from './contractClient';

function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    const span = document.createElement('span');
    span.textContent = str;
    return span.innerHTML;
}

// --- Data Models (Loaded dynamically from API) ---
let SaaSProducts = [];
let activeSubscriptions = [];

// --- State Variables ---
let currentWallet = null;
let pendingAction = null; // Store action data before modal confirmation
let useContractMode = false; // Toggle between SDK and contract mode

// --- DOM Elements ---
const dom = {
    connectBtn: document.getElementById('connectWalletBtn'),
    walletProfile: document.getElementById('walletProfile'),
    pubKeyDisplay: document.getElementById('pubKeyDisplay'),
    balanceDisplay: document.getElementById('balanceDisplay'),
    navItems: document.querySelectorAll('.nav-item'),
    viewSections: document.querySelectorAll('.view-section'),
    activeList: document.getElementById('activeSubscriptionsList'),
    discoverList: document.getElementById('discoverList'),
    activeCount: document.getElementById('activeCount'),
    modal: document.getElementById('actionModal'),
    modalTitle: document.getElementById('modalTitle'),
    modalMessage: document.getElementById('modalMessage'),
    cancelModalBtn: document.getElementById('cancelModalBtn'),
    confirmModalBtn: document.getElementById('confirmModalBtn'),
    toast: document.getElementById('toast'),
    toastMessage: document.querySelector('.toast-message')
};

// --- Initialization ---
async function init() {
    detectContractMode();
    await fetchServerData();
    renderDiscover();
    renderActiveSubscriptions();
    setupEventListeners();
}

/**
 * Detect whether the contract has been deployed by checking if
 * CONTRACT_ID is not the placeholder. When deployed, we route
 * all subscription operations through the Soroban contract.
 */
function detectContractMode() {
    const placeholder = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    useContractMode = CONTRACT_ID !== placeholder;
    if (useContractMode) {
        console.log('[SubPro] Running in Smart Contract mode');
    } else {
        console.log('[SubPro] Running in SDK fallback mode (contract not deployed)');
    }
}

async function fetchServerData() {
    try {
        // Try fetching services from contract first
        if (useContractMode) {
            const contractServices = await contractFetchServices();
            if (contractServices.length > 0) {
                SaaSProducts = contractServices;
            }
        }

        // Fallback to REST API for services if contract returned nothing
        if (SaaSProducts.length === 0) {
            const prodRes = await fetch('/api/products');
            SaaSProducts = await prodRes.json();
        }

        // Fetch subscriptions: use contract if wallet connected + contract deployed
        if (useContractMode && currentWallet) {
            const contractSubs = await contractFetchUserSubs(currentWallet.publicKey);
            if (contractSubs.length > 0) {
                activeSubscriptions = contractSubs;
                return;
            }
        }

        // Fallback to REST API
        const subRes = await fetch('/api/subscriptions');
        activeSubscriptions = await subRes.json();
    } catch (error) {
        console.error("Failed to load API data:", error);
        showToast('Failed to connect to backend API.', 'error');
    }
}

function setupEventListeners() {
    // Navigation
    dom.navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const targetId = item.getAttribute('data-target');
            if(targetId) switchView(targetId, item);
        });
    });

    // Wallet
    dom.connectBtn.addEventListener('click', connectWallet);

    // Modal
    dom.cancelModalBtn.addEventListener('click', closeModal);
    dom.confirmModalBtn.addEventListener('click', executePendingAction);
}

// --- Navigation Logic ---
function switchView(viewId, activeNavItem) {
    dom.viewSections.forEach(section => section.classList.remove('active'));
    dom.navItems.forEach(nav => nav.classList.remove('active'));
    
    const targetSection = document.getElementById(viewId);
    if(targetSection) {
         targetSection.classList.add('active');
         activeNavItem.classList.add('active');
    }
}

// --- Wallet Logic (Real Freighter API) ---
async function connectWallet() {
    dom.connectBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="spin" style="animation: spin 1s linear infinite;">
            <circle cx="12" cy="12" r="10" stroke-opacity="0.25"></circle>
            <path d="M12 2a10 10 0 0 1 10 10" stroke-opacity="0.8"></path>
        </svg>
        <span>Connecting...</span>
    `;

    try {
        if (await isConnected()) {
            await setAllowed();
            const publicKey = await getPublicKey();
            currentWallet = {
                publicKey,
                balance: '0.00'
            };

            const server = new StellarSdk.Server('https://horizon-testnet.stellar.org');
            try {
                const account = await server.loadAccount(publicKey);
                const xlmBalance = account.balances.find(b => b.asset_type === 'native');
                if (xlmBalance) {
                    currentWallet.balance = parseFloat(xlmBalance.balance).toFixed(2);
                }
            } catch (e) {
                console.warn("Account not funded:", e);
                showToast('Account not active on Testnet', 'error');
            }

            dom.connectBtn.classList.add('hidden');
            dom.walletProfile.classList.remove('hidden');
            dom.pubKeyDisplay.textContent = currentWallet.publicKey.substring(0, 4) + '...' + currentWallet.publicKey.slice(-4);
            dom.balanceDisplay.textContent = `${currentWallet.balance} XLM`;
            
            showToast('Wallet Connected Successfully!', 'success');

            // Re-fetch data now that wallet is connected (may pull contract subs)
            await fetchServerData();
            renderActiveSubscriptions();
            renderDiscover();
        } else {
            showToast('Freighter extension not found!', 'error');
            dom.connectBtn.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"></path><path d="M21 12H13a2 2 0 0 0 0 4h8"></path></svg>
                <span>Connect Freighter</span>
            `;
        }
    } catch (e) {
        console.error("Wallet connection failed", e);
        showToast('Wallet connection failed', 'error');
        dom.connectBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"></path><path d="M21 12H13a2 2 0 0 0 0 4h8"></path></svg>
            <span>Connect Freighter</span>
        `;
    }
}

// --- Rendering Logic ---
function renderDiscover() {
    dom.discoverList.innerHTML = '';
    
    SaaSProducts.forEach(product => {
        // Check if already subscribed
        const isSubscribed = activeSubscriptions.some(sub => sub.productId === product.id);
        
        const card = document.createElement('div');
        card.className = 'sub-card glass-panel';
        card.innerHTML = `
            <div class="sub-header">
                <div class="sub-brand">
                    <div class="brand-icon">${escapeHTML(product.icon)}</div>
                    <div class="brand-info">
                        <h3>${escapeHTML(product.name)}</h3>
                        <p>${escapeHTML(product.provider)}</p>
                    </div>
                </div>
            </div>
            <p style="color: var(--text-muted); font-size: 14px; margin-top: -10px;">${escapeHTML(product.description || '')}</p>
            <div class="sub-details">
                <div class="detail-item price">
                    <span>Price</span>
                    <span>${escapeHTML(product.price)} ${escapeHTML(product.currency || 'XLM')}</span>
                </div>
                <div class="detail-item">
                    <span>Billing</span>
                    <span>${escapeHTML(product.billingCycle || 'Monthly')}</span>
                </div>
            </div>
            <button class="btn primary-btn btn-small" ${isSubscribed ? 'disabled style="opacity:0.5"' : `onclick="initiateSubscribe('${escapeHTML(product.id)}')"`}>
                ${isSubscribed ? 'Already Subscribed' : 'Subscribe Now'}
            </button>
        `;
        dom.discoverList.appendChild(card);
    });
}

function renderActiveSubscriptions() {
    dom.activeList.innerHTML = '';
    
    const activeSubs = activeSubscriptions.filter(s => s.status === 'active');
    dom.activeCount.textContent = activeSubs.length;
    
    let totalSpend = 0;
    activeSubs.forEach(s => {
        const product = SaaSProducts.find(p => p.id === s.productId);
        if (product) totalSpend += parseFloat(product.price || s.price || 0);
    });
    const spendElem = document.querySelector('.stats-row .stat-card:first-child .value');
    if (spendElem) spendElem.textContent = `${totalSpend.toFixed(2)} XLM`;

    if (activeSubscriptions.length === 0) {
        dom.activeList.innerHTML = '<p style="color: var(--text-muted);">No active subscriptions yet.</p>';
        return;
    }

    activeSubscriptions.forEach(sub => {
        const product = SaaSProducts.find(p => p.id === sub.productId);
        if(!product) return; // defensive block
        
        const isActive = sub.status === 'active';
        
        const card = document.createElement('div');
        card.className = 'sub-card glass-panel';

        // Use contractSubId if available, else subId
        const actionId = sub.contractSubId || sub.subId;

        card.innerHTML = `
            <div class="sub-header">
                <div class="sub-brand">
                    <div class="brand-icon">${escapeHTML(product.icon)}</div>
                    <div class="brand-info">
                        <h3>${escapeHTML(product.name)}</h3>
                        <p>${escapeHTML(product.provider)}</p>
                    </div>
                </div>
                <div class="status-badge ${isActive ? 'status-active' : 'status-paused'}">
                    ${escapeHTML(sub.status)}
                </div>
            </div>
            <div class="sub-details">
                <div class="detail-item price">
                    <span>Fee</span>
                    <span>${escapeHTML(product.price || sub.price)} ${escapeHTML(product.currency || 'XLM')}</span>
                </div>
                <div class="detail-item">
                    <span>Next Payment</span>
                    <span>${escapeHTML(sub.nextPayment)}</span>
                </div>
            </div>
            <div class="sub-actions">
                ${isActive 
                    ? `<button class="btn btn-warning btn-small" onclick="initiateAction('pause', '${escapeHTML(String(actionId))}')">Pause</button>`
                    : `<button class="btn btn-success btn-small" onclick="initiateAction('resume', '${escapeHTML(String(actionId))}')">Resume</button>`
                }
                <button class="btn btn-danger btn-small" onclick="initiateAction('cancel', '${escapeHTML(String(actionId))}')">Cancel</button>
            </div>
        `;
        dom.activeList.appendChild(card);
    });
}

// --- Business Logic & UX flows ---
window.initiateSubscribe = function(productId) {
    if (!currentWallet) {
        showToast('Please connect your Freighter wallet first', 'error');
        return;
    }
    
    const product = SaaSProducts.find(p => p.id === productId);
    pendingAction = { type: 'subscribe', productId, contractServiceId: product?.contractId };
    
    dom.modalTitle.textContent = 'Confirm Subscription';
    dom.modalMessage.innerHTML = `You are about to subscribe to <strong>${escapeHTML(product.name)}</strong> for ${escapeHTML(product.price)} ${escapeHTML(product.currency || 'XLM')} / month. Approve transaction in wallet?`;
    openModal();
}

window.initiateAction = function(actionType, subId) {
    const sub = activeSubscriptions.find(s => (s.subId === subId) || (String(s.contractSubId) === String(subId)));
    const product = SaaSProducts.find(p => p.id === sub?.productId);
    
    pendingAction = { type: actionType, subId, contractSubId: sub?.contractSubId };
    
    let title = '';
    let message = '';
    
    if(actionType === 'pause') {
        title = 'Pause Subscription';
        message = `Are you sure you want to pause <strong>${escapeHTML(product?.name)}</strong>? Payments will be halted immediately.`;
    } else if(actionType === 'resume') {
        title = 'Resume Subscription';
        message = `Are you sure you want to resume <strong>${escapeHTML(product?.name)}</strong>? Your next payment will be processed.`;
    } else if(actionType === 'cancel') {
        title = 'Cancel Subscription';
        message = `Are you sure you want to permanently cancel <strong>${escapeHTML(product?.name)}</strong>? This action cannot be undone.`;
    }
    
    dom.modalTitle.textContent = title;
    dom.modalMessage.innerHTML = message;
    openModal();
}

async function executePendingAction() {
    const action = pendingAction;
    pendingAction = null;
    dom.modal.classList.add('hidden');
    
    if (!action) return;

    try {
        if (action.type === 'subscribe') {
            showToast('Please sign the transaction in Freighter...', 'info');

            // ── Contract Path ─────────────────────────────────────────
            if (useContractMode && action.contractServiceId) {
                const subId = await contractSubscribe(
                    currentWallet.publicKey,
                    action.contractServiceId
                );

                if (subId) {
                    showToast(`Subscription #${subId} activated on-chain!`, 'success');
                } else {
                    showToast('Subscription created on-chain', 'success');
                }
            }
            // ── SDK Fallback Path ─────────────────────────────────────
            else {
                const server = new StellarSdk.Server('https://horizon-testnet.stellar.org');
                const sourceAccount = await server.loadAccount(currentWallet.publicKey);
                const fee = await server.fetchBaseFee();
                
                const product = SaaSProducts.find(p => p.id === action.productId);
                
                // Build the transaction
                const tx = new StellarSdk.TransactionBuilder(sourceAccount, {
                    fee,
                    networkPassphrase: StellarSdk.Networks.TESTNET
                })
                // Payment to self as a proof-of-concept for the dummy SaaS demo to avoid "unfunded recipient" Horizon errors
                .addOperation(StellarSdk.Operation.payment({
                    destination: currentWallet.publicKey, 
                    asset: StellarSdk.Asset.native(),
                    amount: String(product.price)
                }))
                .setTimeout(60)
                .build();

                // Sign using Freighter
                const signedTxStr = await signTransaction(tx.toXDR(), { network: 'TESTNET' });
                showToast('Submitting transaction to Horizon...', 'info');
                
                const signedTx = StellarSdk.TransactionBuilder.fromXDR(signedTxStr, StellarSdk.Networks.TESTNET);
                await server.submitTransaction(signedTx);
                
                // Register subscription on backend after blockchain confirms
                const res = await fetch('/api/subscriptions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ productId: action.productId })
                });
                
                if (res.ok) {
                    showToast('Subscription activated successfully!', 'success');
                } else {
                    const data = await res.json();
                    showToast(data.error || 'Failed to subscribe', 'error');
                }
            }
        } 
        else if (action.type === 'pause' || action.type === 'resume') {
            showToast('Processing action...', 'info');

            // ── Contract Path ─────────────────────────────────────────
            if (useContractMode && action.contractSubId) {
                if (action.type === 'pause') {
                    await contractPause(currentWallet.publicKey, action.contractSubId);
                } else {
                    await contractResume(currentWallet.publicKey, action.contractSubId);
                }
                showToast(`Subscription ${action.type === 'pause' ? 'paused' : 'resumed'} on-chain`, 'success');
            }
            // ── SDK Fallback Path ─────────────────────────────────────
            else {
                const targetStatus = action.type === 'pause' ? 'paused' : 'active';
                const res = await fetch(`/api/subscriptions/${action.subId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status: targetStatus })
                });
                
                if (res.ok) {
                    showToast(`Subscription ${targetStatus}`, 'success');
                } else {
                    showToast('Action failed', 'error');
                }
            }
        }
        else if (action.type === 'cancel') {
            showToast('Cancelling subscription...', 'info');

            // ── Contract Path ─────────────────────────────────────────
            if (useContractMode && action.contractSubId) {
                await contractCancel(currentWallet.publicKey, action.contractSubId);
                showToast('Subscription cancelled on-chain', 'success');
            }
            // ── SDK Fallback Path ─────────────────────────────────────
            else {
                const res = await fetch(`/api/subscriptions/${action.subId}`, {
                    method: 'DELETE'
                });
                
                if (res.ok) {
                    showToast('Subscription cancelled', 'success');
                } else {
                    showToast('Failed to cancel subscription', 'error');
                }
            }
        }

        // Sync updated state
        await fetchServerData();
        
        // Update user balance natively without server
        if (action.type === 'subscribe' && currentWallet) {
            const server = new StellarSdk.Server('https://horizon-testnet.stellar.org');
            const account = await server.loadAccount(currentWallet.publicKey);
            const xlmBalance = account.balances.find(b => b.asset_type === 'native');
            if (xlmBalance) {
                currentWallet.balance = parseFloat(xlmBalance.balance).toFixed(2);
                dom.balanceDisplay.textContent = `${currentWallet.balance} XLM`;
            }
        }
        
        // Re-render
        renderActiveSubscriptions();
        renderDiscover();
        
    } catch (error) {
        console.error('Action Error:', error);
        showToast('Transaction rejected or failed', 'error');
    }
}

// --- Utility Functions ---
function openModal() {
    dom.modal.classList.remove('hidden');
}

function closeModal() {
    dom.modal.classList.add('hidden');
    pendingAction = null;
}

function showToast(message, type = 'success') {
    dom.toastMessage.textContent = message;
    
    if (type === 'success') {
        dom.toast.style.borderLeft = '4px solid var(--success)';
    } else if (type === 'error') {
        dom.toast.style.borderLeft = '4px solid var(--danger)';
    } else {
        dom.toast.style.borderLeft = '4px solid var(--secondary)';
    }
    
    dom.toast.classList.add('show');
    
    setTimeout(() => {
        dom.toast.classList.remove('show');
    }, 3000);
}

// Start app
document.addEventListener('DOMContentLoaded', init);
