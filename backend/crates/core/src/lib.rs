//! Socle du serveur : erreurs, état partagé, droits d'accès, temps réel, chiffrement et garde-fous réseau.
//!
//! Ne dépend d'aucune fonction de Looty (tableaux, documents, mail…) : ce sont elles qui en dépendent.

pub mod access;
pub mod bg;
pub mod crypto;
pub mod error;
pub mod hub;
pub mod net_guard;
pub mod paths;
pub mod settings;
pub mod state;
