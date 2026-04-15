#![no_std]

use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, token, Address, Env, Map, String, Vec,
};

// ─── Data Types ──────────────────────────────────────────────────────────────

/// Status of a subscription
#[derive(Clone, Debug, PartialEq)]
#[contracttype]
pub enum SubscriptionStatus {
    Active,
    Paused,
    Cancelled,
}

/// A registered SaaS service available for subscription
#[derive(Clone, Debug)]
#[contracttype]
pub struct Service {
    pub id: u32,
    pub name: String,
    pub provider: String,
    pub price: i128,
    pub billing_cycle_days: u32,
}

/// A user's subscription to a service
#[derive(Clone, Debug)]
#[contracttype]
pub struct Subscription {
    pub id: u32,
    pub subscriber: Address,
    pub service_id: u32,
    pub price: i128,
    pub status: SubscriptionStatus,
    pub next_payment: u64,
    pub auto_renew: bool,
    pub created_at: u64,
}

/// Storage keys for the contract
#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    TokenId,
    ServiceCount,
    Service(u32),
    SubCount,
    Subscription(u32),
    UserSubs(Address),
}

// ─── Contract ────────────────────────────────────────────────────────────────

#[contract]
pub struct SubscriptionManagerContract;

#[contractimpl]
impl SubscriptionManagerContract {
    // ─── Initialization ──────────────────────────────────────────────────────

    /// Initialize the subscription manager contract.
    ///
    /// # Arguments
    /// * `admin`    – The address that administers the protocol (registers services)
    /// * `token_id` – The SAC token contract address (native XLM wrapped)
    pub fn initialize(env: Env, admin: Address, token_id: Address) {
        if env.storage().instance().has(&DataKey::Admin) {
            panic!("Contract already initialized");
        }

        admin.require_auth();

        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::TokenId, &token_id);
        env.storage().instance().set(&DataKey::ServiceCount, &0u32);
        env.storage().instance().set(&DataKey::SubCount, &0u32);

        env.storage()
            .instance()
            .extend_ttl(518_400, 518_400);
    }

    // ─── Service Management (Admin Only) ─────────────────────────────────────

    /// Register a new SaaS service available for subscription.
    ///
    /// # Arguments
    /// * `admin`           – Must be the contract admin
    /// * `name`            – Human-readable service name
    /// * `provider`        – Provider / company name
    /// * `price`           – Monthly price in stroops (1 XLM = 10_000_000 stroops)
    /// * `billing_cycle_days` – Billing interval in days (e.g. 30)
    ///
    /// # Returns
    /// The ID of the newly registered service
    pub fn register_service(
        env: Env,
        admin: Address,
        name: String,
        provider: String,
        price: i128,
        billing_cycle_days: u32,
    ) -> u32 {
        admin.require_auth();
        Self::require_admin(&env, &admin);

        if price <= 0 {
            panic!("Price must be positive");
        }
        if billing_cycle_days == 0 {
            panic!("Billing cycle must be > 0 days");
        }

        let mut count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::ServiceCount)
            .unwrap_or(0);

        count += 1;

        let service = Service {
            id: count,
            name,
            provider,
            price,
            billing_cycle_days,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Service(count), &service);
        env.storage()
            .instance()
            .set(&DataKey::ServiceCount, &count);

        // Extend TTL (30 days ≈ 518 400 ledgers at 5s/ledger)
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Service(count), 518_400, 518_400);
        env.storage()
            .instance()
            .extend_ttl(518_400, 518_400);

        env.events()
            .publish((symbol_short!("service"), symbol_short!("created")), count);

        count
    }

    // ─── Subscription Lifecycle ──────────────────────────────────────────────

    /// Subscribe to a service. Transfers the first payment from the subscriber
    /// to the contract address.
    ///
    /// # Arguments
    /// * `subscriber`  – The address subscribing (must authorize)
    /// * `service_id`  – ID of the service to subscribe to
    ///
    /// # Returns
    /// The ID of the newly created subscription
    pub fn subscribe(env: Env, subscriber: Address, service_id: u32) -> u32 {
        subscriber.require_auth();

        // Verify the service exists
        let service = Self::get_service_internal(&env, service_id);

        // Prevent duplicate active subscriptions
        let user_subs = Self::get_user_sub_ids(&env, &subscriber);
        for i in 0..user_subs.len() {
            let sid = user_subs.get(i).unwrap();
            if let Some(existing) = env
                .storage()
                .persistent()
                .get::<DataKey, Subscription>(&DataKey::Subscription(sid))
            {
                if existing.service_id == service_id
                    && existing.status != SubscriptionStatus::Cancelled
                {
                    panic!("Already subscribed to this service");
                }
            }
        }

        // Transfer first payment: subscriber → contract
        let token_id: Address = env
            .storage()
            .instance()
            .get(&DataKey::TokenId)
            .unwrap();
        let token_client = token::Client::new(&env, &token_id);

        token_client.transfer(
            &subscriber,
            &env.current_contract_address(),
            &service.price,
        );

        // Create the subscription record
        let mut sub_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::SubCount)
            .unwrap_or(0);

        sub_count += 1;

        let now = env.ledger().timestamp();
        let cycle_seconds = (service.billing_cycle_days as u64) * 86_400;

        let subscription = Subscription {
            id: sub_count,
            subscriber: subscriber.clone(),
            service_id,
            price: service.price,
            status: SubscriptionStatus::Active,
            next_payment: now + cycle_seconds,
            auto_renew: true,
            created_at: now,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Subscription(sub_count), &subscription);
        env.storage()
            .instance()
            .set(&DataKey::SubCount, &sub_count);

        // Track subscription under the user
        let mut user_sub_ids = Self::get_user_sub_ids(&env, &subscriber);
        user_sub_ids.push_back(sub_count);
        env.storage()
            .persistent()
            .set(&DataKey::UserSubs(subscriber.clone()), &user_sub_ids);

        // Extend TTLs
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Subscription(sub_count), 518_400, 518_400);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::UserSubs(subscriber.clone()), 518_400, 518_400);
        env.storage()
            .instance()
            .extend_ttl(518_400, 518_400);

        env.events()
            .publish((symbol_short!("sub"), symbol_short!("created")), sub_count);

        sub_count
    }

    /// Process a recurring payment for an active subscription.
    /// Anyone can call this (e.g. a cron-bot or the subscriber themselves),
    /// but the subscriber must have pre-authorized the token allowance.
    ///
    /// # Arguments
    /// * `caller` – The address triggering the charge
    /// * `sub_id` – Subscription ID to charge
    pub fn charge_subscription(env: Env, caller: Address, sub_id: u32) {
        caller.require_auth();

        let mut subscription = Self::get_subscription_internal(&env, sub_id);

        if subscription.status != SubscriptionStatus::Active {
            panic!("Subscription is not active");
        }

        let now = env.ledger().timestamp();
        if now < subscription.next_payment {
            panic!("Payment is not yet due");
        }

        if !subscription.auto_renew {
            panic!("Auto-renew is disabled");
        }

        // Charge: subscriber → contract
        let token_id: Address = env
            .storage()
            .instance()
            .get(&DataKey::TokenId)
            .unwrap();
        let token_client = token::Client::new(&env, &token_id);

        token_client.transfer(
            &subscription.subscriber,
            &env.current_contract_address(),
            &subscription.price,
        );

        // Advance next_payment
        let service = Self::get_service_internal(&env, subscription.service_id);
        let cycle_seconds = (service.billing_cycle_days as u64) * 86_400;
        subscription.next_payment = now + cycle_seconds;

        env.storage()
            .persistent()
            .set(&DataKey::Subscription(sub_id), &subscription);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Subscription(sub_id), 518_400, 518_400);

        env.events()
            .publish((symbol_short!("sub"), symbol_short!("charged")), sub_id);
    }

    /// Pause an active subscription. Only the subscriber can pause.
    ///
    /// # Arguments
    /// * `subscriber` – Must match the subscription's subscriber address
    /// * `sub_id`     – Subscription ID
    pub fn pause_subscription(env: Env, subscriber: Address, sub_id: u32) {
        subscriber.require_auth();

        let mut subscription = Self::get_subscription_internal(&env, sub_id);

        Self::require_subscriber(&subscription, &subscriber);

        if subscription.status != SubscriptionStatus::Active {
            panic!("Subscription is not active");
        }

        subscription.status = SubscriptionStatus::Paused;

        env.storage()
            .persistent()
            .set(&DataKey::Subscription(sub_id), &subscription);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Subscription(sub_id), 518_400, 518_400);

        env.events()
            .publish((symbol_short!("sub"), symbol_short!("paused")), sub_id);
    }

    /// Resume a paused subscription. Recalculates the next payment date.
    ///
    /// # Arguments
    /// * `subscriber` – Must match the subscription's subscriber address
    /// * `sub_id`     – Subscription ID
    pub fn resume_subscription(env: Env, subscriber: Address, sub_id: u32) {
        subscriber.require_auth();

        let mut subscription = Self::get_subscription_internal(&env, sub_id);

        Self::require_subscriber(&subscription, &subscriber);

        if subscription.status != SubscriptionStatus::Paused {
            panic!("Subscription is not paused");
        }

        subscription.status = SubscriptionStatus::Active;

        // Recalculate next payment from now
        let service = Self::get_service_internal(&env, subscription.service_id);
        let cycle_seconds = (service.billing_cycle_days as u64) * 86_400;
        subscription.next_payment = env.ledger().timestamp() + cycle_seconds;

        env.storage()
            .persistent()
            .set(&DataKey::Subscription(sub_id), &subscription);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Subscription(sub_id), 518_400, 518_400);

        env.events()
            .publish((symbol_short!("sub"), symbol_short!("resumed")), sub_id);
    }

    /// Permanently cancel a subscription. Cannot be undone.
    ///
    /// # Arguments
    /// * `subscriber` – Must match the subscription's subscriber address
    /// * `sub_id`     – Subscription ID
    pub fn cancel_subscription(env: Env, subscriber: Address, sub_id: u32) {
        subscriber.require_auth();

        let mut subscription = Self::get_subscription_internal(&env, sub_id);

        Self::require_subscriber(&subscription, &subscriber);

        if subscription.status == SubscriptionStatus::Cancelled {
            panic!("Subscription is already cancelled");
        }

        subscription.status = SubscriptionStatus::Cancelled;
        subscription.auto_renew = false;

        env.storage()
            .persistent()
            .set(&DataKey::Subscription(sub_id), &subscription);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Subscription(sub_id), 518_400, 518_400);

        env.events()
            .publish((symbol_short!("sub"), symbol_short!("cancel")), sub_id);
    }

    // ─── Read-Only Queries ───────────────────────────────────────────────────

    /// Get a single service by ID
    pub fn get_service(env: Env, service_id: u32) -> Service {
        Self::get_service_internal(&env, service_id)
    }

    /// Get all registered services
    pub fn get_services(env: Env) -> Vec<Service> {
        let count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::ServiceCount)
            .unwrap_or(0);

        let mut services = Vec::new(&env);

        for i in 1..=count {
            if let Some(s) = env
                .storage()
                .persistent()
                .get::<DataKey, Service>(&DataKey::Service(i))
            {
                services.push_back(s);
            }
        }

        services
    }

    /// Get a single subscription by ID
    pub fn get_subscription(env: Env, sub_id: u32) -> Subscription {
        Self::get_subscription_internal(&env, sub_id)
    }

    /// Get all subscriptions for a given user address
    pub fn get_user_subscriptions(env: Env, user: Address) -> Vec<Subscription> {
        let sub_ids = Self::get_user_sub_ids(&env, &user);
        let mut subs = Vec::new(&env);

        for i in 0..sub_ids.len() {
            let sid = sub_ids.get(i).unwrap();
            if let Some(sub) = env
                .storage()
                .persistent()
                .get::<DataKey, Subscription>(&DataKey::Subscription(sid))
            {
                subs.push_back(sub);
            }
        }

        subs
    }

    /// Get total number of services registered
    pub fn get_service_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::ServiceCount)
            .unwrap_or(0)
    }

    /// Get total number of subscriptions created
    pub fn get_subscription_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::SubCount)
            .unwrap_or(0)
    }

    /// Get the admin address
    pub fn get_admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .unwrap()
    }

    // ─── Internal Helpers ────────────────────────────────────────────────────

    fn get_service_internal(env: &Env, service_id: u32) -> Service {
        env.storage()
            .persistent()
            .get(&DataKey::Service(service_id))
            .unwrap_or_else(|| panic!("Service not found"))
    }

    fn get_subscription_internal(env: &Env, sub_id: u32) -> Subscription {
        env.storage()
            .persistent()
            .get(&DataKey::Subscription(sub_id))
            .unwrap_or_else(|| panic!("Subscription not found"))
    }

    fn get_user_sub_ids(env: &Env, user: &Address) -> Vec<u32> {
        env.storage()
            .persistent()
            .get(&DataKey::UserSubs(user.clone()))
            .unwrap_or(Vec::new(env))
    }

    fn require_admin(env: &Env, address: &Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .unwrap();
        if *address != admin {
            panic!("Not authorized: admin only");
        }
    }

    fn require_subscriber(subscription: &Subscription, address: &Address) {
        if subscription.subscriber != *address {
            panic!("Not authorized: subscriber only");
        }
    }
}

// ─── Tests ───────────────────────────────────────────────────────────────────

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::{vec, Env, String};

    fn setup_contract() -> (
        Env,
        Address,         // contract_id
        Address,         // admin
        Address,         // token_id (mock)
    ) {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register(SubscriptionManagerContract, ());
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        let admin = Address::generate(&env);
        let token_id = Address::generate(&env);

        client.initialize(&admin, &token_id);

        (env, contract_id, admin, token_id)
    }

    fn register_test_service(
        env: &Env,
        contract_id: &Address,
        admin: &Address,
    ) -> u32 {
        let client = SubscriptionManagerContractClient::new(env, contract_id);

        client.register_service(
            admin,
            &String::from_str(env, "Web3 Storage"),
            &String::from_str(env, "IPFS+"),
            &250_000_000_i128, // 25 XLM in stroops
            &30,
        )
    }

    #[test]
    fn test_initialize() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        assert_eq!(client.get_admin(), admin);
        assert_eq!(client.get_service_count(), 0);
        assert_eq!(client.get_subscription_count(), 0);
    }

    #[test]
    #[should_panic(expected = "Contract already initialized")]
    fn test_double_initialize() {
        let (env, contract_id, admin, token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        // Second initialization should panic
        client.initialize(&admin, &token_id);
    }

    #[test]
    fn test_register_service() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        let id = register_test_service(&env, &contract_id, &admin);

        assert_eq!(id, 1);
        assert_eq!(client.get_service_count(), 1);

        let service = client.get_service(&1);
        assert_eq!(service.name, String::from_str(&env, "Web3 Storage"));
        assert_eq!(service.provider, String::from_str(&env, "IPFS+"));
        assert_eq!(service.price, 250_000_000_i128);
        assert_eq!(service.billing_cycle_days, 30);
    }

    #[test]
    fn test_register_multiple_services() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        let id2 = client.register_service(
            &admin,
            &String::from_str(&env, "Node Provider"),
            &String::from_str(&env, "QuickNode"),
            &500_000_000_i128,
            &30,
        );

        assert_eq!(id2, 2);
        assert_eq!(client.get_service_count(), 2);

        let services = client.get_services();
        assert_eq!(services.len(), 2);
    }

    #[test]
    #[should_panic(expected = "Not authorized: admin only")]
    fn test_register_service_not_admin() {
        let (env, contract_id, _admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        let non_admin = Address::generate(&env);

        client.register_service(
            &non_admin,
            &String::from_str(&env, "Rogue Service"),
            &String::from_str(&env, "Hacker"),
            &100_i128,
            &30,
        );
    }

    #[test]
    fn test_get_services() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        client.register_service(
            &admin,
            &String::from_str(&env, "Analytics Pro"),
            &String::from_str(&env, "StellarScan"),
            &150_000_000_i128,
            &30,
        );

        let all = client.get_services();
        assert_eq!(all.len(), 2);
    }

    #[test]
    fn test_pause_and_resume() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        let subscriber = Address::generate(&env);

        // Subscribe (mock auth means no real token transfer check)
        let sub_id = client.subscribe(&subscriber, &1);
        assert_eq!(sub_id, 1);

        let sub = client.get_subscription(&1);
        assert_eq!(sub.status, SubscriptionStatus::Active);

        // Pause
        client.pause_subscription(&subscriber, &1);
        let sub = client.get_subscription(&1);
        assert_eq!(sub.status, SubscriptionStatus::Paused);

        // Resume
        client.resume_subscription(&subscriber, &1);
        let sub = client.get_subscription(&1);
        assert_eq!(sub.status, SubscriptionStatus::Active);
    }

    #[test]
    fn test_cancel_subscription() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        let subscriber = Address::generate(&env);
        client.subscribe(&subscriber, &1);

        client.cancel_subscription(&subscriber, &1);

        let sub = client.get_subscription(&1);
        assert_eq!(sub.status, SubscriptionStatus::Cancelled);
        assert_eq!(sub.auto_renew, false);
    }

    #[test]
    #[should_panic(expected = "Subscription is already cancelled")]
    fn test_cancel_already_cancelled() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        let subscriber = Address::generate(&env);
        client.subscribe(&subscriber, &1);

        client.cancel_subscription(&subscriber, &1);
        client.cancel_subscription(&subscriber, &1); // Should panic
    }

    #[test]
    #[should_panic(expected = "Subscription is not active")]
    fn test_pause_cancelled_subscription() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        let subscriber = Address::generate(&env);
        client.subscribe(&subscriber, &1);
        client.cancel_subscription(&subscriber, &1);

        client.pause_subscription(&subscriber, &1); // Should panic
    }

    #[test]
    #[should_panic(expected = "Not authorized: subscriber only")]
    fn test_pause_by_non_subscriber() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        let subscriber = Address::generate(&env);
        let attacker = Address::generate(&env);
        client.subscribe(&subscriber, &1);

        client.pause_subscription(&attacker, &1); // Should panic
    }

    #[test]
    fn test_get_user_subscriptions() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        register_test_service(&env, &contract_id, &admin);

        client.register_service(
            &admin,
            &String::from_str(&env, "Node Provider"),
            &String::from_str(&env, "QuickNode"),
            &500_000_000_i128,
            &30,
        );

        let subscriber = Address::generate(&env);
        client.subscribe(&subscriber, &1);
        client.subscribe(&subscriber, &2);

        let user_subs = client.get_user_subscriptions(&subscriber);
        assert_eq!(user_subs.len(), 2);
    }

    #[test]
    fn test_full_lifecycle() {
        let (env, contract_id, admin, _token_id) = setup_contract();
        let client = SubscriptionManagerContractClient::new(&env, &contract_id);

        // 1. Register service
        register_test_service(&env, &contract_id, &admin);

        // 2. Subscribe
        let subscriber = Address::generate(&env);
        let sub_id = client.subscribe(&subscriber, &1);
        assert_eq!(sub_id, 1);

        let sub = client.get_subscription(&1);
        assert_eq!(sub.status, SubscriptionStatus::Active);
        assert_eq!(sub.auto_renew, true);

        // 3. Pause
        client.pause_subscription(&subscriber, &1);
        assert_eq!(
            client.get_subscription(&1).status,
            SubscriptionStatus::Paused
        );

        // 4. Resume
        client.resume_subscription(&subscriber, &1);
        assert_eq!(
            client.get_subscription(&1).status,
            SubscriptionStatus::Active
        );

        // 5. Cancel
        client.cancel_subscription(&subscriber, &1);
        let final_sub = client.get_subscription(&1);
        assert_eq!(final_sub.status, SubscriptionStatus::Cancelled);
        assert_eq!(final_sub.auto_renew, false);
    }
}
