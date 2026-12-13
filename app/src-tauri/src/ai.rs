use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::AppHandle;

const SERVICE_NAME: &str = "sk.cami.notes.ai";

#[derive(Debug, Clone, Serialize)]
pub struct AiKeyStatus {
    pub gemini: bool,
    pub claude: bool,
    pub openai: bool,
    pub keystore: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCompleteRequest {
    pub provider: String,
    pub model: String,
    pub system_prompt: String,
    pub messages: Vec<AiChatMessage>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiCompleteResponse {
    pub text: String,
    pub model: String,
}

fn validate_provider(provider: &str) -> Result<&'static str, String> {
    match provider {
        "gemini" => Ok("gemini"),
        "claude" => Ok("claude"),
        "openai" => Ok("openai"),
        _ => Err(format!("Nepodporovaný AI poskytovateľ: {provider}")),
    }
}

#[cfg(target_os = "windows")]
mod keystore {
    use super::SERVICE_NAME;
    use keyring::{Entry, Error as KeyringError};
    use tauri::AppHandle;

    pub const LABEL: &str = "Windows Credential Manager";

    fn account_name(provider: &str) -> String {
        format!("api-key-{provider}")
    }

    pub fn save_key(_app: &AppHandle, provider: &str, api_key: &str) -> Result<(), String> {
        let entry = Entry::new(SERVICE_NAME, &account_name(provider))
            .map_err(|e| format!("Chyba systémového trezoru: {e}"))?;
        entry
            .set_password(api_key)
            .map_err(|e| format!("Nepodarilo sa uložiť API kľúč do Windows Credential Manager: {e}"))
    }

    pub fn read_key(_app: &AppHandle, provider: &str) -> Result<Option<String>, String> {
        let entry = Entry::new(SERVICE_NAME, &account_name(provider))
            .map_err(|e| format!("Chyba systémového trezoru: {e}"))?;
        match entry.get_password() {
            Ok(secret) => {
                let trimmed = secret.trim().to_string();
                if trimmed.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(trimmed))
                }
            }
            Err(KeyringError::NoEntry) => Ok(None),
            Err(e) => Err(format!("Nepodarilo sa načítať API kľúč: {e}")),
        }
    }

    pub fn delete_key(_app: &AppHandle, provider: &str) -> Result<(), String> {
        let entry = Entry::new(SERVICE_NAME, &account_name(provider))
            .map_err(|e| format!("Chyba systémového trezoru: {e}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(e) => Err(format!("Nepodarilo sa zmazať API kľúč: {e}")),
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod keystore {
    use std::collections::HashMap;
    use std::fs;
    use std::path::PathBuf;
    use tauri::{AppHandle, Manager};

    pub const LABEL: &str = "Zabezpečené úložisko aplikácie";

    fn key_file(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Chyba priečinka aplikácie: {e}"))?;
        fs::create_dir_all(&dir).map_err(|e| format!("Chyba vytvorenia priečinka: {e}"))?;
        Ok(dir.join("ai_keys.json"))
    }

    fn load_map(app: &AppHandle) -> HashMap<String, String> {
        let Ok(path) = key_file(app) else {
            return HashMap::new();
        };
        let Ok(raw) = fs::read_to_string(path) else {
            return HashMap::new();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    fn persist_map(app: &AppHandle, map: &HashMap<String, String>) -> Result<(), String> {
        let path = key_file(app)?;
        let raw = serde_json::to_string(map).map_err(|e| e.to_string())?;
        fs::write(&path, raw).map_err(|e| format!("Chyba ukladania API kľúča: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }

    pub fn save_key(app: &AppHandle, provider: &str, api_key: &str) -> Result<(), String> {
        let mut map = load_map(app);
        map.insert(provider.to_string(), api_key.to_string());
        persist_map(app, &map)
    }

    pub fn read_key(app: &AppHandle, provider: &str) -> Result<Option<String>, String> {
        let map = load_map(app);
        Ok(map
            .get(provider)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()))
    }

    pub fn delete_key(app: &AppHandle, provider: &str) -> Result<(), String> {
        let mut map = load_map(app);
        map.remove(provider);
        persist_map(app, &map)
    }
}

fn build_key_status(app: &AppHandle) -> AiKeyStatus {
    AiKeyStatus {
        gemini: keystore::read_key(app, "gemini").ok().flatten().is_some(),
        claude: keystore::read_key(app, "claude").ok().flatten().is_some(),
        openai: keystore::read_key(app, "openai").ok().flatten().is_some(),
        keystore: keystore::LABEL.to_string(),
    }
}

#[tauri::command]
pub fn ai_get_key_status(app: AppHandle) -> AiKeyStatus {
    build_key_status(&app)
}

#[tauri::command]
pub fn ai_save_api_key(
    app: AppHandle,
    provider: String,
    api_key: String,
) -> Result<AiKeyStatus, String> {
    let p = validate_provider(&provider)?;
    let trimmed = api_key.trim();
    if trimmed.len() < 8 {
        return Err("API kľúč je príliš krátky.".to_string());
    }
    keystore::save_key(&app, p, trimmed)?;
    Ok(build_key_status(&app))
}

#[tauri::command]
pub fn ai_delete_api_key(app: AppHandle, provider: String) -> Result<AiKeyStatus, String> {
    let p = validate_provider(&provider)?;
    keystore::delete_key(&app, p)?;
    Ok(build_key_status(&app))
}

fn format_provider_error(status: u16, body: &str) -> String {
    if let Ok(val) = serde_json::from_str::<Value>(body) {
        if let Some(msg) = val
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
        {
            return match status {
                401 | 403 => format!("Neplatný alebo neoprávnený API kľúč: {msg}"),
                404 => format!("Model sa nenašiel: {msg}"),
                429 => format!("Prekročený limit požiadaviek (rate limit): {msg}"),
                _ => format!("AI chyba (HTTP {status}): {msg}"),
            };
        }
    }

    match status {
        401 | 403 => "Neplatný API kľúč (HTTP 401/403).".to_string(),
        404 => "Model alebo endpoint sa nenašiel (HTTP 404). Skontroluj názov modelu.".to_string(),
        429 => "Prekročený limit požiadaviek alebo kvóta API (HTTP 429).".to_string(),
        _ => format!("AI server vrátil chybu HTTP {status}."),
    }
}

async fn call_gemini(
    client: &reqwest::Client,
    api_key: &str,
    req: &AiCompleteRequest,
) -> Result<AiCompleteResponse, String> {
    let model = if req.model.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        req.model.trim()
    };

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    );

    let contents: Vec<Value> = req
        .messages
        .iter()
        .map(|m| {
            let role = if m.role == "assistant" { "model" } else { "user" };
            json!({
                "role": role,
                "parts": [{ "text": m.content }]
            })
        })
        .collect();

    let mut payload = json!({
        "contents": contents,
        "generationConfig": {
            "maxOutputTokens": req.max_tokens.unwrap_or(2048)
        }
    });

    if !req.system_prompt.trim().is_empty() {
        payload["systemInstruction"] = json!({
            "parts": [{ "text": req.system_prompt }]
        });
    }

    let response = client
        .post(&url)
        .header("x-goog-api-key", api_key)
        .header("content-type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Nepodarilo sa spojiť s Gemini API (si offline?): {e}"))?;

    let status = response.status().as_u16();
    let text_body = response
        .text()
        .await
        .map_err(|e| format!("Chyba pri čítaní odpovede Gemini: {e}"))?;

    if !(200..300).contains(&status) {
        return Err(format_provider_error(status, &text_body));
    }

    let parsed: Value = serde_json::from_str(&text_body)
        .map_err(|_| "Gemini vrátil neplatný JSON.".to_string())?;

    let parts = parsed
        .pointer("/candidates/0/content/parts")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Gemini nevrátil žiadnu textovú odpoveď.".to_string())?;

    let combined: String = parts
        .iter()
        .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
        .collect::<Vec<_>>()
        .join("");

    if combined.trim().is_empty() {
        return Err("Gemini vrátil prázdnu odpoveď.".to_string());
    }

    Ok(AiCompleteResponse {
        text: combined.trim().to_string(),
        model: model.to_string(),
    })
}

async fn call_claude(
    client: &reqwest::Client,
    api_key: &str,
    req: &AiCompleteRequest,
) -> Result<AiCompleteResponse, String> {
    let model = if req.model.trim().is_empty() {
        "claude-sonnet-4-20250514"
    } else {
        req.model.trim()
    };

    let messages: Vec<Value> = req
        .messages
        .iter()
        .map(|m| {
            let role = if m.role == "assistant" {
                "assistant"
            } else {
                "user"
            };
            json!({
                "role": role,
                "content": m.content
            })
        })
        .collect();

    let mut payload = json!({
        "model": model,
        "max_tokens": req.max_tokens.unwrap_or(2048),
        "messages": messages
    });

    if !req.system_prompt.trim().is_empty() {
        payload["system"] = json!(req.system_prompt);
    }

    let response = client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Nepodarilo sa spojiť s Claude API (si offline?): {e}"))?;

    let status = response.status().as_u16();
    let text_body = response
        .text()
        .await
        .map_err(|e| format!("Chyba pri čítaní odpovede Claude: {e}"))?;

    if !(200..300).contains(&status) {
        return Err(format_provider_error(status, &text_body));
    }

    let parsed: Value = serde_json::from_str(&text_body)
        .map_err(|_| "Claude vrátil neplatný JSON.".to_string())?;

    let blocks = parsed
        .get("content")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Claude nevrátil žiadnu odpoveď.".to_string())?;

    let combined: String = blocks
        .iter()
        .filter_map(|b| {
            if b.get("type").and_then(|t| t.as_str()) == Some("text") {
                b.get("text").and_then(|t| t.as_str())
            } else {
                None
            }
        })
        .collect::<Vec<_>>()
        .join("");

    if combined.trim().is_empty() {
        return Err("Claude vrátil prázdnu odpoveď.".to_string());
    }

    Ok(AiCompleteResponse {
        text: combined.trim().to_string(),
        model: model.to_string(),
    })
}

async fn call_openai(
    client: &reqwest::Client,
    api_key: &str,
    req: &AiCompleteRequest,
) -> Result<AiCompleteResponse, String> {
    let model = if req.model.trim().is_empty() {
        "gpt-4o-mini"
    } else {
        req.model.trim()
    };

    let mut messages: Vec<Value> = Vec::with_capacity(req.messages.len() + 1);
    if !req.system_prompt.trim().is_empty() {
        messages.push(json!({
            "role": "system",
            "content": req.system_prompt
        }));
    }
    for m in &req.messages {
        let role = if m.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        messages.push(json!({
            "role": role,
            "content": m.content
        }));
    }

    let payload = json!({
        "model": model,
        "messages": messages,
        "max_tokens": req.max_tokens.unwrap_or(2048)
    });

    let response = client
        .post("https://api.openai.com/v1/chat/completions")
        .header("Authorization", format!("Bearer {api_key}"))
        .header("content-type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Nepodarilo sa spojiť s OpenAI API (si offline?): {e}"))?;

    let status = response.status().as_u16();
    let text_body = response
        .text()
        .await
        .map_err(|e| format!("Chyba pri čítaní odpovede OpenAI: {e}"))?;

    if !(200..300).contains(&status) {
        return Err(format_provider_error(status, &text_body));
    }

    let parsed: Value = serde_json::from_str(&text_body)
        .map_err(|_| "OpenAI vrátil neplatný JSON.".to_string())?;

    let content = parsed
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "OpenAI nevrátil žiadnu textovú odpoveď.".to_string())?;

    if content.trim().is_empty() {
        return Err("OpenAI vrátil prázdnu odpoveď.".to_string());
    }

    Ok(AiCompleteResponse {
        text: content.trim().to_string(),
        model: model.to_string(),
    })
}

#[tauri::command]
pub async fn ai_complete(
    app: AppHandle,
    request: AiCompleteRequest,
) -> Result<AiCompleteResponse, String> {
    let provider = validate_provider(&request.provider)?;
    if request.messages.is_empty() {
        return Err("Prázdna AI požiadavka.".to_string());
    }

    let api_key = keystore::read_key(&app, provider)?
        .ok_or_else(|| "Pre vybraného AI poskytovateľa nie je uložený API kľúč.".to_string())?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("Chyba HTTP klienta: {e}"))?;

    match provider {
        "gemini" => call_gemini(&client, &api_key, &request).await,
        "claude" => call_claude(&client, &api_key, &request).await,
        "openai" => call_openai(&client, &api_key, &request).await,
        _ => unreachable!(),
    }
}

// ============================================================
// ElevenLabs TTS (reuses the same OS secure keystore)
// ============================================================

const ELEVENLABS_KEY_ID: &str = "elevenlabs";

#[derive(Debug, Clone, Serialize)]
pub struct ElevenLabsKeyStatus {
    pub configured: bool,
    pub keystore: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevenLabsVoice {
    pub voice_id: String,
    pub name: String,
    pub category: String,
    pub accent: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevenLabsTtsRequest {
    pub text: String,
    pub voice_id: String,
    pub model_id: String,
    pub speed: Option<f32>,
}

fn build_elevenlabs_status(app: &AppHandle) -> ElevenLabsKeyStatus {
    ElevenLabsKeyStatus {
        configured: keystore::read_key(app, ELEVENLABS_KEY_ID)
            .ok()
            .flatten()
            .is_some(),
        keystore: keystore::LABEL.to_string(),
    }
}

fn format_elevenlabs_error(status: u16, body: &str) -> String {
    if let Ok(val) = serde_json::from_str::<Value>(body) {
        if let Some(msg) = val
            .pointer("/detail/message")
            .and_then(|m| m.as_str())
            .or_else(|| val.get("detail").and_then(|m| m.as_str()))
        {
            return match status {
                401 | 403 => format!("Neplatný ElevenLabs API kľúč: {msg}"),
                429 => format!("ElevenLabs limit / kvóta vyčerpaná: {msg}"),
                _ => format!("ElevenLabs chyba (HTTP {status}): {msg}"),
            };
        }
    }
    match status {
        401 | 403 => "Neplatný ElevenLabs API kľúč (HTTP 401/403).".to_string(),
        429 => "ElevenLabs limit alebo mesačná kvóta bola vyčerpaná (HTTP 429).".to_string(),
        _ => format!("ElevenLabs server vrátil chybu HTTP {status}."),
    }
}

#[tauri::command]
pub fn elevenlabs_get_key_status(app: AppHandle) -> ElevenLabsKeyStatus {
    build_elevenlabs_status(&app)
}

#[tauri::command]
pub fn elevenlabs_save_api_key(
    app: AppHandle,
    api_key: String,
) -> Result<ElevenLabsKeyStatus, String> {
    let trimmed = api_key.trim();
    if trimmed.len() < 10 {
        return Err("ElevenLabs API kľúč je príliš krátky.".to_string());
    }
    keystore::save_key(&app, ELEVENLABS_KEY_ID, trimmed)?;
    Ok(build_elevenlabs_status(&app))
}

#[tauri::command]
pub fn elevenlabs_delete_api_key(app: AppHandle) -> Result<ElevenLabsKeyStatus, String> {
    keystore::delete_key(&app, ELEVENLABS_KEY_ID)?;
    Ok(build_elevenlabs_status(&app))
}

#[tauri::command]
pub async fn elevenlabs_list_voices(app: AppHandle) -> Result<Vec<ElevenLabsVoice>, String> {
    let api_key = keystore::read_key(&app, ELEVENLABS_KEY_ID)?
        .ok_or_else(|| "Najprv ulož svoj ElevenLabs API kľúč.".to_string())?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Chyba HTTP klienta: {e}"))?;

    let response = client
        .get("https://api.elevenlabs.io/v1/voices")
        .header("xi-api-key", &api_key)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Nepodarilo sa spojiť s ElevenLabs (si offline?): {e}"))?;

    let status = response.status().as_u16();
    let body = response
        .text()
        .await
        .map_err(|e| format!("Chyba pri čítaní zoznamu hlasov: {e}"))?;

    if !(200..300).contains(&status) {
        return Err(format_elevenlabs_error(status, &body));
    }

    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| "ElevenLabs vrátil neplatný JSON zoznam hlasov.".to_string())?;

    let voices = parsed
        .get("voices")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    let voice_id = v.get("voice_id")?.as_str()?.trim().to_string();
                    let name = v.get("name")?.as_str()?.trim().to_string();
                    if voice_id.is_empty() || name.is_empty() {
                        return None;
                    }
                    let category = v
                        .get("category")
                        .and_then(|c| c.as_str())
                        .unwrap_or("")
                        .to_string();
                    let accent = v
                        .pointer("/labels/accent")
                        .and_then(|a| a.as_str())
                        .or_else(|| v.pointer("/labels/language").and_then(|a| a.as_str()))
                        .unwrap_or("")
                        .to_string();
                    Some(ElevenLabsVoice {
                        voice_id,
                        name,
                        category,
                        accent,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    Ok(voices)
}

#[tauri::command]
pub async fn elevenlabs_synthesize(
    app: AppHandle,
    request: ElevenLabsTtsRequest,
) -> Result<tauri::ipc::Response, String> {
    let text = request.text.trim();
    if text.is_empty() {
        return Err("Text na prečítanie je prázdny.".to_string());
    }

    let voice_id = request.voice_id.trim();
    if voice_id.is_empty()
        || !voice_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("Neplatné ID hlasu ElevenLabs.".to_string());
    }

    let model_id = if request.model_id.trim().is_empty() {
        "eleven_multilingual_v2"
    } else {
        request.model_id.trim()
    };

    let speed = request.speed.unwrap_or(1.0).clamp(0.7, 1.2);

    let api_key = keystore::read_key(&app, ELEVENLABS_KEY_ID)?
        .ok_or_else(|| "Najprv ulož svoj ElevenLabs API kľúč v Nastaveniach → Hlas.".to_string())?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| format!("Chyba HTTP klienta: {e}"))?;

    let url = format!(
        "https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128"
    );

    let payload = json!({
        "text": text,
        "model_id": model_id,
        "voice_settings": {
            "stability": 0.5,
            "similarity_boost": 0.75,
            "style": 0.0,
            "use_speaker_boost": true,
            "speed": speed
        }
    });

    let response = client
        .post(&url)
        .header("xi-api-key", &api_key)
        .header("accept", "audio/mpeg")
        .header("content-type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Nepodarilo sa spojiť s ElevenLabs (si offline?): {e}"))?;

    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        let body = response.text().await.unwrap_or_default();
        return Err(format_elevenlabs_error(status, &body));
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Chyba pri sťahovaní zvuku z ElevenLabs: {e}"))?;

    if bytes.is_empty() {
        return Err("ElevenLabs vrátil prázdny zvuk.".to_string());
    }

    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}
