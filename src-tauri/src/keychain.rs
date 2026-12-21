//! Where the Anthropic API key lives: the macOS Keychain, as a generic
//! password. It is never written to a file, logged or sent to the frontend,
//! and error messages never contain it.
use std::sync::Mutex;

pub const SERVICE: &str = "Hobby Hub";
/// Every Anthropic API key starts with this.
pub const KEY_PREFIX: &str = "sk-ant-";
pub const ACCOUNT: &str = "anthropic-api-key";

/// A place to keep one secret.
pub trait SecretStore: Send + Sync {
    /// `None` when nothing is stored.
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, secret: &str) -> Result<(), String>;
    /// Removing a secret that is not there is fine.
    fn delete(&self) -> Result<(), String>;
}

/// The login keychain, through the Security framework (no `security`
/// command, which would put the key on argv).
pub struct KeychainStore {
    pub service: String,
    pub account: String,
}

impl Default for KeychainStore {
    fn default() -> Self {
        KeychainStore {
            service: SERVICE.into(),
            account: ACCOUNT.into(),
        }
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    /// errSecItemNotFound
    const NOT_FOUND: i32 = -25300;

    fn message(e: &security_framework::base::Error) -> String {
        format!("Keychain error {}", e.code())
    }

    pub fn get(service: &str, account: &str) -> Result<Option<String>, String> {
        match get_generic_password(service, account) {
            Ok(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "The stored API key is not text".to_string()),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(message(&e)),
        }
    }

    pub fn set(service: &str, account: &str, secret: &str) -> Result<(), String> {
        set_generic_password(service, account, secret.as_bytes()).map_err(|e| message(&e))
    }

    pub fn delete(service: &str, account: &str) -> Result<(), String> {
        match delete_generic_password(service, account) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(e) => Err(message(&e)),
        }
    }
}

#[cfg(target_os = "macos")]
impl SecretStore for KeychainStore {
    fn get(&self) -> Result<Option<String>, String> {
        mac::get(&self.service, &self.account)
    }
    fn set(&self, secret: &str) -> Result<(), String> {
        mac::set(&self.service, &self.account, secret)
    }
    fn delete(&self) -> Result<(), String> {
        mac::delete(&self.service, &self.account)
    }
}

#[cfg(not(target_os = "macos"))]
impl SecretStore for KeychainStore {
    fn get(&self) -> Result<Option<String>, String> {
        Ok(None)
    }
    fn set(&self, _secret: &str) -> Result<(), String> {
        Err("Storing an API key needs the macOS Keychain".into())
    }
    fn delete(&self) -> Result<(), String> {
        Ok(())
    }
}

/// For tests: keeps the secret in memory.
#[derive(Default)]
pub struct MemoryStore(Mutex<Option<String>>);

impl SecretStore for MemoryStore {
    fn get(&self) -> Result<Option<String>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.clone())
    }
    fn set(&self, secret: &str) -> Result<(), String> {
        *self.0.lock().map_err(|e| e.to_string())? = Some(secret.to_string());
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        *self.0.lock().map_err(|e| e.to_string())? = None;
        Ok(())
    }
}

/// Why `key` is not an Anthropic API key, or None when it looks like one.
/// The message never repeats the key.
pub fn api_key_problem(key: &str) -> Option<&'static str> {
    if !key.starts_with(KEY_PREFIX) {
        return Some("An Anthropic API key starts with sk-ant-.");
    }
    if !(20..=300).contains(&key.len()) {
        return Some("That API key has the wrong length.");
    }
    if !key.chars().all(|c| c.is_ascii_graphic()) {
        return Some("An API key has no spaces or special characters.");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_keeps_one_secret() {
        let s = MemoryStore::default();
        assert_eq!(s.get().unwrap(), None);
        s.set("first").unwrap();
        s.set("second").unwrap();
        assert_eq!(s.get().unwrap().as_deref(), Some("second"));
        s.delete().unwrap();
        s.delete().unwrap();
        assert_eq!(s.get().unwrap(), None);
    }

    #[test]
    fn api_keys_are_checked_without_echoing_them() {
        let good = format!("{KEY_PREFIX}{}", "a".repeat(40));
        assert_eq!(api_key_problem(&good), None);
        for bad in [
            "sk-live-12345678901234567890".to_string(),
            format!("{KEY_PREFIX}short"),
            format!("{KEY_PREFIX}{}", "a".repeat(300)),
            format!("{KEY_PREFIX}{} x", "a".repeat(20)),
            format!("{KEY_PREFIX}{}\n", "a".repeat(20)),
        ] {
            let why = api_key_problem(&bad).unwrap();
            assert!(!why.contains(&bad), "{why}");
        }
    }

    /// Writes, reads and deletes a real Keychain item under a unique test
    /// service. Run by hand: it touches the login keychain.
    #[test]
    #[ignore = "writes to the login keychain"]
    fn keychain_round_trip() {
        let store = KeychainStore {
            service: format!("Hobby Hub test {}", uuid::Uuid::new_v4()),
            account: ACCOUNT.into(),
        };
        let secret = format!("{KEY_PREFIX}{}", uuid::Uuid::new_v4());
        assert_eq!(store.get().unwrap(), None);
        store.set(&secret).unwrap();
        let read = store.get();
        let deleted = store.delete();
        assert_eq!(read.unwrap().as_deref(), Some(secret.as_str()));
        deleted.unwrap();
        assert_eq!(store.get().unwrap(), None);
    }
}
