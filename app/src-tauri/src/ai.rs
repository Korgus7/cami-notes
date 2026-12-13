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
