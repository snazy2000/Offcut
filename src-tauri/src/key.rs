//! The vault's key: made once, locked to your Windows sign-in, and written down as a recovery key.

use std::ptr;

use windows::{
    core::{Result, PCWSTR},
    Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    },
};

pub type Key = [u8; 32];

pub fn generate() -> Key {
    let mut key = [0; 32];
    getrandom::fill(&mut key).expect("Windows could not provide random numbers");
    key
}

/// Encrypts the key so that only this Windows account on this PC can read it back.
pub fn protect(key: &Key) -> Result<Vec<u8>> {
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &blob(key),
            PCWSTR::null(),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )?;
        Ok(take(output))
    }
}

/// `None` if it was protected by another account or PC, or is damaged.
pub fn unprotect(protected: &[u8]) -> Option<Key> {
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &blob(protected),
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .ok()?;
        take(output).try_into().ok()
    }
}

fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr().cast_mut(),
    }
}

unsafe fn take(blob: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    let bytes = std::slice::from_raw_parts(blob.pbData, blob.cbData as usize).to_vec();
    ptr::write_bytes(blob.pbData, 0, blob.cbData as usize);
    LocalFree(Some(HLOCAL(blob.pbData.cast())));
    bytes
}

/// No I, L, O or U, so a handwritten key is hard to misread.
const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// The key plus a checksum, as 14 groups of 4 characters.
pub fn to_recovery(key: &Key) -> String {
    let mut bytes = key.to_vec();
    bytes.extend(checksum(key));
    let mut text = String::new();
    for (index, bits) in bytes.chunks(5).enumerate() {
        if index > 0 {
            text.push('-');
        }
        let value = bits.iter().fold(0u64, |all, byte| all << 8 | *byte as u64);
        for letter in (0..8).rev() {
            text.push(LETTERS[(value >> (letter * 5) & 31) as usize] as char);
            if letter == 4 {
                text.push('-');
            }
        }
    }
    text
}

/// `None` if there is a typo. Case, spaces and dashes don't matter.
pub fn from_recovery(text: &str) -> Option<Key> {
    let digits = text
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        })
        .map(|c| LETTERS.iter().position(|l| *l as char == c))
        .collect::<Option<Vec<_>>>()?;
    if digits.len() != 56 {
        return None;
    }
    let bytes: Vec<u8> = digits
        .chunks(8)
        .flat_map(|group| {
            let value = group.iter().fold(0u64, |all, d| all << 5 | *d as u64);
            value.to_be_bytes()[3..].to_vec()
        })
        .collect();
    let key: Key = bytes[..32].try_into().ok()?;
    (bytes[32..] == checksum(&key)).then_some(key)
}

/// Only catches typos (FNV-1a); it plays no part in security.
fn checksum(key: &Key) -> [u8; 3] {
    let hash = key.iter().fold(0x811c_9dc5u32, |hash, byte| {
        (hash ^ *byte as u32).wrapping_mul(0x0100_0193)
    });
    let [_, a, b, c] = hash.to_be_bytes();
    [a, b, c]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_protection_round_trips_and_rejects_damage() {
        let key = generate();
        let mut protected = protect(&key).unwrap();
        assert!(!protected.windows(32).any(|w| w == key));
        assert_eq!(unprotect(&protected), Some(key));
        *protected.last_mut().unwrap() ^= 1;
        assert_eq!(unprotect(&protected), None);
    }

    #[test]
    fn recovery_key_round_trips_and_catches_typos() {
        for key in [generate(), [0; 32], [255; 32]] {
            let text = to_recovery(&key);
            assert_eq!(text.len(), 56 + 13);
            assert_eq!(from_recovery(&text), Some(key));
            let sloppy = text.to_lowercase().replace('-', " ").replace('0', "o");
            assert_eq!(from_recovery(&sloppy), Some(key));

            let wrong = if text.starts_with('7') { "8" } else { "7" };
            assert_eq!(from_recovery(&format!("{wrong}{}", &text[1..])), None);
        }
        assert_eq!(from_recovery("too short"), None);
    }
}
