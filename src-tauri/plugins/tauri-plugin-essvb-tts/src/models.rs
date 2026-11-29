use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileTtsInfo {
    pub available: bool,
    pub voice_name: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileVoiceDto {
    pub id: String,
    pub name: String,
    pub lang: String,
    pub offline: bool,
    pub quality: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileVoiceListResponse {
    pub voices: Vec<MobileVoiceDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakChunkRequest {
    pub text: String,
    pub rate: f32,
    pub lang: String,
    #[serde(default)]
    pub voice_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakChunkResponse {
    pub status: String,
    pub voice_name: String,
    #[serde(default)]
    pub char_offset: usize,
    #[serde(default)]
    pub utterance_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingRequest {
    pub title: String,
    pub author: String,
    pub chapter: String,
    pub playing: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyContentUriRequest {
    pub uri: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyContentUriResponse {
    pub path: String,
    pub file_name: String,
}
