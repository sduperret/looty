use axum::extract::FromRef;
use dashmap::DashMap;
use openidconnect::core::CoreClient;
use openidconnect::{EndpointMaybeSet, EndpointNotSet, EndpointSet};

/// Client OIDC découvert (point d'autorisation connu ; jeton et profil selon le fournisseur).
pub type OidcClient = CoreClient<EndpointSet, EndpointNotSet, EndpointNotSet, EndpointNotSet, EndpointMaybeSet, EndpointMaybeSet>;
use sqlx::PgPool;
use std::sync::{Arc, OnceLock};
use uuid::Uuid;

use crate::hub::Hub;
use crate::settings;

type EventListener = fn(&AppState, Uuid, &serde_json::Value);

static LISTENER: OnceLock<EventListener> = OnceLock::new();

/// Fonction appelée à chaque `AppState::emit` (les webhooks d'espace). Posée au démarrage, pour que l'état ne dépende
/// pas des webhooks ; un second appel est ignoré.
pub fn on_event(listener: EventListener) {
    let _ = LISTENER.set(listener);
}

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub oidc_clients: Arc<DashMap<Uuid, OidcClient>>,
    pub hub: Arc<Hub>,
    pub base_url: String,
    /// Adresse, sans « / » final, donnée aux services qui appellent Looty (`INTEGRATIONS_BASE_URL`, sinon celle de Looty).
    pub integrations_url: String,
    /// Réveille la synchronisation CalDAV après une modification de tâche.
    pub caldav_notify: Arc<tokio::sync::Notify>,
    /// Mode démo (`LOOTY_DEMO`) : les routes qui sortent vers l'extérieur sont refusées.
    pub demo: bool,
    pub demo_limits: settings::DemoLimits,
    /// Comptes locaux (`LOOTY_LOCAL_ACCOUNTS`) : désactivés par défaut.
    pub local_accounts: bool,
    /// Inscription ouverte aux comptes locaux (`LOOTY_LOCAL_SIGNUP=open`), fermée par défaut.
    pub local_signup_open: bool,
    /// Code du premier compte local, lu dans les journaux du serveur.
    pub setup_code: Arc<String>,
}

impl FromRef<AppState> for PgPool {
    fn from_ref(state: &AppState) -> Self {
        state.pool.clone()
    }
}

impl AppState {
    pub fn new(pool: PgPool, base_url: String) -> Self {
        AppState {
            pool,
            oidc_clients: Arc::new(DashMap::new()),
            hub: Arc::new(Hub::new()),
            integrations_url: settings::resolve_integrations_url(settings::integrations_url().as_deref(), &base_url),
            base_url,
            caldav_notify: Arc::new(tokio::sync::Notify::new()),
            demo: settings::demo_enabled(),
            demo_limits: settings::DemoLimits::from_env(),
            local_accounts: settings::local_accounts_enabled(),
            local_signup_open: settings::local_signup_open(),
            setup_code: Arc::new(settings::new_setup_code()),
        }
    }

    /// Diffuse un événement temps réel à tous les membres connectés d'un workspace.
    pub async fn emit(&self, workspace_id: Uuid, event: serde_json::Value) {
        let kind = event["type"].as_str().unwrap_or_default();
        if kind.starts_with("TASK_") {
            self.caldav_notify.notify_one();
        }
        // Droits modifiés : le serveur de collaboration revérifie les documents ouverts.
        if matches!(kind, "MEMBERS_UPDATED" | "PAGE_PERMISSIONS_UPDATED" | "WORKSPACE_DELETED") {
            let _ = sqlx::query("SELECT pg_notify('looty_access', $1)").bind(workspace_id.to_string()).execute(&self.pool).await;
        }
        // Élément personnel (GLOSSARY) : seul son propriétaire en est prévenu.
        let owner = ["task", "page", "board", "project", "file", "study"]
            .iter()
            .find_map(|k| event.get(*k).and_then(|o| o.get("private_to")).and_then(|v| v.as_str()).and_then(|v| Uuid::parse_str(v).ok()));
        if let Some(listener) = LISTENER.get() {
            listener(self, workspace_id, &event);
        }
        match owner {
            Some(user) => self.hub.send_to(workspace_id, user, event).await,
            None => self.hub.broadcast(workspace_id, event).await,
        }
    }

    /// Événement destiné à une seule personne (tous ses onglets, dans chacun de ses espaces).
    pub async fn emit_user(&self, user_id: Uuid, event: serde_json::Value) {
        let spaces: Vec<Uuid> = sqlx::query_scalar("SELECT workspace_id FROM workspace_members WHERE user_id = $1")
            .bind(user_id.to_string())
            .fetch_all(&self.pool)
            .await
            .unwrap_or_default();
        for ws in spaces {
            self.hub.send_to(ws, user_id, event.clone()).await;
        }
    }
}
