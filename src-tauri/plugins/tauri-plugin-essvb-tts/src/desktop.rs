use std::marker::PhantomData;

use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::{
    CopyContentUriRequest, CopyContentUriResponse, MobileTtsInfo, MobileVoiceListResponse,
    NowPlayingRequest, SpeakChunkRequest, SpeakChunkResponse,
};

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<EssvbTts<R>> {
    Ok(EssvbTts(PhantomData))
}

pub struct EssvbTts<R: Runtime>(PhantomData<fn() -> R>);

impl<R: Runtime> EssvbTts<R> {
    pub fn get_info(&self) -> crate::Result<MobileTtsInfo> {
        Ok(MobileTtsInfo {
            available: false,
            voice_name: String::new(),
            platform: std::env::consts::OS.to_string(),
        })
    }

    pub fn list_voices(&self) -> crate::Result<MobileVoiceListResponse> {
        Ok(MobileVoiceListResponse { voices: Vec::new() })
    }

    pub fn open_tts_settings(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn speak_chunk(&self, _payload: SpeakChunkRequest) -> crate::Result<SpeakChunkResponse> {
        Err(crate::Error::Message(
            "Yerel mobil TTS yalnızca Android ve iOS/iPadOS hedeflerinde kullanılır.".to_string(),
        ))
    }

    pub fn pause(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn resume(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn stop(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn update_now_playing(&self, _payload: NowPlayingRequest) -> crate::Result<()> {
        Ok(())
    }

    pub fn copy_content_uri(
        &self,
        payload: CopyContentUriRequest,
    ) -> crate::Result<CopyContentUriResponse> {
        let trimmed = payload.uri.trim().to_string();
        let file_name = std::path::Path::new(&trimmed)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("book.epub")
            .to_string();
        Ok(CopyContentUriResponse {
            path: trimmed,
            file_name,
        })
    }
}
