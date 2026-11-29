use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use futures_util::{SinkExt, StreamExt};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::time::timeout;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

use crate::error::AppError;
use crate::settings::AppSettings;
use crate::tts::provider::{
    TtsDependencyItem, TtsInstallProgressPayload, TtsProvider, TtsProviderStatus, TtsRequest,
    TtsVoiceInfo,
};

const EDGE_TOKEN: &str = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const EDGE_SEC_MS_GEC_VERSION: &str = "1-143.0.3650.75";
const EDGE_ORIGIN: &str = "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold";
const EDGE_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.3650.75";

static CLOCK_SKEW_SECS: AtomicI64 = AtomicI64::new(0);

pub struct EdgeNeuralTtsProvider {
    pub base_dir: PathBuf,
}

#[derive(Debug, Clone, Copy)]
pub struct EdgeVoiceSpec {
    pub id: &'static str,
    pub display_name: &'static str,
    pub lang: &'static str,
}

pub const EDGE_VOICE_CATALOG: &[EdgeVoiceSpec] = &[
    EdgeVoiceSpec {
        id: "tr-TR-EmelNeural",
        display_name: "Emel (Doğal Türkçe Kadın)",
        lang: "tr-TR",
    },
    EdgeVoiceSpec {
        id: "tr-TR-AhmetNeural",
        display_name: "Ahmet (Doğal Türkçe Erkek)",
        lang: "tr-TR",
    },
    EdgeVoiceSpec {
        id: "en-US-AvaNeural",
        display_name: "Ava (Natural English Female)",
        lang: "en-US",
    },
    EdgeVoiceSpec {
        id: "en-US-AndrewNeural",
        display_name: "Andrew (Natural English Male)",
        lang: "en-US",
    },
];

pub fn list_edge_voices() -> Vec<TtsVoiceInfo> {
    EDGE_VOICE_CATALOG
        .iter()
        .map(|v| TtsVoiceInfo {
            id: v.id.to_string(),
            name: v.display_name.to_string(),
            lang: v.lang.to_string(),
            provider: "edge".to_string(),
            offline: false,
            quality: "Nöral".to_string(),
            downloaded: None,
        })
        .collect()
}

pub fn resolve_edge_voice(requested: &str) -> EdgeVoiceSpec {
    EDGE_VOICE_CATALOG
        .iter()
        .copied()
        .find(|v| v.id == requested.trim())
        .unwrap_or(EDGE_VOICE_CATALOG[0])
}

/// Computes `Sec-MS-GEC` hash required by Microsoft Edge Read-Aloud endpoint:
/// Windows epoch ticks rounded down to 5-minute intervals, suffixed with `TrustedClientToken`.
pub fn compute_sec_ms_gec(unix_secs: u64) -> String {
    const WIN_EPOCH_OFFSET_SECS: u64 = 11_644_473_600;
    const INTERVAL_SECS: u64 = 300;
    let total_secs = unix_secs.saturating_add(WIN_EPOCH_OFFSET_SECS);
    let rounded_secs = total_secs - (total_secs % INTERVAL_SECS);
    let ticks = rounded_secs.saturating_mul(10_000_000);
    let payload = format!("{ticks}{EDGE_TOKEN}");
    let digest = Sha256::digest(payload.as_bytes());
    hex::encode_upper(digest)
}

pub fn escape_ssml_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() && c != '\n' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out
}

pub fn format_prosody_rate(rate: f32) -> String {
    let clamped = rate.clamp(0.5, 2.5);
    let pct = ((clamped - 1.0) * 100.0).round() as i32;
    if pct >= 0 {
        format!("+{pct}%")
    } else {
        format!("{pct}%")
    }
}

fn extract_audio_payload(binary: &[u8]) -> Option<&[u8]> {
    if binary.len() < 2 {
        return None;
    }
    let header_len = u16::from_be_bytes([binary[0], binary[1]]) as usize;
    let offset = 2 + header_len;
    if offset <= binary.len() {
        let header_slice = &binary[2..offset];
        if header_slice
            .windows(b"Path:audio".len())
            .any(|w| w == b"Path:audio")
        {
            return Some(&binary[offset..]);
        }
    }
    if let Some(pos) = binary
        .windows(b"Path:audio\r\n".len())
        .position(|w| w == b"Path:audio\r\n")
    {
        return Some(&binary[pos + b"Path:audio\r\n".len()..]);
    }
    None
}

fn adjusted_unix_secs() -> u64 {
    let raw = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let skew = CLOCK_SKEW_SECS.load(Ordering::Relaxed);
    raw.saturating_add(skew).max(0) as u64
}

async fn sync_server_clock_skew() {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .build()
    else {
        return;
    };
    let Ok(resp) = client
        .head("https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=6A5AA1D4EAFF4E9FB37E23D68491D6F4")
        .send()
        .await
    else {
        return;
    };
    if let Some(date_hdr) = resp.headers().get("date").and_then(|v| v.to_str().ok()) {
        if let Ok(parsed) = chrono::DateTime::parse_from_rfc2822(date_hdr) {
            let local_now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let skew = parsed.timestamp().saturating_sub(local_now);
            CLOCK_SKEW_SECS.store(skew, Ordering::Relaxed);
        }
    }
}

pub fn find_edge_tts_cli(base_dir: &Path) -> Option<PathBuf> {
    let venv_bin = if cfg!(windows) {
        base_dir
            .join("edge-venv")
            .join("Scripts")
            .join("edge-tts.exe")
    } else {
        base_dir.join("edge-venv").join("bin").join("edge-tts")
    };
    if venv_bin.is_file() {
        return Some(venv_bin);
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        let exe_name = if cfg!(windows) {
            "edge-tts.exe"
        } else {
            "edge-tts"
        };
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn find_python_executable() -> Option<String> {
    let candidates = if cfg!(windows) {
        vec!["python", "python3", "py"]
    } else {
        vec!["python3", "python"]
    };
    let path_var = std::env::var_os("PATH")?;
    for name in candidates {
        let exe_name = if cfg!(windows) {
            format!("{name}.exe")
        } else {
            name.to_string()
        };
        for dir in std::env::split_paths(&path_var) {
            if dir.join(&exe_name).is_file() {
                return Some(name.to_string());
            }
        }
    }
    None
}

pub async fn install_edge_tts_cli(
    base_dir: &Path,
    app: Option<&AppHandle>,
) -> Result<(), AppError> {
    let Some(python_cmd) = find_python_executable() else {
        return Err(AppError::Tts(
            "Otomatik edge-tts kurulumu için Python bulunamadı. Alternatif olarak Piper Çevrimdışı Türkçe sesi tek tuşla kurabilirsiniz."
                .into(),
        ));
    };

    if let Some(h) = app {
        let _ = h.emit(
            "tts-install-progress",
            TtsInstallProgressPayload {
                provider_id: "edge".to_string(),
                stage: "venv".to_string(),
                percent: 25,
                message: "edge-tts çalışma ortamı oluşturuluyor...".to_string(),
            },
        );
    }

    let venv_dir = base_dir.join("edge-venv");
    let mut mk_venv = tokio::process::Command::new(&python_cmd);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        mk_venv.creation_flags(CREATE_NO_WINDOW);
    }
    let venv_out = mk_venv
        .arg("-m")
        .arg("venv")
        .arg(&venv_dir)
        .output()
        .await
        .map_err(|e| AppError::Tts(format!("Python sanal ortamı oluşturulamadı: {e}")))?;
    if !venv_out.status.success() {
        return Err(AppError::Tts(format!(
            "Python sanal ortam hatası: {}",
            String::from_utf8_lossy(&venv_out.stderr)
        )));
    }

    if let Some(h) = app {
        let _ = h.emit(
            "tts-install-progress",
            TtsInstallProgressPayload {
                provider_id: "edge".to_string(),
                stage: "pip".to_string(),
                percent: 65,
                message: "edge-tts paketi indiriliyor ve kuruluyor...".to_string(),
            },
        );
    }

    let venv_pip = if cfg!(windows) {
        venv_dir.join("Scripts").join("pip.exe")
    } else {
        venv_dir.join("bin").join("pip")
    };
    let mut install_cmd = tokio::process::Command::new(&venv_pip);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        install_cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let pip_out = install_cmd
        .arg("install")
        .arg("--upgrade")
        .arg("edge-tts")
        .output()
        .await
        .map_err(|e| AppError::Tts(format!("pip çalıştırılamadı: {e}")))?;
    if !pip_out.status.success() {
        return Err(AppError::Tts(format!(
            "edge-tts kurulumu başarısız: {}",
            String::from_utf8_lossy(&pip_out.stderr)
        )));
    }

    if let Some(h) = app {
        let _ = h.emit(
            "tts-install-progress",
            TtsInstallProgressPayload {
                provider_id: "edge".to_string(),
                stage: "done".to_string(),
                percent: 100,
                message: "edge-tts kurulumu tamamlandı.".to_string(),
            },
        );
    }
    Ok(())
}

pub async fn check_edge_dependency_items(base_dir: &Path) -> Vec<TtsDependencyItem> {
    let cli_ok = find_edge_tts_cli(base_dir).is_some();
    let network_ok = if cli_ok {
        true
    } else {
        timeout(
            Duration::from_millis(2200),
            tokio::net::TcpStream::connect("speech.platform.bing.com:443"),
        )
        .await
        .map(|r| r.is_ok())
        .unwrap_or(false)
    };
    let python_ok = find_python_executable().is_some();

    vec![TtsDependencyItem {
        id: "edge-transport".to_string(),
        name: "Edge Nöral Ses Bağlantısı / edge-tts Aracı".to_string(),
        installed: cli_ok || network_ok,
        required: true,
        details: if cli_ok {
            "Yerel edge-tts aracı kurulu ve hazır.".to_string()
        } else if network_ok {
            "Microsoft Edge Nöral ses sunucusu erişilebilir.".to_string()
        } else if python_ok {
            "Edge sunucusuna doğrudan erişilemedi ve edge-tts aracı kurulu değil (Python üzerinden 1 tıkla kurulabilir).".to_string()
        } else {
            "Edge Nöral ses sunucusuna erişilemedi (internet / güvenlik duvarı veya edge-tts + Python eksik).".to_string()
        },
        auto_installable: python_ok,
    }]
}

async fn synthesize_via_edge_cli(
    cli_path: &Path,
    text: &str,
    voice: EdgeVoiceSpec,
    rate: f32,
) -> Result<Vec<u8>, AppError> {
    let tmp = std::env::temp_dir().join(format!("essvb-edge-{}.mp3", Uuid::new_v4()));
    let rate_str = format_prosody_rate(rate);
    let mut cmd = tokio::process::Command::new(cli_path);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .arg("--voice")
        .arg(voice.id)
        .arg("--rate")
        .arg(&rate_str)
        .arg("--text")
        .arg(text)
        .arg("--write-media")
        .arg(&tmp)
        .output()
        .await
        .map_err(|e| AppError::Tts(format!("edge-tts çalıştırılamadı: {e}")))?;

    if !output.status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(AppError::Tts(format!(
            "edge-tts hatası: {}",
            String::from_utf8_lossy(&output.stderr)
        )));
    }
    let bytes = std::fs::read(&tmp)?;
    let _ = std::fs::remove_file(&tmp);
    Ok(bytes)
}

async fn synthesize_edge_ws(
    text: &str,
    voice: EdgeVoiceSpec,
    rate: f32,
) -> Result<Vec<u8>, AppError> {
    let connection_id = Uuid::new_v4().simple().to_string();
    let request_id = Uuid::new_v4().simple().to_string();
    let muid = Uuid::new_v4().simple().to_string().to_uppercase();
    let unix_secs = adjusted_unix_secs();
    let sec_ms_gec = compute_sec_ms_gec(unix_secs);

    let ws_url = format!(
        "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken={EDGE_TOKEN}&ConnectionId={connection_id}&Sec-MS-GEC={sec_ms_gec}&Sec-MS-GEC-Version={EDGE_SEC_MS_GEC_VERSION}"
    );

    let mut req = ws_url
        .into_client_request()
        .map_err(|e| AppError::Tts(format!("Edge TTS istek URL hatası: {e}")))?;
    let headers = req.headers_mut();
    headers.insert("Origin", HeaderValue::from_static(EDGE_ORIGIN));
    headers.insert("User-Agent", HeaderValue::from_static(EDGE_USER_AGENT));
    headers.insert("Pragma", HeaderValue::from_static("no-cache"));
    headers.insert("Cache-Control", HeaderValue::from_static("no-cache"));
    if let Ok(cookie_val) = HeaderValue::from_str(&format!("muid={muid};")) {
        headers.insert("Cookie", cookie_val);
    }

    let (mut ws_stream, _) = timeout(Duration::from_secs(10), connect_async(req))
        .await
        .map_err(|_| AppError::Tts("Edge Nöral TTS bağlantı zaman aşımı".into()))?
        .map_err(|e| AppError::Tts(format!("Edge Nöral TTS bağlantı hatası: {e}")))?;

    let config_msg = concat!(
        "Content-Type:application/json; charset=utf-8\r\n",
        "Path:speech.config\r\n\r\n",
        r#"{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}"#
    );
    ws_stream
        .send(Message::Text(config_msg.to_string()))
        .await
        .map_err(|e| AppError::Tts(format!("Edge TTS yapılandırma gönderilemedi: {e}")))?;

    let rate_str = format_prosody_rate(rate);
    let escaped_text = escape_ssml_text(text);
    let ssml = format!(
        "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='{}'><voice name='{}'><prosody pitch='+0Hz' rate='{}'>{}</prosody></voice></speak>",
        voice.lang, voice.id, rate_str, escaped_text
    );
    let ssml_msg = format!(
        "X-RequestId:{request_id}\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n{ssml}"
    );
    ws_stream
        .send(Message::Text(ssml_msg))
        .await
        .map_err(|e| AppError::Tts(format!("Edge TTS metin gönderilemedi: {e}")))?;

    let mut audio_buf: Vec<u8> = Vec::with_capacity(24 * 1024);
    let collect_res = timeout(Duration::from_secs(18), async {
        while let Some(frame) = ws_stream.next().await {
            let msg = frame.map_err(|e| AppError::Tts(format!("Edge TTS akış hatası: {e}")))?;
            match msg {
                Message::Binary(bin) => {
                    if let Some(chunk) = extract_audio_payload(&bin) {
                        audio_buf.extend_from_slice(chunk);
                    }
                }
                Message::Text(txt) => {
                    if txt.contains("Path:turn.end") {
                        break;
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
        Ok::<(), AppError>(())
    })
    .await;

    let _ = ws_stream.close(None).await;

    match collect_res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(e),
        Err(_) => {
            return Err(AppError::Tts(
                "Edge Nöral TTS ses akışı zaman aşımına uğradı".into(),
            ))
        }
    }

    if audio_buf.is_empty() {
        return Err(AppError::Tts(
            "Edge Nöral TTS boş ses verisi döndürdü".into(),
        ));
    }
    Ok(audio_buf)
}

#[async_trait]
impl TtsProvider for EdgeNeuralTtsProvider {
    fn id(&self) -> &'static str {
        "edge"
    }

    async fn status(&self, settings: &AppSettings) -> TtsProviderStatus {
        let voice = resolve_edge_voice(&settings.edge_voice);
        let deps = check_edge_dependency_items(&self.base_dir).await;
        let ready = deps.iter().all(|d| d.installed);
        TtsProviderStatus {
            provider_id: "edge".to_string(),
            available: ready,
            voice_name: voice.display_name.to_string(),
            details: deps
                .first()
                .map(|d| d.details.clone())
                .unwrap_or_else(|| "Edge Nöral ses akışı (Emel & Ahmet)".to_string()),
            setup_hint_tr: if ready {
                "İnternet kesildiğinde otomatik çevrimdışı sese geçebilir ve bölümleri önbelleğe alabilirsiniz.".to_string()
            } else {
                "Play tuşuna basınca açılan uyarıdan Tek Tuşla edge-tts kurun veya çevrimdışı Piper/Tolga sesine geçin.".to_string()
            },
            setup_hint_en:
                "Supports chapter pre-download for offline listening and automatic local fallback."
                    .to_string(),
        }
    }

    async fn synthesize(&self, req: &TtsRequest) -> Result<(Vec<u8>, String, String), AppError> {
        let voice = resolve_edge_voice(&req.settings.edge_voice);
        match synthesize_edge_ws(&req.text, voice, req.rate).await {
            Ok(audio) => Ok((audio, voice.display_name.to_string(), req.text.clone())),
            Err(first_err) => {
                sync_server_clock_skew().await;
                if let Ok(audio) = synthesize_edge_ws(&req.text, voice, req.rate).await {
                    return Ok((audio, voice.display_name.to_string(), req.text.clone()));
                }
                if let Some(cli) = find_edge_tts_cli(&self.base_dir) {
                    if let Ok(audio) =
                        synthesize_via_edge_cli(&cli, &req.text, voice, req.rate).await
                    {
                        return Ok((audio, voice.display_name.to_string(), req.text.clone()));
                    }
                }
                Err(first_err)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sec_ms_gec_has_expected_sha256_format() {
        let gec = compute_sec_ms_gec(1_700_000_000);
        assert_eq!(gec.len(), 64);
        assert!(gec
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()));
    }

    #[test]
    fn escapes_ssml_xml_and_formats_rate() {
        assert_eq!(
            escape_ssml_text("A & B < C > \"D\" 'E'"),
            "A &amp; B &lt; C &gt; &quot;D&quot; &apos;E&apos;"
        );
        assert_eq!(format_prosody_rate(1.3), "+30%");
        assert_eq!(format_prosody_rate(0.8), "-20%");
        assert_eq!(format_prosody_rate(1.0), "+0%");
    }
}
