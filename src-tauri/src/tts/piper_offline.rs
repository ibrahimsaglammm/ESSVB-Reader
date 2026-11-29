use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use async_trait::async_trait;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::error::AppError;
use crate::paths::ensure_inside;
use crate::settings::AppSettings;
use crate::tts::provider::{
    TtsDependencyItem, TtsInstallProgressPayload, TtsProvider, TtsProviderStatus, TtsRequest,
};

pub struct PiperOfflineTtsProvider {
    pub base_dir: PathBuf,
}

#[derive(Debug, Clone, Copy)]
pub struct PiperVoicePackSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub lang: &'static str,
    pub size_mb: u32,
    pub onnx_url: &'static str,
    pub json_url: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineVoicePackInfo {
    pub id: String,
    pub name: String,
    pub lang: String,
    pub size_mb: u32,
    pub installed: bool,
    pub model_path: String,
}

pub const PIPER_VOICE_CATALOG: &[PiperVoicePackSpec] = &[
    PiperVoicePackSpec {
        id: "tr_TR-fahrettin-medium",
        name: "Fahrettin (Türkçe Çevrimdışı Nöral)",
        lang: "tr-TR",
        size_mb: 63,
        onnx_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/tr/tr_TR/fahrettin/medium/tr_TR-fahrettin-medium.onnx",
        json_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/tr/tr_TR/fahrettin/medium/tr_TR-fahrettin-medium.onnx.json",
    },
    PiperVoicePackSpec {
        id: "tr_TR-dfki-medium",
        name: "DFKI (Türkçe Çevrimdışı Nöral)",
        lang: "tr-TR",
        size_mb: 63,
        onnx_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/tr/tr_TR/dfki/medium/tr_TR-dfki-medium.onnx",
        json_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/tr/tr_TR/dfki/medium/tr_TR-dfki-medium.onnx.json",
    },
    PiperVoicePackSpec {
        id: "tr_TR-fettah-medium",
        name: "Fettah (Türkçe Çevrimdışı Nöral)",
        lang: "tr-TR",
        size_mb: 63,
        onnx_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/tr/tr_TR/fettah/medium/tr_TR-fettah-medium.onnx",
        json_url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/tr/tr_TR/fettah/medium/tr_TR-fettah-medium.onnx.json",
    },
];

pub fn resolve_voice_pack(id: &str) -> Option<PiperVoicePackSpec> {
    PIPER_VOICE_CATALOG
        .iter()
        .copied()
        .find(|v| v.id == id.trim())
}

fn voices_root(base_dir: &Path) -> PathBuf {
    base_dir.join("voices")
}

fn piper_bin_dir(base_dir: &Path) -> PathBuf {
    base_dir.join("piper")
}

fn find_in_path(bin: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn find_managed_piper_binary(base_dir: &Path) -> Option<PathBuf> {
    let exe_name = if cfg!(windows) { "piper.exe" } else { "piper" };
    let local_bin = piper_bin_dir(base_dir).join(exe_name);
    if local_bin.is_file() {
        return Some(local_bin);
    }
    let nested_bin = piper_bin_dir(base_dir).join("piper").join(exe_name);
    if nested_bin.is_file() {
        return Some(nested_bin);
    }
    find_in_path("piper").or_else(|| find_in_path("piper-tts"))
}

pub fn find_espeak_data_dir(bin_path: &Path) -> Option<PathBuf> {
    let parent = bin_path.parent()?;
    let direct = parent.join("espeak-ng-data");
    if direct.is_dir() {
        return Some(direct);
    }
    let nested = parent.join("piper").join("espeak-ng-data");
    if nested.is_dir() {
        return Some(nested);
    }
    None
}

pub fn check_piper_runtime_ready(base_dir: &Path) -> bool {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return false;
    }
    let Some(bin) = find_managed_piper_binary(base_dir) else {
        return false;
    };
    if cfg!(windows) {
        find_espeak_data_dir(&bin).is_some()
    } else {
        true
    }
}

pub fn piper_dependency_items(base_dir: &Path, voice_id: &str) -> Vec<TtsDependencyItem> {
    let spec = resolve_voice_pack(voice_id).unwrap_or(PIPER_VOICE_CATALOG[0]);
    let runtime_ok = check_piper_runtime_ready(base_dir);
    let (onnx_path, json_path) = model_paths_for_pack(base_dir, spec.id);
    let model_ok = onnx_path.is_file() && json_path.is_file();

    vec![
        TtsDependencyItem {
            id: "piper-runtime".to_string(),
            name: if cfg!(windows) {
                "Piper Ses Motoru (piper.exe + espeak-ng-data)".to_string()
            } else {
                "Piper Ses Motoru (piper)".to_string()
            },
            installed: runtime_ok,
            required: true,
            details: if runtime_ok {
                "Çevrimdışı sentez ikilisi ve fonetik veri klasörü kurulu.".to_string()
            } else {
                "piper.exe ve espeak-ng-data bağımlılıkları eksik (~22 MB).".to_string()
            },
            auto_installable: cfg!(any(windows, target_os = "linux")),
        },
        TtsDependencyItem {
            id: format!("piper-model:{}", spec.id),
            name: format!("{} (.onnx Ses Modeli)", spec.name),
            installed: model_ok,
            required: true,
            details: if model_ok {
                "Türkçe nöral ONNX ses modeli indirildi.".to_string()
            } else {
                format!(
                    "Yaklaşık {} MB boyutundaki Türkçe ONNX ses modeli eksik.",
                    spec.size_mb
                )
            },
            auto_installable: true,
        },
    ]
}

fn emit_install_progress(app: Option<&AppHandle>, stage: &str, percent: u8, message: &str) {
    if let Some(handle) = app {
        let _ = handle.emit(
            "tts-install-progress",
            TtsInstallProgressPayload {
                provider_id: "piper".to_string(),
                stage: stage.to_string(),
                percent: percent.min(100),
                message: message.to_string(),
            },
        );
    }
}

pub fn model_paths_for_pack(base_dir: &Path, pack_id: &str) -> (PathBuf, PathBuf) {
    let dir = voices_root(base_dir).join(pack_id);
    (
        dir.join(format!("{pack_id}.onnx")),
        dir.join(format!("{pack_id}.onnx.json")),
    )
}

pub fn list_offline_voice_packs(base_dir: &Path) -> Vec<OfflineVoicePackInfo> {
    PIPER_VOICE_CATALOG
        .iter()
        .map(|spec| {
            let (onnx, cfg) = model_paths_for_pack(base_dir, spec.id);
            let installed = onnx.is_file() && cfg.is_file();
            OfflineVoicePackInfo {
                id: spec.id.to_string(),
                name: spec.name.to_string(),
                lang: spec.lang.to_string(),
                size_mb: spec.size_mb,
                installed,
                model_path: if installed {
                    onnx.to_string_lossy().to_string()
                } else {
                    String::new()
                },
            }
        })
        .collect()
}

async fn download_bytes_with_progress(
    client: &reqwest::Client,
    url: &str,
    app: Option<&AppHandle>,
    stage: &str,
    start_pct: u8,
    end_pct: u8,
    label: &str,
) -> Result<Vec<u8>, AppError> {
    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::Tts(format!("İndirme başarısız ({url}): {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Tts(format!(
            "İndirme sunucusu hata döndürdü ({}): {url}",
            resp.status()
        )));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut out = if total > 0 && total < 256 * 1024 * 1024 {
        Vec::with_capacity(total as usize)
    } else {
        Vec::new()
    };
    let mut received: u64 = 0;
    let mut last_pct = start_pct;
    emit_install_progress(app, stage, start_pct, &format!("{label} indiriliyor..."));

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| AppError::Tts(format!("İndirme akışı kesildi: {e}")))?
    {
        received = received.saturating_add(chunk.len() as u64);
        out.extend_from_slice(&chunk);
        if total > 0 {
            let frac = (received as f64 / total as f64).clamp(0.0, 1.0);
            let span = f64::from(end_pct.saturating_sub(start_pct));
            let pct = start_pct.saturating_add((frac * span).round() as u8);
            if pct >= last_pct.saturating_add(3) || pct >= end_pct {
                last_pct = pct;
                let mb_done = received as f64 / (1024.0 * 1024.0);
                let mb_total = total as f64 / (1024.0 * 1024.0);
                emit_install_progress(
                    app,
                    stage,
                    pct,
                    &format!("{label}: {mb_done:.1} / {mb_total:.1} MB"),
                );
            }
        }
    }

    emit_install_progress(app, stage, end_pct, &format!("{label} indirildi."));
    Ok(out)
}

#[cfg(any(windows, target_os = "linux"))]
async fn ensure_portable_piper_binary(
    base_dir: &Path,
    client: &reqwest::Client,
    app: Option<&AppHandle>,
) -> Result<(), AppError> {
    if check_piper_runtime_ready(base_dir) {
        return Ok(());
    }

    let bin_root = piper_bin_dir(base_dir);
    fs::create_dir_all(&bin_root)?;

    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        use std::io::Read;
        let url = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip";
        let archive_bytes = download_bytes_with_progress(
            client,
            url,
            app,
            "runtime",
            2,
            45,
            "Piper ses motoru (Windows)",
        )
        .await?;
        emit_install_progress(app, "runtime", 48, "Piper motor dosyaları açılıyor...");
        let target_dir = bin_root.clone();
        tokio::task::spawn_blocking(move || -> Result<(), AppError> {
            let cursor = std::io::Cursor::new(archive_bytes);
            let mut archive = zip::ZipArchive::new(cursor)
                .map_err(|e| AppError::Tts(format!("Piper zip açılamadı: {e}")))?;
            for i in 0..archive.len() {
                let mut entry = archive
                    .by_index(i)
                    .map_err(|e| AppError::Tts(format!("Piper zip girişi hatası: {e}")))?;
                let Some(enclosed) = entry.enclosed_name() else {
                    continue;
                };
                let out_path = target_dir.join(enclosed);
                if entry.is_dir() {
                    fs::create_dir_all(&out_path)?;
                } else {
                    if let Some(parent) = out_path.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    let mut buf = Vec::with_capacity(entry.size() as usize);
                    entry.read_to_end(&mut buf)?;
                    fs::write(&out_path, buf)?;
                }
            }
            Ok(())
        })
        .await
        .map_err(|e| AppError::Tts(e.to_string()))??;
    }

    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        let url = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz";
        let archive_bytes = download_bytes_with_progress(
            client,
            url,
            app,
            "runtime",
            2,
            45,
            "Piper ses motoru (Linux)",
        )
        .await?;
        emit_install_progress(app, "runtime", 48, "Piper motor arşivi açılıyor...");
        let target_dir = bin_root.clone();
        tokio::task::spawn_blocking(move || -> Result<(), AppError> {
            let gz = flate2::read::GzDecoder::new(std::io::Cursor::new(archive_bytes));
            let mut tar_archive = tar::Archive::new(gz);
            tar_archive
                .unpack(&target_dir)
                .map_err(|e| AppError::Tts(format!("Piper arşivi açılamadı: {e}")))?;
            Ok(())
        })
        .await
        .map_err(|e| AppError::Tts(e.to_string()))??;
    }

    let _ = (client, app);
    Ok(())
}

pub async fn download_offline_voice_pack(
    base_dir: &Path,
    voice_id: &str,
    user_confirmed: bool,
    app: Option<&AppHandle>,
) -> Result<OfflineVoicePackInfo, AppError> {
    if !user_confirmed {
        return Err(AppError::NetworkDisabled(
            "Çevrimdışı ses paketi indirmesi için kullanıcı onayı gereklidir.".into(),
        ));
    }
    let spec = resolve_voice_pack(voice_id)
        .ok_or_else(|| AppError::Validation(format!("Geçersiz ses paketi kimliği: {voice_id}")))?;

    let client = reqwest::Client::builder()
        .user_agent("ESSVB-Reader/0.3.1")
        .timeout(Duration::from_secs(240))
        .build()
        .map_err(|e| AppError::Tts(e.to_string()))?;

    #[cfg(any(windows, target_os = "linux"))]
    ensure_portable_piper_binary(base_dir, &client, app).await?;

    let pack_dir = voices_root(base_dir).join(spec.id);
    fs::create_dir_all(&pack_dir)?;
    let (onnx_path, json_path) = model_paths_for_pack(base_dir, spec.id);
    let _ = ensure_inside(&voices_root(base_dir), &onnx_path)?;
    let _ = ensure_inside(&voices_root(base_dir), &json_path)?;

    let onnx_bytes =
        download_bytes_with_progress(&client, spec.onnx_url, app, "model", 52, 94, spec.name)
            .await?;
    let json_bytes = download_bytes_with_progress(
        &client,
        spec.json_url,
        app,
        "config",
        95,
        99,
        "Ses yapılandırması",
    )
    .await?;
    if onnx_bytes.len() < 1_000_000 {
        return Err(AppError::Tts(
            "İndirilen ONNX ses modeli eksik görünüyor.".into(),
        ));
    }

    fs::write(&onnx_path, onnx_bytes)?;
    fs::write(&json_path, json_bytes)?;
    emit_install_progress(
        app,
        "done",
        100,
        &format!("{} kurulumu tamamlandı.", spec.name),
    );

    Ok(OfflineVoicePackInfo {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        lang: spec.lang.to_string(),
        size_mb: spec.size_mb,
        installed: true,
        model_path: onnx_path.to_string_lossy().to_string(),
    })
}

pub fn delete_offline_voice_pack(base_dir: &Path, voice_id: &str) -> Result<(), AppError> {
    let spec = resolve_voice_pack(voice_id)
        .ok_or_else(|| AppError::Validation(format!("Geçersiz ses paketi kimliği: {voice_id}")))?;
    let pack_dir = voices_root(base_dir).join(spec.id);
    if pack_dir.exists() {
        let verified = ensure_inside(&voices_root(base_dir), &pack_dir)?;
        fs::remove_dir_all(verified)?;
    }
    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
async fn run_piper_synthesis(
    bin: &Path,
    model_path: &Path,
    text: &str,
    rate: f32,
) -> Result<Vec<u8>, AppError> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    use tokio::process::Command;

    let tmp = std::env::temp_dir().join(format!("essvb-piper-{}.wav", uuid::Uuid::new_v4()));
    let length_scale = (1.0 / rate.clamp(0.5, 2.5)).to_string();

    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Some(bin_dir) = bin.parent() {
        cmd.current_dir(bin_dir);
    }
    if let Some(espeak_dir) = find_espeak_data_dir(bin) {
        cmd.arg("--espeak_data").arg(espeak_dir);
    }

    let mut child = cmd
        .arg("--model")
        .arg(model_path)
        .arg("--length_scale")
        .arg(&length_scale)
        .arg("--output_file")
        .arg(&tmp)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| AppError::Tts(format!("Piper motoru çalıştırılamadı: {e}")))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .await
            .map_err(|e| AppError::Tts(format!("Piper girişine yazılamadı: {e}")))?;
        drop(stdin);
    }

    let output = child
        .wait_with_output()
        .await
        .map_err(|e| AppError::Tts(format!("Piper işlemi beklenemedi: {e}")))?;

    if !output.status.success() {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::Tts(format!(
            "Piper sentez hatası: {}",
            String::from_utf8_lossy(&output.stderr)
        )));
    }

    let bytes = fs::read(&tmp)?;
    let _ = fs::remove_file(&tmp);
    Ok(bytes)
}

#[async_trait]
impl TtsProvider for PiperOfflineTtsProvider {
    fn id(&self) -> &'static str {
        "piper"
    }

    async fn status(&self, settings: &AppSettings) -> TtsProviderStatus {
        let packs = list_offline_voice_packs(&self.base_dir);
        let active_pack = packs
            .iter()
            .find(|p| p.id == settings.piper_voice_id && p.installed)
            .or_else(|| packs.iter().find(|p| p.installed));
        let runtime_ok = check_piper_runtime_ready(&self.base_dir);
        let desktop_ready = cfg!(any(windows, target_os = "linux")) && runtime_ok;

        if let Some(pack) = active_pack {
            TtsProviderStatus {
                provider_id: "piper".to_string(),
                available: desktop_ready,
                voice_name: pack.name.clone(),
                details: if desktop_ready {
                    "Gömülü çevrimdışı Türkçe Piper ONNX motoru hazır".to_string()
                } else if cfg!(any(target_os = "android", target_os = "ios")) {
                    "Ses paketi indirildi; mobil cihazda sistem sesi kullanılabilir".to_string()
                } else {
                    "Ses modeli mevcut ancak Piper motoru (piper.exe + espeak-ng-data) eksik"
                        .to_string()
                },
                setup_hint_tr: if desktop_ready {
                    String::new()
                } else {
                    "Oynat tuşuna basınca çıkan kırmızı uyarıdan Tek Tuşla Kur ile otomatik tamamlayabilirsiniz."
                        .to_string()
                },
                setup_hint_en: String::new(),
            }
        } else {
            TtsProviderStatus {
                provider_id: "piper".to_string(),
                available: false,
                voice_name: "Fahrettin (Piper ONNX)".to_string(),
                details: if runtime_ok {
                    "Piper motoru hazır; seçili Türkçe ONNX ses paketi henüz kurulmadı".to_string()
                } else {
                    "Piper motoru (piper.exe + espeak-ng-data) ve Türkçe ONNX ses paketi eksik"
                        .to_string()
                },
                setup_hint_tr: "Sesli Oynatıcı > Çevrimdışı Ses kartından veya Play uyarı kutusundan Tek Tuşla Kur yapın.".to_string(),
                setup_hint_en: "Install Piper engine and Turkish voice pack with 1-click setup.".to_string(),
            }
        }
    }

    async fn synthesize(&self, req: &TtsRequest) -> Result<(Vec<u8>, String, String), AppError> {
        let spec =
            resolve_voice_pack(&req.settings.piper_voice_id).unwrap_or(PIPER_VOICE_CATALOG[0]);
        let (onnx_path, json_path) = model_paths_for_pack(&self.base_dir, spec.id);
        if !onnx_path.is_file() || !json_path.is_file() {
            return Err(AppError::Tts(format!(
                "{} çevrimdışı ses paketi henüz indirilmemiş. Önce Çevrimdışı Ses kartından indirin.",
                spec.name
            )));
        }

        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            return Err(AppError::Tts(
                "Mobil platformda çevrimdışı seslendirme için Sistem Türkçe Sesini kullanın veya bölümü çevrimdışı önbelleğe indirin."
                    .into(),
            ));
        }

        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let bin = find_managed_piper_binary(&self.base_dir).ok_or_else(|| {
                AppError::Tts(
                    "Piper ikili dosyası bulunamadı. Paketi yeniden indirerek otomatik kurabilirsiniz."
                        .into(),
                )
            })?;
            let wav = run_piper_synthesis(&bin, &onnx_path, &req.text, req.rate).await?;
            Ok((wav, spec.name.to_string(), req.text.clone()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn piper_dependency_report_detects_missing_runtime_and_model() {
        let dir = TempDir::new().unwrap();
        let items = piper_dependency_items(dir.path(), "tr_TR-fahrettin-medium");
        assert_eq!(items.len(), 2);
        assert!(!items[1].installed);
        assert!(items[1].auto_installable);
    }
}
