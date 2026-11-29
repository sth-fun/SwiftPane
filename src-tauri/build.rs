use std::path::Path;
use std::process::Command;

fn emit_git_rerun_hints(repo_root: &Path) {
    let git_dir = repo_root.join(".git");
    if !git_dir.is_dir() {
        return;
    }

    let head_path = git_dir.join("HEAD");
    if head_path.exists() {
        println!("cargo:rerun-if-changed={}", head_path.display());
        if let Ok(head) = std::fs::read_to_string(&head_path) {
            if let Some(rel_ref) = head.trim().strip_prefix("ref: ") {
                let ref_path = git_dir.join(rel_ref);
                if ref_path.exists() {
                    println!("cargo:rerun-if-changed={}", ref_path.display());
                }
            }
        }
    }

    let packed_refs = git_dir.join("packed-refs");
    if packed_refs.exists() {
        println!("cargo:rerun-if-changed={}", packed_refs.display());
    }
}

fn resolve_build_number(repo_root: Option<&Path>) -> String {
    if let Ok(raw) = std::env::var("SWIFTPANE_BUILD_NUMBER") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit()) {
            return trimmed.to_string();
        }
    }

    if let Some(root) = repo_root {
        if let Ok(output) = Command::new("git")
            .args(["rev-list", "--count", "HEAD"])
            .current_dir(root)
            .output()
        {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                let trimmed = text.trim();
                if !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit()) {
                    return trimmed.to_string();
                }
            }
        }
    }

    "0".to_string()
}

fn main() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir.parent();

    println!("cargo:rerun-if-env-changed=SWIFTPANE_BUILD_NUMBER");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    if let Some(root) = repo_root {
        emit_git_rerun_hints(root);
    }

    let build_number = resolve_build_number(repo_root);
    println!("cargo:rustc-env=SWIFTPANE_BUILD_NUMBER={build_number}");

    tauri_build::build()
}
