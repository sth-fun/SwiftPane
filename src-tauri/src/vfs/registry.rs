use crate::models::{DirectoryListing, PreviewData, ProviderCapabilities, ProviderInfo};
use crate::vfs::archive::BuiltinArchiveProvider;
use crate::vfs::local::{LocalFsProvider, LOCAL_PROVIDER_ID};
use crate::vfs::{is_reserved_scheme, is_valid_scheme, parse_uri_scheme, DirectoryProvider};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, RwLock};

type ResolvedSourceList = Vec<(String, Arc<dyn DirectoryProvider>)>;

pub struct ProviderRegistry {
    providers: RwLock<Vec<Arc<dyn DirectoryProvider>>>,
}

impl Default for ProviderRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl ProviderRegistry {
    pub fn new() -> Self {
        Self {
            providers: RwLock::new(vec![
                Arc::new(LocalFsProvider),
                Arc::new(BuiltinArchiveProvider),
            ]),
        }
    }

    pub fn global() -> &'static ProviderRegistry {
        static REGISTRY: OnceLock<ProviderRegistry> = OnceLock::new();
        REGISTRY.get_or_init(ProviderRegistry::new)
    }

    pub fn register(&self, provider: Arc<dyn DirectoryProvider>) -> Result<(), String> {
        let info = provider.info();
        let id = info.id.trim();
        if id.is_empty() {
            return Err("Provider id cannot be empty".to_string());
        }
        if info.schemes.is_empty() {
            return Err(format!(
                "Provider '{}' must declare at least one URI scheme",
                id
            ));
        }
        let mut normalized_schemes = Vec::with_capacity(info.schemes.len());
        for raw_scheme in &info.schemes {
            let scheme = raw_scheme.trim().to_ascii_lowercase();
            if !is_valid_scheme(&scheme) {
                return Err(format!(
                    "Invalid URI scheme '{}' declared by provider '{}'",
                    raw_scheme, id
                ));
            }
            if is_reserved_scheme(&scheme) {
                return Err(format!(
                    "URI scheme '{}' is reserved and cannot be claimed by provider '{}'",
                    scheme, id
                ));
            }
            normalized_schemes.push(scheme);
        }

        let mut guard = self
            .providers
            .write()
            .map_err(|_| "Provider registry lock poisoned".to_string())?;

        for existing in guard.iter() {
            let existing_info = existing.info();
            if existing_info.id.eq_ignore_ascii_case(id) {
                return Err(format!("Provider '{}' is already registered", id));
            }
            for s in &normalized_schemes {
                if existing_info
                    .schemes
                    .iter()
                    .any(|es| es.eq_ignore_ascii_case(s))
                {
                    return Err(format!(
                        "URI scheme '{}' is already handled by provider '{}'",
                        s, existing_info.id
                    ));
                }
            }
        }

        guard.push(provider);
        Ok(())
    }

    pub fn unregister(&self, provider_id: &str) -> bool {
        let trimmed = provider_id.trim();
        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case(LOCAL_PROVIDER_ID) {
            return false;
        }
        let Ok(mut guard) = self.providers.write() else {
            return false;
        };
        let before = guard.len();
        guard.retain(|p| {
            let info = p.info();
            info.is_builtin || !info.id.eq_ignore_ascii_case(trimmed)
        });
        guard.len() != before
    }

    pub fn list_providers(&self) -> Vec<ProviderInfo> {
        let Ok(guard) = self.providers.read() else {
            return Vec::new();
        };
        guard.iter().map(|p| p.info()).collect()
    }

    pub fn resolve(&self, path: &str) -> Result<Arc<dyn DirectoryProvider>, String> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err("Path cannot be empty".to_string());
        }
        let scheme = parse_uri_scheme(trimmed);
        if scheme.as_deref() == Some("swiftpane") {
            return Err(
                "Built-in virtual views cannot be opened as filesystem directories".to_string(),
            );
        }

        let guard = self
            .providers
            .read()
            .map_err(|_| "Provider registry lock poisoned".to_string())?;

        // Custom providers are evaluated before built-ins.
        for provider in guard.iter().filter(|p| !p.info().is_builtin) {
            if provider.handles(trimmed) {
                return Ok(Arc::clone(provider));
            }
        }
        for provider in guard.iter().filter(|p| p.info().is_builtin) {
            if provider.handles(trimmed) {
                return Ok(Arc::clone(provider));
            }
        }

        if let Some(s) = scheme {
            Err(format!(
                "No directory provider registered for scheme '{}'",
                s
            ))
        } else {
            Err(format!("No directory provider available for '{}'", trimmed))
        }
    }

    pub fn capabilities_for(&self, path: &str) -> ProviderCapabilities {
        self.resolve(path)
            .map(|p| p.info().capabilities)
            .unwrap_or_default()
    }

    pub fn resolve_same_provider(
        &self,
        paths: &[String],
        dest_dir: Option<&str>,
    ) -> Result<Arc<dyn DirectoryProvider>, String> {
        let first_target = paths
            .first()
            .map(String::as_str)
            .or(dest_dir)
            .ok_or_else(|| "No paths provided".to_string())?;
        let primary = self.resolve(first_target)?;
        let primary_id = primary.info().id;

        for path in paths.iter().skip(1) {
            let p = self.resolve(path)?;
            let pid = p.info().id;
            if pid != primary_id {
                return Err(format!(
                    "Cross-provider operation between '{}' and '{}' is not supported yet",
                    primary_id, pid
                ));
            }
        }
        if let Some(dest) = dest_dir {
            let dest_provider = self.resolve(dest)?;
            let did = dest_provider.info().id;
            if did != primary_id {
                return Err(format!(
                    "Cross-provider transfer between '{}' and '{}' is not supported yet",
                    primary_id, did
                ));
            }
        }
        Ok(primary)
    }

    pub fn list_dir(
        &self,
        path: &str,
        show_hidden: bool,
        dirs_only: bool,
    ) -> Result<DirectoryListing, String> {
        self.resolve(path)?.list_dir(path, show_hidden, dirs_only)
    }

    pub fn create_folder(&self, parent: &str, name: &str) -> Result<String, String> {
        self.resolve(parent)?.create_folder(parent, name)
    }

    pub fn create_file(&self, parent: &str, name: &str) -> Result<String, String> {
        self.resolve(parent)?.create_file(parent, name)
    }

    pub fn rename_item(&self, path: &str, new_name: &str) -> Result<(), String> {
        self.resolve(path)?.rename_item(path, new_name)
    }

    pub fn delete_items(&self, paths: &[String], permanent: bool) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        self.resolve_same_provider(paths, None)?
            .delete_items(paths, permanent)
    }

    pub fn copy_items(&self, sources: &[String], dest_dir: &str) -> Result<(), String> {
        if sources.is_empty() {
            return Ok(());
        }
        if let Ok(same) = self.resolve_same_provider(sources, Some(dest_dir)) {
            return same.copy_items(sources, dest_dir);
        }
        self.cross_provider_copy(sources, dest_dir)?;
        Ok(())
    }

    pub fn move_items(&self, sources: &[String], dest_dir: &str) -> Result<(), String> {
        if sources.is_empty() {
            return Ok(());
        }
        if let Ok(same) = self.resolve_same_provider(sources, Some(dest_dir)) {
            return same.move_items(sources, dest_dir);
        }

        let resolved_sources = self.resolve_source_providers(sources)?;
        for (_, src_provider) in &resolved_sources {
            let caps = src_provider.info().capabilities;
            if !caps.delete && !caps.trash {
                return Err(format!(
                    "Cannot move items out of read-only provider '{}'",
                    src_provider.info().id
                ));
            }
        }

        let succeeded = self.cross_provider_copy(sources, dest_dir)?;
        let mut by_provider: HashMap<String, (Arc<dyn DirectoryProvider>, Vec<String>)> =
            HashMap::new();
        for (src, provider) in resolved_sources {
            if succeeded.contains(&src) {
                let id = provider.info().id;
                by_provider
                    .entry(id)
                    .or_insert_with(|| (provider, Vec::new()))
                    .1
                    .push(src);
            }
        }
        for (_, (provider, paths)) in by_provider {
            let permanent = provider.info().capabilities.delete;
            provider.delete_items(&paths, permanent)?;
        }
        Ok(())
    }

    fn resolve_source_providers(&self, sources: &[String]) -> Result<ResolvedSourceList, String> {
        let mut out = Vec::with_capacity(sources.len());
        for src in sources {
            let provider = self.resolve(src)?;
            out.push((src.clone(), provider));
        }
        Ok(out)
    }

    fn cross_provider_copy(
        &self,
        sources: &[String],
        dest_dir: &str,
    ) -> Result<Vec<String>, String> {
        let dest_provider = self.resolve(dest_dir)?;
        let dest_id = dest_provider.info().id;
        if dest_id != LOCAL_PROVIDER_ID && !dest_provider.info().capabilities.write {
            return Err(format!(
                "Cross-provider destination '{}' is read-only",
                dest_id
            ));
        }

        let dest_local_dir = (dest_id == LOCAL_PROVIDER_ID)
            .then(|| PathBuf::from(dest_provider.normalize_path(dest_dir)));
        let resolved_sources = self.resolve_source_providers(sources)?;
        let mut copied = Vec::with_capacity(sources.len());

        for (src, src_provider) in resolved_sources {
            let src_id = src_provider.info().id;
            if let Some(local_dest) = &dest_local_dir {
                src_provider.copy_out(&src, local_dest)?;
            } else if src_id == LOCAL_PROVIDER_ID {
                let local_src = PathBuf::from(src_provider.normalize_path(&src));
                dest_provider.copy_in(&local_src, dest_dir)?;
            } else {
                let staging = TempStagingDir::new("cross-vfs")?;
                let staged_path = src_provider.copy_out(&src, staging.path())?;
                dest_provider.copy_in(&staged_path, dest_dir)?;
            }
            copied.push(src);
        }
        Ok(copied)
    }

    pub fn read_preview(&self, path: &str) -> Result<PreviewData, String> {
        self.resolve(path)?.read_preview(path)
    }
}

struct TempStagingDir {
    path: PathBuf,
}

impl TempStagingDir {
    fn new(label: &str) -> Result<Self, String> {
        static STAGING_SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = STAGING_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "swiftpane-vfs-{}-{}-{}",
            label,
            std::process::id(),
            seq
        ));
        std::fs::create_dir(&path)
            .map_err(|e| format!("Failed creating staging directory: {}", e))?;
        Ok(Self { path })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempStagingDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[tauri::command]
pub async fn list_providers() -> Vec<ProviderInfo> {
    ProviderRegistry::global().list_providers()
}

#[cfg(test)]
mod tests {
    use super::ProviderRegistry;
    use crate::models::{DirectoryListing, FileEntry, ProviderCapabilities, ProviderInfo};
    use crate::vfs::{is_reserved_scheme, parse_uri_scheme, DirectoryProvider};
    use std::sync::Arc;

    struct DummySftpProvider;

    impl DirectoryProvider for DummySftpProvider {
        fn info(&self) -> ProviderInfo {
            ProviderInfo {
                id: "plugin.sftp".to_string(),
                schemes: vec!["sftp".to_string()],
                display_name: "SFTP (Test)".to_string(),
                is_builtin: false,
                capabilities: ProviderCapabilities {
                    list: true,
                    read_file: true,
                    ..Default::default()
                },
            }
        }

        fn handles(&self, path: &str) -> bool {
            parse_uri_scheme(path).as_deref() == Some("sftp")
        }

        fn normalize_path(&self, raw: &str) -> String {
            raw.trim().to_string()
        }

        fn list_dir(
            &self,
            path: &str,
            _show_hidden: bool,
            _dirs_only: bool,
        ) -> Result<DirectoryListing, String> {
            Ok(DirectoryListing {
                path: self.normalize_path(path),
                entries: vec![FileEntry {
                    name: "nginx.conf".to_string(),
                    path: "sftp://prod/etc/nginx.conf".to_string(),
                    is_dir: false,
                    is_hidden: false,
                    is_system: false,
                    size: 512,
                    created_ms: 0,
                    modified_ms: 0,
                    accessed_ms: 0,
                    extension: "conf".to_string(),
                    file_type: "Config File".to_string(),
                    attributes: 0,
                    sync_status: String::new(),
                }],
                total_count: 1,
                total_size: 512,
            })
        }
    }

    struct ConflictingProvider {
        id: &'static str,
        scheme: &'static str,
    }

    impl DirectoryProvider for ConflictingProvider {
        fn info(&self) -> ProviderInfo {
            ProviderInfo {
                id: self.id.to_string(),
                schemes: vec![self.scheme.to_string()],
                display_name: self.id.to_string(),
                is_builtin: false,
                capabilities: ProviderCapabilities::default(),
            }
        }

        fn handles(&self, path: &str) -> bool {
            parse_uri_scheme(path).as_deref() == Some(self.scheme)
        }

        fn normalize_path(&self, raw: &str) -> String {
            raw.to_string()
        }

        fn list_dir(
            &self,
            _path: &str,
            _show_hidden: bool,
            _dirs_only: bool,
        ) -> Result<DirectoryListing, String> {
            unreachable!()
        }
    }

    #[test]
    fn parse_uri_scheme_handles_windows_unc_and_schemes() {
        assert_eq!(parse_uri_scheme(r"C:\Windows"), None);
        assert_eq!(parse_uri_scheme("D:/Work"), None);
        assert_eq!(parse_uri_scheme(r"\\nas\media"), None);
        assert_eq!(parse_uri_scheme("  "), None);
        assert_eq!(
            parse_uri_scheme("file:///C:/test"),
            Some("file".to_string())
        );
        assert_eq!(
            parse_uri_scheme("SFTP://prod/var/log"),
            Some("sftp".to_string())
        );
        assert_eq!(
            parse_uri_scheme("swiftpane://home"),
            Some("swiftpane".to_string())
        );
        assert!(is_reserved_scheme("swiftpane"));
        assert!(is_reserved_scheme("FILE"));
        assert!(!is_reserved_scheme("sftp"));
    }

    #[test]
    fn registry_routes_validates_unregisters_and_supports_cross_provider_transfers() {
        let reg = ProviderRegistry::new();
        assert_eq!(reg.list_providers().len(), 2);
        assert!(reg.list_providers().iter().any(|p| p.id == "local"));
        assert!(reg
            .list_providers()
            .iter()
            .any(|p| p.id == "builtin.archive"));
        assert!(reg.capabilities_for(r"C:\Windows").watch);
        assert!(reg.capabilities_for("archive://D:/docs.zip").read_file);
        assert!(!reg.capabilities_for("archive://D:/docs.zip").write);
        assert!(!reg.capabilities_for("swiftpane://home").list);
        assert!(!reg.capabilities_for("sftp://prod/etc").list);

        assert!(reg
            .resolve("sftp://prod/etc")
            .err()
            .unwrap()
            .contains("No directory provider registered for scheme 'sftp'"));
        assert!(reg
            .resolve("swiftpane://home")
            .err()
            .unwrap()
            .contains("Built-in virtual views"));

        reg.register(Arc::new(DummySftpProvider))
            .expect("custom sftp provider should register");
        assert_eq!(reg.list_providers().len(), 3);

        let listing = reg.list_dir("sftp://prod/etc", false, false).unwrap();
        assert_eq!(listing.entries.len(), 1);
        assert_eq!(listing.entries[0].name, "nginx.conf");
        assert!(reg.capabilities_for("sftp://prod/etc").list);
        assert!(!reg.capabilities_for("sftp://prod/etc").watch);

        // Unsupported operations return clear capability error
        let write_err = reg.create_folder("sftp://prod/etc", "sub").unwrap_err();
        assert!(write_err.contains("is not supported by provider 'plugin.sftp'"));

        // Reject reserved scheme, invalid scheme, duplicate id, duplicate scheme
        assert!(reg
            .register(Arc::new(ConflictingProvider {
                id: "bad.reserved",
                scheme: "swiftpane",
            }))
            .is_err());
        assert!(reg
            .register(Arc::new(ConflictingProvider {
                id: "bad.syntax",
                scheme: "123bad",
            }))
            .is_err());
        assert!(reg
            .register(Arc::new(ConflictingProvider {
                id: "plugin.sftp",
                scheme: "webdav",
            }))
            .is_err());
        assert!(reg
            .register(Arc::new(ConflictingProvider {
                id: "other.sftp",
                scheme: "SFTP",
            }))
            .is_err());

        // DummySftpProvider has no copy_out implementation -> returns unsupported error
        let cross_err = reg
            .copy_items(&["sftp://prod/etc/nginx.conf".to_string()], r"C:\Temp")
            .unwrap_err();
        assert!(cross_err.contains("is not supported by provider 'plugin.sftp'"));

        // Local built-ins cannot be unregistered; custom can
        assert!(!reg.unregister("local"));
        assert!(!reg.unregister("builtin.archive"));
        assert!(reg.unregister("plugin.sftp"));
        assert_eq!(reg.list_providers().len(), 2);
    }

    #[test]
    fn cross_provider_copy_and_move_bridge_local_and_vfs() {
        use std::sync::Mutex;

        struct MemVfsProvider {
            deleted: Arc<Mutex<Vec<String>>>,
            uploaded: Arc<Mutex<Vec<String>>>,
        }

        impl DirectoryProvider for MemVfsProvider {
            fn info(&self) -> ProviderInfo {
                ProviderInfo {
                    id: "plugin.mem".to_string(),
                    schemes: vec!["mem".to_string()],
                    display_name: "MemVFS".to_string(),
                    is_builtin: false,
                    capabilities: ProviderCapabilities {
                        list: true,
                        read_file: true,
                        write: true,
                        delete: true,
                        ..Default::default()
                    },
                }
            }

            fn handles(&self, path: &str) -> bool {
                parse_uri_scheme(path).as_deref() == Some("mem")
            }

            fn normalize_path(&self, raw: &str) -> String {
                raw.trim().to_string()
            }

            fn list_dir(
                &self,
                path: &str,
                _show_hidden: bool,
                _dirs_only: bool,
            ) -> Result<DirectoryListing, String> {
                Ok(DirectoryListing {
                    path: path.to_string(),
                    entries: Vec::new(),
                    total_count: 0,
                    total_size: 0,
                })
            }

            fn copy_out(
                &self,
                source: &str,
                local_dest_dir: &std::path::Path,
            ) -> Result<std::path::PathBuf, String> {
                let name = source.rsplit('/').next().unwrap_or("file.txt");
                let out = local_dest_dir.join(name);
                std::fs::write(&out, b"from-mem-vfs").map_err(|e| e.to_string())?;
                Ok(out)
            }

            fn copy_in(
                &self,
                local_source: &std::path::Path,
                dest_dir: &str,
            ) -> Result<(), String> {
                let body = std::fs::read_to_string(local_source).map_err(|e| e.to_string())?;
                self.uploaded
                    .lock()
                    .unwrap()
                    .push(format!("{}=>{}", dest_dir, body));
                Ok(())
            }

            fn delete_items(&self, paths: &[String], _permanent: bool) -> Result<(), String> {
                self.deleted.lock().unwrap().extend(paths.iter().cloned());
                Ok(())
            }
        }

        let reg = ProviderRegistry::new();
        let deleted = Arc::new(Mutex::new(Vec::new()));
        let uploaded = Arc::new(Mutex::new(Vec::new()));
        reg.register(Arc::new(MemVfsProvider {
            deleted: Arc::clone(&deleted),
            uploaded: Arc::clone(&uploaded),
        }))
        .unwrap();

        let temp_dir = super::TempStagingDir::new("reg-cross-test").unwrap();
        let dest_str = temp_dir.path().to_string_lossy().to_string();

        // VFS -> Local move copies out then deletes source
        reg.move_items(&["mem://box/hello.txt".to_string()], &dest_str)
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(temp_dir.path().join("hello.txt")).unwrap(),
            "from-mem-vfs"
        );
        assert_eq!(*deleted.lock().unwrap(), vec!["mem://box/hello.txt"]);

        // Local -> VFS copy uploads local file via copy_in
        let local_src = temp_dir
            .path()
            .join("hello.txt")
            .to_string_lossy()
            .to_string();
        reg.copy_items(&[local_src], "mem://target").unwrap();
        assert_eq!(
            *uploaded.lock().unwrap(),
            vec!["mem://target=>from-mem-vfs"]
        );

        // Moving out of read-only archive:// fails cleanly upfront
        let ro_err = reg
            .move_items(&["archive://D:/sample.zip!/a.txt".to_string()], &dest_str)
            .unwrap_err();
        assert!(ro_err.contains("read-only provider"));
    }
}
