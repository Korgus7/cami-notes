use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::AppHandle;

const GITHUB_RELEASES_LATEST_URL: &str =
    "https://api.github.com/repos/Korgus7/cami-notes/releases/latest";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub release_notes: Option<String>,
    pub platform: String,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    size: Option<u64>,
}

fn normalize_version(raw: &str) -> String {
    raw.trim().trim_start_matches(['v', 'V']).to_string()
}

fn parse_semver_tuple(v: &str) -> (u64, u64, u64) {
    let clean = normalize_version(v);
    let core = clean.split('-').next().unwrap_or(&clean);
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "android") {
        "android"
    } else {
        "other"
    }
}

fn pick_platform_asset<'a>(assets: &'a [GitHubAsset], platform: &str) -> Option<&'a GitHubAsset> {
    match platform {
        "windows" => assets
            .iter()
            .find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with("-setup.exe") || lower.ends_with(".exe")
            })
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
            }),
        "android" => assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with(".apk")),
        _ => None,
    }
}

#[tauri::command]
pub fn get_app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let platform = current_platform().to_string();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent(format!("CamiNotes/{current_version}"))
        .build()
        .map_err(|e| format!("Nepodarilo sa inicializovať HTTP klienta: {e}"))?;

    let response = client
        .get(GITHUB_RELEASES_LATEST_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Nepodarilo sa pripojiť na GitHub: {e}"))?;

    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(
            "Nebolo nájdené žiadne verejné vydanie na GitHube (repozitár musí byť Public)."
                .to_string(),
        );
    }
    if !status.is_success() {
        return Err(format!("GitHub vrátil chybu HTTP {}.", status.as_u16()));
    }

    let release: GitHubRelease = response
        .json()
        .await
        .map_err(|e| format!("Neplatná odpoveď z GitHub Releases: {e}"))?;

    if release.draft || release.prerelease {
        return Ok(UpdateCheckResult {
            current_version: current_version.clone(),
            latest_version: current_version,
            update_available: false,
            release_url: release.html_url,
            download_url: None,
            asset_name: None,
            asset_size: None,
            release_notes: None,
            platform,
        });
    }

    let latest_version = normalize_version(&release.tag_name);
    let update_available = is_newer_version(&latest_version, &current_version);
    let asset = pick_platform_asset(&release.assets, &platform);

    Ok(UpdateCheckResult {
        current_version,
        latest_version,
        update_available,
        release_url: release.html_url,
        download_url: asset.map(|a| a.browser_download_url.clone()),
        asset_name: asset.map(|a| a.name.clone()),
        asset_size: asset.and_then(|a| a.size),
        release_notes: release.body.filter(|b| !b.trim().is_empty()),
        platform,
    })
}

#[cfg(target_os = "windows")]
fn is_allowed_download_url(url: &str) -> bool {
    let trimmed = url.trim();
    trimmed.starts_with("https://github.com/Korgus7/cami-notes/releases/download/")
        || trimmed.starts_with("https://objects.githubusercontent.com/")
        || trimmed.starts_with("https://release-assets.githubusercontent.com/")
}

#[cfg(target_os = "windows")]
fn sanitize_installer_name(name: Option<&str>) -> String {
    let fallback = "CamiNotes-setup.exe";
    let raw = name.unwrap_or(fallback).trim();
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if cleaned.is_empty() || !cleaned.to_ascii_lowercase().ends_with(".exe") {
        fallback.to_string()
    } else {
        cleaned
    }
}

#[tauri::command]
pub async fn install_windows_update(
    app: AppHandle,
    download_url: String,
    asset_name: Option<String>,
) -> Result<(), String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, download_url, asset_name);
        Err("Automatická inštalácia .exe je podporovaná len na Windows.".to_string())
    }

    #[cfg(target_os = "windows")]
    {
        use std::fs::{self, File};
        use std::io::Write;
        use std::process::Command;
        use tauri::Emitter;

        if !is_allowed_download_url(&download_url) {
            return Err("Nepovolená adresa na stiahnutie aktualizácie.".to_string());
        }

        let current_version = app.package_info().version.to_string();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(300))
            .user_agent(format!("CamiNotes/{current_version}"))
            .build()
            .map_err(|e| format!("Chyba HTTP klienta: {e}"))?;

        let mut response = client
            .get(&download_url)
            .send()
            .await
            .map_err(|e| format!("Nepodarilo sa stiahnuť inštalátor: {e}"))?;

        if !response.status().is_success() {
            return Err(format!(
                "Sťahovanie aktualizácie zlyhalo (HTTP {}).",
                response.status().as_u16()
            ));
        }

        let total = response.content_length();
        let update_dir = std::env::temp_dir().join("CamiNotes-Update");
        fs::create_dir_all(&update_dir)
            .map_err(|e| format!("Nepodarilo sa vytvoriť dočasný priečinok: {e}"))?;

        let filename = sanitize_installer_name(asset_name.as_deref());
        let dest_path = update_dir.join(filename);
        let mut file = File::create(&dest_path)
            .map_err(|e| format!("Nepodarilo sa uložiť súbor aktualizácie: {e}"))?;

        let mut downloaded: u64 = 0;
        let mut last_reported_pct: Option<u8> = None;

        let _ = app.emit(
            "update-download-progress",
            UpdateDownloadProgress {
                downloaded: 0,
                total,
                percent: total.map(|_| 0),
            },
        );

        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|e| format!("Chyba počas sťahovania aktualizácie: {e}"))?
        {
            file.write_all(&chunk)
                .map_err(|e| format!("Chyba zápisu aktualizácie na disk: {e}"))?;
            downloaded += chunk.len() as u64;

            let pct = total.and_then(|t| {
                if t > 0 {
                    Some(((downloaded.saturating_mul(100)) / t).min(100) as u8)
                } else {
                    None
                }
            });

            if pct != last_reported_pct || pct.is_none() {
                last_reported_pct = pct;
                let _ = app.emit(
                    "update-download-progress",
                    UpdateDownloadProgress {
                        downloaded,
                        total,
                        percent: pct,
                    },
                );
            }
        }

        file.flush()
            .map_err(|e| format!("Chyba pri dokončení zápisu inštalátora: {e}"))?;
        drop(file);

        Command::new(&dest_path)
            .spawn()
            .map_err(|e| format!("Nepodarilo sa spustiť inštalátor aktualizácie: {e}"))?;

        // Give the IPC response a brief moment to return cleanly before exiting so the installer can replace the exe
        let app_for_exit = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app_for_exit.exit(0);
        });

        Ok(())
    }
}
