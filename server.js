const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- Data Models (Mock In-Memory DB) ---
const SaaSProducts = [
    {
        id: 's1',
        name: 'Web3 Storage',
        provider: 'IPFS+',
        description: 'Decentralized cloud storage for your dApps.',
        price: '25.00',
        currency: 'XLM',
        billingCycle: 'Monthly',
        icon: 'S'
    },
    {
        id: 's2',
        name: 'Node Provider',
        provider: 'QuickNode',
        description: 'Premium RPC endpoints for Stellar network.',
        price: '50.00',
        currency: 'XLM',
        billingCycle: 'Monthly',
        icon: 'N'
    },
    {
        id: 's3',
        name: 'Analytics Pro',
        provider: 'StellarScan',
        description: 'Advanced on-chain analytics dashboard.',
        price: '15.00',
        currency: 'XLM',
        billingCycle: 'Monthly',
        icon: 'A'
    },
    {
        id: 's4',
        name: 'Oracle Service',
        provider: 'ChainLink',
        description: 'Reliable decentralized price feeds.',
        price: '100.00',
        currency: 'XLM',
        billingCycle: 'Monthly',
        icon: 'O'
    }
];

let activeSubscriptions = [
    {
        subId: 'as1',
        productId: 's2',
        status: 'active',
        nextPayment: '2026-04-15',
        autoRenew: true
    },
    {
        subId: 'as2',
        productId: 's3',
        status: 'paused',
        nextPayment: '2026-05-01',
        autoRenew: false
    }
];

// --- API Routes ---

// Get all available products
app.get('/api/products', (req, res) => {
    res.json(SaaSProducts);
});

// Get user subscriptions
app.get('/api/subscriptions', (req, res) => {
    res.json(activeSubscriptions);
});

// Create a new subscription
app.post('/api/subscriptions', (req, res) => {
    const { productId } = req.body;
    
    if (!productId) {
        return res.status(400).json({ error: 'Product ID is required.' });
    }

    // Check if the product exists
    const productExists = SaaSProducts.find(p => p.id === productId);
    if (!productExists) {
        return res.status(404).json({ error: 'Product not found.' });
    }

    // Check if already subscribed
    const alreadySubscribed = activeSubscriptions.some(sub => sub.productId === productId);
    if (alreadySubscribed) {
        return res.status(409).json({ error: 'Already subscribed to this product.' });
    }

    const newSub = {
        subId: 'as' + crypto.randomUUID().replace(/-/g, '').substring(0, 9),
        productId,
        status: 'active',
        nextPayment: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        autoRenew: true
    };
    
    activeSubscriptions.push(newSub);
    res.status(201).json({ message: 'Subscription successful', subscription: newSub });
});

// Update subscription status (pause/resume)
app.patch('/api/subscriptions/:subId', (req, res) => {
    const { subId } = req.params;
    const { status } = req.body;

    const subIndex = activeSubscriptions.findIndex(s => s.subId === subId);
    
    if (subIndex === -1) {
        return res.status(404).json({ error: 'Subscription not found.' });
    }
    
    if (status !== 'active' && status !== 'paused') {
        return res.status(400).json({ error: 'Invalid status. Must be "active" or "paused".' });
    }

    activeSubscriptions[subIndex].status = status;
    res.json({ message: `Subscription ${status}`, subscription: activeSubscriptions[subIndex] });
});

// Cancel and delete subscription
app.delete('/api/subscriptions/:subId', (req, res) => {
    const { subId } = req.params;

    const initialLength = activeSubscriptions.length;
    activeSubscriptions = activeSubscriptions.filter(s => s.subId !== subId);

    if (activeSubscriptions.length === initialLength) {
        return res.status(404).json({ error: 'Subscription not found.' });
    }

    res.json({ message: 'Subscription cancelled securely.' });
});

// Removed fallback for Express v5 path compat

// Start the server
app.listen(PORT, () => {
    console.log(`Express server running on http://localhost:${PORT}`);
});

module.exports = app; // Export for Vercel Serverless Function capability
