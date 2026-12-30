//! Dossier des fichiers envoyés et droits des fichiers sensibles : utilisés par des modules qui ne dépendent pas d'`upload`.

pub const UPLOAD_DIR: &str = "uploads";

/// Fichier lisible par le seul serveur (clé, sauvegardes) : ni les autres comptes de la machine, ni les outils TeX.
pub(crate) fn restrict(path: &std::path::Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)) {
            tracing::warn!("chmod 600 {}: {e}", path.display());
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}
