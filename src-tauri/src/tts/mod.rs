pub mod cache;
pub mod chunker;
pub mod edge_neural;
pub mod gemini;
#[cfg(target_os = "linux")]
pub mod local_linux;
#[cfg(windows)]
pub mod local_windows;
pub mod ollama;
pub mod piper_offline;
pub mod provider;

use std::path::PathBuf;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;

use crate::error::AppError;
use crate::settings::AppSettings;
use crate::tts::cache::{detect_audio_mime, TtsCacheStats, TtsDiskCache};
use crate::tts::edge_neural::{
    check_edge_dependency_items, install_edge_tts_cli, list_edge_voices, EdgeNeuralTtsProvider,
};
use crate::tts::gemini::GeminiTtsProvider;
use crate::tts::ollama::{list_ollama_models, OllamaTtsProvider};
use crate::tts::piper_offline::{
    download_offline_voice_pack, list_offline_voice_packs, piper_dependency_items,
    PiperOfflineTtsProvider,
};
use crate::tts::provider::{
    TtsDependencyItem, TtsDependencyReport, TtsProvider, TtsProviderStatus, TtsRequest,
    TtsSynthesisResponse, TtsVoiceInfo,
};

#[cfg(target_os = "linux")]
use crate::tts::local_linux::{synthesize_linux_offline, LocalLinuxTtsProvider};
#[cfg(windows)]
use crate::tts::local_windows::{synthesize_windows_offline, LocalWindowsTtsProvider};

#[cfg(any(target_os = "android", target_os = "ios"))]
pub struct LocalMobileTtsProvider;

#[cfg(any(target_os = "android", target_os = "ios"))]
#[async_trait::async_trait]
impl TtsProvider for LocalMobileTtsProvider {
    fn id(&self) -> &'static str {
        "local"
    }

    async fn status(&self, _settings: &AppSettings) -> TtsProviderStatus {
        let voice_name = if cfg!(target_os = "android") {
            "Android TTS (Türkçe)"
        } else {
            "iOS AVSpeechSynthesizer (Türkçe)"
        };
        TtsProviderStatus {
            provider_id: "local".to_string(),
            available: true,
            voice_name: voice_name.to_string(),
            details: "Cihaz içi yerleşik çevrimdışı konuşma motoru hazır".to_string(),
            setup_hint_tr: "Cihaz ayarlarından çevrimdışı Türkçe ses paketini yönetebilirsiniz."
                .to_string(),
            setup_hint_en: "Manage offline Turkish voices in device accessibility/speech settings."
                .to_string(),
        }
    }

    async fn synthesize(&self, _req: &TtsRequest) -> Result<(Vec<u8>, String, String), AppError> {
        Err(AppError::Tts(
            "Mobil platformlarda sesli okuma doğrudan yerel sistem eklentisi üzerinden yürütülür."
                .into(),
        ))
    }
}

pub async fn synthesize_local_offline(
    text: &str,
    rate: f32,
    settings: &AppSettings,
) -> Result<(Vec<u8>, String), AppError> {
    #[cfg(windows)]
    {
        let pref =
            (!settings.local_voice_id.is_empty()).then_some(settings.local_voice_id.as_str());
        return synthesize_windows_offline(text, rate, pref).await;
    }
    #[cfg(target_os = "linux")]
    {
        return synthesize_linux_offline(text, rate, settings).await;
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (text, rate, settings);
        Err(AppError::Tts(
            "Bu platform için yerleşik çevrimdışı TTS sağlayıcısı uygulanmadı".into(),
        ))
    }
}

pub struct TtsManager {
    cache: TtsDiskCache,
    base_dir: PathBuf,
}

impl TtsManager {
    pub fn new(cache_dir: PathBuf) -> Result<Self, AppError> {
        let base_dir = cache_dir
            .parent()
            .map(PathBuf::from)
            .unwrap_or_else(|| cache_dir.clone());
        Ok(Self {
            cache: TtsDiskCache::new(cache_dir)?,
            base_dir,
        })
    }

    pub fn base_dir(&self) -> &std::path::Path {
        &self.base_dir
    }

    fn select_provider(&self, provider_id: &str) -> Result<Box<dyn TtsProvider>, AppError> {
        match provider_id {
            "local" => {
                #[cfg(windows)]
                {
                    Ok(Box::new(LocalWindowsTtsProvider))
                }
                #[cfg(target_os = "linux")]
                {
                    Ok(Box::new(LocalLinuxTtsProvider))
                }
                #[cfg(any(target_os = "android", target_os = "ios"))]
                {
                    Ok(Box::new(LocalMobileTtsProvider))
                }
                #[cfg(not(any(
                    windows,
                    target_os = "linux",
                    target_os = "android",
                    target_os = "ios"
                )))]
                {
                    Err(AppError::Tts(
                        "Yerel TTS bu platformda desteklenmiyor".into(),
                    ))
                }
            }
            "edge" => Ok(Box::new(EdgeNeuralTtsProvider {
                base_dir: self.base_dir.clone(),
            })),
            "piper" => Ok(Box::new(PiperOfflineTtsProvider {
                base_dir: self.base_dir.clone(),
            })),
            "ollama" => Ok(Box::new(OllamaTtsProvider)),
            "gemini" => Ok(Box::new(GeminiTtsProvider)),
            other => Err(AppError::Validation(format!(
                "Bilinmeyen TTS sağlayıcısı: {other}"
            ))),
        }
    }

    pub async fn all_statuses(&self, settings: &AppSettings) -> Vec<TtsProviderStatus> {
        let mut out = Vec::new();
        for id in ["local", "edge", "piper", "ollama", "gemini"] {
            if let Ok(p) = self.select_provider(id) {
                out.push(p.status(settings).await);
            }
        }
        out
    }

    pub async fn list_all_voices(&self) -> Vec<TtsVoiceInfo> {
        let mut voices = list_edge_voices();
        for pack in list_offline_voice_packs(&self.base_dir) {
            voices.push(TtsVoiceInfo {
                id: pack.id,
                name: pack.name,
                lang: pack.lang,
                provider: "piper".to_string(),
                offline: true,
                quality: "Piper ONNX".to_string(),
                downloaded: Some(pack.installed),
            });
        }
        #[cfg(windows)]
        {
            if let Ok(win_voices) =
                tokio::task::spawn_blocking(local_windows::list_windows_voices).await
            {
                voices.extend(win_voices);
            }
        }
        voices
    }

    pub async fn synthesize_with_provider(
        &self,
        provider_id: &str,
        text: &str,
        settings: &AppSettings,
        rate_override: Option<f32>,
    ) -> Result<TtsSynthesisResponse, AppError> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Seslendirilecek metin boş".into()));
        }
        if trimmed.chars().count() > 2_000 {
            return Err(AppError::Validation(
                "Tek TTS parçasında maksimum 2000 karakter işlenebilir".into(),
            ));
        }

        let provider = self.select_provider(provider_id)?;
        let rate = rate_override.unwrap_or(settings.tts_rate).clamp(0.5, 2.5);
        let voice_discriminator = match provider.id() {
            "edge" => format!("edge:{}", settings.edge_voice),
            "piper" => format!("piper:{}", settings.piper_voice_id),
            "ollama" => format!("ollama:{}", settings.ollama_model),
            "gemini" => format!("gemini:{}:{}", settings.gemini_model, settings.gemini_voice),
            _ => format!("local:{}", settings.local_voice_id),
        };

        let cache_key = TtsDiskCache::cache_key(provider.id(), &voice_discriminator, rate, trimmed);
        let max_bytes = u64::from(settings.tts_cache_max_mb) * 1024 * 1024;

        // Only serve from cache when Gemini gate is still satisfied if Gemini is active
        if provider.id() == "gemini" && !settings.gemini_tts_enabled {
            return Err(AppError::NetworkDisabled(
                "Gemini TTS kapalı. Ayarlardan açıkça etkinleştirin.".into(),
            ));
        }

        if let Some(cached_audio) = self.cache.get(&cache_key)? {
            let mime = detect_audio_mime(&cached_audio).to_string();
            return Ok(TtsSynthesisResponse {
                audio_base64: BASE64_STANDARD.encode(cached_audio),
                mime_type: mime,
                provider_id: provider.id().to_string(),
                voice_name: format!("{} (Önbellek)", voice_discriminator),
                from_cache: true,
                prepared_text: trimmed.to_string(),
            });
        }

        let req = TtsRequest {
            text: trimmed.to_string(),
            rate,
            settings: settings.clone(),
        };

        // Strict dispatch: on failure, propagate error immediately with ZERO automatic fallback.
        let (audio_bytes, voice_name, prepared_text) = provider.synthesize(&req).await?;
        let mime = detect_audio_mime(&audio_bytes).to_string();
        self.cache.put(&cache_key, &audio_bytes, max_bytes)?;

        Ok(TtsSynthesisResponse {
            audio_base64: BASE64_STANDARD.encode(audio_bytes),
            mime_type: mime,
            provider_id: provider.id().to_string(),
            voice_name,
            from_cache: false,
            prepared_text,
        })
    }

    /// Synthesizes text strictly via the selected provider. NEVER silently falls back
    /// to another provider (especially cloud providers) if the selected provider fails.
    pub async fn synthesize(
        &self,
        text: &str,
        settings: &AppSettings,
        rate_override: Option<f32>,
    ) -> Result<TtsSynthesisResponse, AppError> {
        self.synthesize_with_provider(&settings.tts_provider, text, settings, rate_override)
            .await
    }

    pub fn cache_stats(&self, settings: &AppSettings) -> Result<TtsCacheStats, AppError> {
        let max_bytes = u64::from(settings.tts_cache_max_mb) * 1024 * 1024;
        self.cache.stats(max_bytes)
    }

    pub fn clear_cache(&self) -> Result<usize, AppError> {
        self.cache.clear()
    }

    pub async fn check_dependencies(
        &self,
        provider_override: Option<&str>,
        settings: &AppSettings,
    ) -> TtsDependencyReport {
        let provider_id = provider_override
            .unwrap_or(settings.tts_provider.as_str())
            .trim()
            .to_string();

        match provider_id.as_str() {
            "piper" => {
                let items = piper_dependency_items(&self.base_dir, &settings.piper_voice_id);
                let missing: Vec<TtsDependencyItem> =
                    items.into_iter().filter(|i| !i.installed).collect();
                let ready = missing.is_empty();
                let can_install = !ready
                    && missing.iter().all(|m| m.auto_installable)
                    && !cfg!(any(target_os = "android", target_os = "ios"));
                TtsDependencyReport {
                    provider_id,
                    ready,
                    summary: if ready {
                        "Piper çevrimdışı nöral ses motoru ve Türkçe ses modeli hazır.".to_string()
                    } else {
                        "Piper çevrimdışı seslendirme için aşağıdaki bağımlı bileşenler eksik:"
                            .to_string()
                    },
                    missing_items: missing,
                    can_one_click_install: can_install,
                    install_action_label: "Tek Tuşla Kur (Piper + Türkçe Ses)".to_string(),
                }
            }
            "edge" => {
                let items = check_edge_dependency_items(&self.base_dir).await;
                let missing: Vec<TtsDependencyItem> =
                    items.into_iter().filter(|i| !i.installed).collect();
                let ready = missing.is_empty();
                let can_install = !ready && missing.iter().all(|m| m.auto_installable);
                TtsDependencyReport {
                    provider_id,
                    ready,
                    summary: if ready {
                        "Edge Nöral ses akışı (Emel & Ahmet) hazır.".to_string()
                    } else {
                        "Edge Nöral seslendirme (Emel/Ahmet) için bağlantı veya yardımcı araç eksik:"
                            .to_string()
                    },
                    missing_items: missing,
                    can_one_click_install: can_install,
                    install_action_label: "Tek Tuşla edge-tts Aracını Kur".to_string(),
                }
            }
            "ollama" => {
                let mut missing = Vec::new();
                match list_ollama_models(&settings.ollama_url).await {
                    Ok(models) => {
                        if settings.ollama_model.trim().is_empty() {
                            missing.push(TtsDependencyItem {
                                id: "ollama-model".to_string(),
                                name: "Ollama Model Seçimi".to_string(),
                                installed: false,
                                required: true,
                                details: "Ayarlarda bir Ollama modeli seçilmemiş.".to_string(),
                                auto_installable: false,
                            });
                        } else if !models.is_empty()
                            && !models
                                .iter()
                                .any(|m| m.eq_ignore_ascii_case(settings.ollama_model.trim()))
                        {
                            missing.push(TtsDependencyItem {
                                id: "ollama-model-missing".to_string(),
                                name: format!("Ollama Modeli ({})", settings.ollama_model),
                                installed: false,
                                required: true,
                                details: "Seçili model yerel Ollama sunucusunda yüklü değil (`ollama pull ...`).".to_string(),
                                auto_installable: false,
                            });
                        }
                    }
                    Err(err) => {
                        missing.push(TtsDependencyItem {
                            id: "ollama-server".to_string(),
                            name: format!("Ollama Yerel Sunucusu ({})", settings.ollama_url),
                            installed: false,
                            required: true,
                            details: err.to_string(),
                            auto_installable: false,
                        });
                    }
                }
                let ready = missing.is_empty();
                TtsDependencyReport {
                    provider_id,
                    ready,
                    summary: if ready {
                        "Yerel Ollama AI ses hazırlama servisi hazır.".to_string()
                    } else {
                        "Ollama seslendirme için gerekli yerel servis veya model bulunamadı:"
                            .to_string()
                    },
                    missing_items: missing,
                    can_one_click_install: false,
                    install_action_label: String::new(),
                }
            }
            "gemini" => {
                let mut missing = Vec::new();
                if !settings.gemini_tts_enabled {
                    missing.push(TtsDependencyItem {
                        id: "gemini-optin".to_string(),
                        name: "Gemini Bulut Seslendirme İzni".to_string(),
                        installed: false,
                        required: true,
                        details: "Ayarlar > Sesli Okuma sekmesinden Gemini AI seslendirmeyi etkinleştirin.".to_string(),
                        auto_installable: false,
                    });
                }
                if !crate::settings::secrets::has_gemini_api_key().unwrap_or(false) {
                    missing.push(TtsDependencyItem {
                        id: "gemini-key".to_string(),
                        name: "Gemini API Anahtarı".to_string(),
                        installed: false,
                        required: true,
                        details:
                            "Güvenli anahtar deposunda kayıtlı Gemini API anahtarı bulunamadı."
                                .to_string(),
                        auto_installable: false,
                    });
                }
                let ready = missing.is_empty();
                TtsDependencyReport {
                    provider_id,
                    ready,
                    summary: if ready {
                        "Gemini AI Nöral ses servisi hazır.".to_string()
                    } else {
                        "Gemini AI seslendirme için API anahtarı veya onay ayarı eksik:".to_string()
                    },
                    missing_items: missing,
                    can_one_click_install: false,
                    install_action_label: String::new(),
                }
            }
            _ => TtsDependencyReport {
                provider_id: "local".to_string(),
                ready: true,
                summary: "Varsayılan sistem sesi hazır.".to_string(),
                missing_items: Vec::new(),
                can_one_click_install: false,
                install_action_label: String::new(),
            },
        }
    }

    pub async fn install_dependencies(
        &self,
        app: &tauri::AppHandle,
        provider_id: &str,
        voice_id: Option<&str>,
        user_confirmed: bool,
        settings: &AppSettings,
    ) -> Result<TtsDependencyReport, AppError> {
        if !user_confirmed {
            return Err(AppError::NetworkDisabled(
                "Bağımlılık kurulumu için kullanıcı onayı gereklidir.".into(),
            ));
        }
        match provider_id.trim() {
            "piper" => {
                let target_voice = voice_id
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&settings.piper_voice_id);
                download_offline_voice_pack(&self.base_dir, target_voice, true, Some(app)).await?;
            }
            "edge" => {
                install_edge_tts_cli(&self.base_dir, Some(app)).await?;
            }
            other => {
                return Err(AppError::Validation(format!(
                    "{other} sağlayıcısı için tek tuşla kurulum desteklenmiyor."
                )));
            }
        }
        Ok(self.check_dependencies(Some(provider_id), settings).await)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn does_not_fallback_when_selected_provider_fails() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let dir = TempDir::new().unwrap();
            let mgr = TtsManager::new(dir.path().to_path_buf()).unwrap();
            // Force Ollama on unreachable port with no model -> must return error, NOT fallback to local/gemini
            let settings = AppSettings {
                tts_provider: "ollama".to_string(),
                ollama_url: "http://127.0.0.1:59999".to_string(),
                ollama_model: String::new(),
                ..AppSettings::default()
            };

            let err = mgr
                .synthesize("Test cümlesi.", &settings, None)
                .await
                .unwrap_err();
            assert_eq!(err.code(), "TTS_ERROR");
        });
    }
}
