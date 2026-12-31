//! Diffusion temps réel et présence des personnes connectées, en mémoire. La connexion WebSocket est dans `ws.rs`.

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::{broadcast, RwLock};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct UserPresence {
    pub user_id: String,
    pub location: String, // "page:<uuid>", "board:<uuid>", "task:<uuid>", "home", "calendar", "hidden"...
    pub updated_at: i64,
    /// « active » ou « idle » (onglet en arrière-plan / inactif).
    #[serde(default = "active")]
    pub status: String,
    /// Depuis quand la personne est à cet endroit (ms).
    #[serde(default)]
    pub since: i64,
    /// Membre que la personne suit (son écran suit le sien) : affiché chez la personne suivie.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub following: Option<String>,
}

fn active() -> String {
    "active".into()
}

/// Message diffusé dans une room. `to` restreint la livraison à un seul utilisateur.
#[derive(Clone, Debug)]
pub struct Envelope {
    pub to: Option<Uuid>,
    pub payload: Arc<str>,
}

/// Présence et diffusion temps réel : une room par workspace.
#[derive(Default)]
pub struct Hub {
    rooms: RwLock<HashMap<Uuid, broadcast::Sender<Envelope>>>,
    presence: RwLock<HashMap<Uuid, HashMap<Uuid, UserPresence>>>,
    connections: RwLock<HashMap<Uuid, HashMap<Uuid, usize>>>,
}

impl Hub {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn room(&self, workspace_id: Uuid) -> broadcast::Sender<Envelope> {
        if let Some(tx) = self.rooms.read().await.get(&workspace_id) {
            return tx.clone();
        }
        let mut rooms = self.rooms.write().await;
        rooms
            .entry(workspace_id)
            .or_insert_with(|| broadcast::channel(512).0)
            .clone()
    }

    pub async fn broadcast(&self, workspace_id: Uuid, event: serde_json::Value) {
        let tx = self.room(workspace_id).await;
        let _ = tx.send(Envelope { to: None, payload: event.to_string().into() });
    }

    pub async fn send_to(&self, workspace_id: Uuid, user_id: Uuid, event: serde_json::Value) {
        let tx = self.room(workspace_id).await;
        let _ = tx.send(Envelope { to: Some(user_id), payload: event.to_string().into() });
    }

    pub async fn presence_list(&self, workspace_id: Uuid) -> Vec<UserPresence> {
        self.presence
            .read()
            .await
            .get(&workspace_id)
            .map(|m| m.values().cloned().collect())
            .unwrap_or_default()
    }

    pub async fn connected(&self, workspace_id: Uuid, user_id: Uuid) {
        *self
            .connections
            .write()
            .await
            .entry(workspace_id)
            .or_default()
            .entry(user_id)
            .or_insert(0) += 1;

        let presence = {
            let mut p = self.presence.write().await;
            p.entry(workspace_id)
                .or_default()
                .entry(user_id)
                .or_insert_with(|| {
                    let now = chrono::Utc::now().timestamp_millis();
                    UserPresence { user_id: user_id.to_string(), location: "home".into(), updated_at: now, status: active(), since: now, following: None }
                })
                .clone()
        };
        self.broadcast(workspace_id, serde_json::json!({ "type": "USER_PRESENCE_UPDATE", "presence": presence }))
            .await;
    }

    pub async fn disconnected(&self, workspace_id: Uuid, user_id: Uuid) {
        let (is_last, is_workspace_empty) = {
            let mut conns = self.connections.write().await;
            let m = conns.entry(workspace_id).or_default();
            let remaining = m.get_mut(&user_id).map(|c| {
                *c = c.saturating_sub(1);
                *c
            });
            let last = if remaining.unwrap_or(0) == 0 {
                m.remove(&user_id);
                true
            } else {
                false
            };
            let ws_empty = m.is_empty();
            if ws_empty {
                conns.remove(&workspace_id);
            }
            (last, ws_empty)
        };
        if is_last {
            {
                let mut p = self.presence.write().await;
                if let Some(m) = p.get_mut(&workspace_id) {
                    m.remove(&user_id);
                    if m.is_empty() {
                        p.remove(&workspace_id);
                    }
                }
            }
            self.broadcast(workspace_id, serde_json::json!({ "type": "USER_OFFLINE", "user_id": user_id }))
                .await;
        }
        if is_workspace_empty {
            let mut rooms = self.rooms.write().await;
            if let Some(tx) = rooms.get(&workspace_id) {
                if tx.receiver_count() == 0 {
                    rooms.remove(&workspace_id);
                }
            }
        }
    }

    pub async fn set_location(&self, workspace_id: Uuid, user_id: Uuid, location: String, status: String, following: Option<Uuid>) {
        let now = chrono::Utc::now().timestamp_millis();
        let presence = {
            let mut all = self.presence.write().await;
            let room = all.entry(workspace_id).or_default();
            // « Depuis » ne change que si l'endroit change (pas pour actif / inactif).
            let since = room.get(&user_id).filter(|p| p.location == location).map(|p| p.since).unwrap_or(now);
            // On ne suit que quelqu'un de connecté à cet espace (et jamais soi-même).
            let following = following.filter(|f| *f != user_id && room.contains_key(f)).map(|f| f.to_string());
            let p = UserPresence { user_id: user_id.to_string(), location, updated_at: now, status, since, following };
            room.insert(user_id, p.clone());
            p
        };
        self.broadcast(workspace_id, serde_json::json!({ "type": "USER_PRESENCE_UPDATE", "presence": presence }))
            .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPACE: Uuid = Uuid::from_u128(1);
    const ANA: Uuid = Uuid::from_u128(2);

    #[tokio::test]
    async fn an_event_reaches_its_space_only_and_names_its_only_recipient() {
        let hub = Hub::new();
        let mut here = hub.room(SPACE).await.subscribe();
        let mut elsewhere = hub.room(Uuid::from_u128(9)).await.subscribe();
        hub.broadcast(SPACE, serde_json::json!({ "type": "A" })).await;
        hub.send_to(SPACE, ANA, serde_json::json!({ "type": "B" })).await;
        let (a, b) = (here.recv().await.unwrap(), here.recv().await.unwrap());
        assert_eq!((a.to, &*a.payload), (None, r#"{"type":"A"}"#));
        assert_eq!((b.to, &*b.payload), (Some(ANA), r#"{"type":"B"}"#));
        assert!(elsewhere.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_person_stays_present_until_the_last_tab_closes_then_the_room_goes() {
        let hub = Hub::new();
        hub.connected(SPACE, ANA).await;
        hub.connected(SPACE, ANA).await;
        hub.disconnected(SPACE, ANA).await;
        assert_eq!(hub.presence_list(SPACE).await.len(), 1);
        hub.disconnected(SPACE, ANA).await;
        assert!(hub.presence_list(SPACE).await.is_empty());
        assert!(hub.rooms.read().await.is_empty() && hub.connections.read().await.is_empty());
    }
}
