use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use async_trait::async_trait;
use serde::Serialize;

use crate::error::AppError;
use crate::paths::ensure_inside;
use crate::settings::AppSettings;
use crate::tts::provider::{TtsProvider, TtsProviderStatus, TtsRequest};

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

async fn download_bytes(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, AppError> {
    let resp = client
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
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AppError::Tts(format!("İndirilen veri okunamadı: {e}")))?;
    Ok(bytes.to_vec())
}

#[cfg(any(windows, target_os = "linux"))]
async fn ensure_portable_piper_binary(
    base_dir: &Path,
    client: &reqwest::Client,
) -> Result<(), AppError> {
    if find_managed_piper_binary(base_dir).is_some() {
        return Ok(());
    }

    let bin_root = piper_bin_dir(base_dir);
    fs::create_dir_all(&bin_root)?;

    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        use std::io::Read;
        let url = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip";
        let archive_bytes = download_bytes(client, url).await?;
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
        let archive_bytes = download_bytes(client, url).await?;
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

    let _ = client;
    Ok(())
}

pub async fn download_offline_voice_pack(
    base_dir: &Path,
    voice_id: &str,
    user_confirmed: bool,
) -> Result<OfflineVoicePackInfo, AppError> {
    if !user_confirmed {
        return Err(AppError::NetworkDisabled(
            "Çevrimdışı ses paketi indirmesi için kullanıcı onayı gereklidir.".into(),
        ));
    }
    let spec = resolve_voice_pack(voice_id)
        .ok_or_else(|| AppError::Validation(format!("Geçersiz ses paketi kimliği: {voice_id}")))?;

    let client = reqwest::Client::builder()
        .user_agent("ESSVB-Reader/0.3.0")
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| AppError::Tts(e.to_string()))?;

    #[cfg(any(windows, target_os = "linux"))]
    ensure_portable_piper_binary(base_dir, &client).await?;

    let pack_dir = voices_root(base_dir).join(spec.id);
    fs::create_dir_all(&pack_dir)?;
    let (onnx_path, json_path) = model_paths_for_pack(base_dir, spec.id);
    let _ = ensure_inside(&voices_root(base_dir), &onnx_path)?;
    let _ = ensure_inside(&voices_root(base_dir), &json_path)?;

    let onnx_bytes = download_bytes(&client, spec.onnx_url).await?;
    let json_bytes = download_bytes(&client, spec.json_url).await?;
    if onnx_bytes.len() < 1_000_000 {
        return Err(AppError::Tts(
            "İndirilen ONNX ses modeli eksik görünüyor.".into(),
        ));
    }

    fs::write(&onnx_path, onnx_bytes)?;
    fs::write(&json_path, json_bytes)?;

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

    let mut child = Command::new(bin)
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
        let has_bin = find_managed_piper_binary(&self.base_dir).is_some();
        let desktop_ready = cfg!(any(windows, target_os = "linux")) && has_bin;

        if let Some(pack) = active_pack {
            TtsProviderStatus {
                provider_id: "piper".to_string(),
                available: desktop_ready,
                voice_name: pack.name.clone(),
                details: if desktop_ready {
                    "Gömülü çevrimdışı Türkçe Piper ONNX motoru hazır".to_string()
                } else {
                    "Ses paketi indirildi; mobil cihazda bölüm ön-indirme veya sistem sesi kullanılabilir".to_string()
                },
                setup_hint_tr: String::new(),
                setup_hint_en: String::new(),
            }
        } else {
            TtsProviderStatus {
                provider_id: "piper".to_string(),
                available: false,
                voice_name: "Fahrettin (Piper ONNX)".to_string(),
                details: "Henüz indirilebilir çevrimdışı Piper Türkçe ses paketi kurulmadı"
                    .to_string(),
                setup_hint_tr: "Sesli Oynatıcı > Çevrimdışı Ses kartından Fahrettin / DFKI paketini tek tıkla indirin.".to_string(),
                setup_hint_en: "Download a Turkish Piper voice pack from the Teleprompter Offline Voice card.".to_string(),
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
