//! The live video route's settings (`BUZZ_LIVE_*`). Present only when the operator turned live on.

/// Who may start a live.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Creators {
    /// The community's owner and admins (the default).
    Admins,
    /// Every member.
    Members,
}

/// The live route's settings. `None` in [`crate::config::Config`] means the routes do not exist (they answer 404).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveConfig {
    /// Who may start a live (`BUZZ_LIVE_CREATORS`: `admins` or `members`).
    pub creators: Creators,
    /// Lives running at once on this process (`BUZZ_LIVE_MAX_LIVES`).
    pub max_lives: usize,
    /// Bytes held in memory for all lives together (`BUZZ_LIVE_MAX_BYTES`).
    pub max_bytes: u64,
    /// Bytes held for one live.
    pub max_live_bytes: u64,
    /// The longest a delegation may last, in seconds (`BUZZ_LIVE_KEY_MAX_SECS`).
    pub key_max_secs: u64,
    /// The most bits a second a live may declare (`BUZZ_LIVE_MAX_BPS`).
    pub max_bps: u64,
    /// The longest a live may run, in seconds (`BUZZ_LIVE_MAX_LENGTH_SECS`).
    pub max_length_secs: u64,
}

impl Default for LiveConfig {
    fn default() -> Self {
        Self {
            creators: Creators::Admins,
            max_lives: 8,
            max_bytes: 256 * 1024 * 1024,
            max_live_bytes: 32 * 1024 * 1024,
            key_max_secs: 7_200,
            max_bps: 6_000_000,
            max_length_secs: 4 * 3_600,
        }
    }
}

/// A variable's value, trimmed, or `None` when it is unset or empty.
type Lookup<'a> = &'a dyn Fn(&str) -> Option<String>;

fn var(lookup: Lookup<'_>, name: &str) -> Option<String> {
    lookup(name)
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

fn number(lookup: Lookup<'_>, name: &str, default: u64, min: u64, max: u64) -> Result<u64, String> {
    match var(lookup, name) {
        None => Ok(default),
        Some(raw) => match raw.parse::<u64>() {
            Ok(v) if (min..=max).contains(&v) => Ok(v),
            _ => Err(format!(
                "{name} must be a whole number from {min} to {max} (got \"{raw}\")"
            )),
        },
    }
}

impl LiveConfig {
    /// Read the settings from the process environment; see [`LiveConfig::from_lookup`].
    pub fn from_env() -> Result<Option<Self>, String> {
        Self::from_lookup(&|name| std::env::var(name).ok())
    }

    /// Read the settings through `lookup`; `Ok(None)` unless `BUZZ_LIVE_ENABLED` is `true`, `1` or `yes`. A value out of
    /// range is an error naming the variable, never a silent default.
    pub fn from_lookup(lookup: Lookup<'_>) -> Result<Option<Self>, String> {
        let on = match var(lookup, "BUZZ_LIVE_ENABLED").as_deref() {
            None | Some("0" | "false" | "no") => false,
            Some("1" | "true" | "yes") => true,
            Some(other) => {
                return Err(format!(
                    "BUZZ_LIVE_ENABLED must be true or false (got \"{other}\")"
                ))
            }
        };
        if !on {
            return Ok(None);
        }
        let defaults = Self::default();
        let creators = match var(lookup, "BUZZ_LIVE_CREATORS").as_deref() {
            None | Some("admins") => Creators::Admins,
            Some("members") => Creators::Members,
            Some(other) => {
                return Err(format!(
                    "BUZZ_LIVE_CREATORS must be admins or members (got \"{other}\")"
                ))
            }
        };
        let max_lives = number(
            lookup,
            "BUZZ_LIVE_MAX_LIVES",
            defaults.max_lives as u64,
            1,
            64,
        )? as usize;
        let max_bytes = number(
            lookup,
            "BUZZ_LIVE_MAX_BYTES",
            defaults.max_bytes,
            1024 * 1024,
            8 * 1024 * 1024 * 1024,
        )?;
        Ok(Some(Self {
            creators,
            max_lives,
            max_bytes,
            max_live_bytes: defaults.max_live_bytes.min(max_bytes),
            key_max_secs: number(
                lookup,
                "BUZZ_LIVE_KEY_MAX_SECS",
                defaults.key_max_secs,
                60,
                43_200,
            )?,
            max_bps: number(
                lookup,
                "BUZZ_LIVE_MAX_BPS",
                defaults.max_bps,
                100_000,
                50_000_000,
            )?,
            max_length_secs: number(
                lookup,
                "BUZZ_LIVE_MAX_LENGTH_SECS",
                defaults.max_length_secs,
                60,
                86_400,
            )?,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(pairs: &[(&str, &str)]) -> Result<Option<LiveConfig>, String> {
        let pairs: Vec<(String, String)> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        LiveConfig::from_lookup(&|name| {
            pairs
                .iter()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.clone())
        })
    }

    #[test]
    fn live_is_off_unless_it_is_asked_for() {
        assert_eq!(read(&[]), Ok(None));
        // Other settings alone do not turn it on.
        assert_eq!(read(&[("BUZZ_LIVE_MAX_LIVES", "4")]), Ok(None));
        for off in ["false", "0", "no", "  ", ""] {
            assert_eq!(read(&[("BUZZ_LIVE_ENABLED", off)]), Ok(None), "{off:?}");
        }
        for on in ["true", "1", "yes", " true "] {
            assert_eq!(
                read(&[("BUZZ_LIVE_ENABLED", on)]),
                Ok(Some(LiveConfig::default())),
                "{on:?}"
            );
        }
    }

    #[test]
    fn a_value_that_is_not_understood_stops_the_boot_naming_the_variable() {
        for (name, value) in [
            ("BUZZ_LIVE_ENABLED", "yess"),
            ("BUZZ_LIVE_CREATORS", "nobody"),
            ("BUZZ_LIVE_MAX_LIVES", "0"),
            ("BUZZ_LIVE_MAX_LIVES", "65"),
            ("BUZZ_LIVE_MAX_LIVES", "many"),
            ("BUZZ_LIVE_MAX_BYTES", "1024"),
            ("BUZZ_LIVE_KEY_MAX_SECS", "59"),
            ("BUZZ_LIVE_KEY_MAX_SECS", "43201"),
            ("BUZZ_LIVE_MAX_BPS", "99999"),
            ("BUZZ_LIVE_MAX_LENGTH_SECS", "86401"),
        ] {
            let mut env = vec![("BUZZ_LIVE_ENABLED", "true")];
            if name != "BUZZ_LIVE_ENABLED" {
                env.push((name, value));
            } else {
                env = vec![(name, value)];
            }
            let error = read(&env).expect_err(&format!("{name}={value}"));
            assert!(error.contains(name), "{error}");
        }
    }

    #[test]
    fn the_edges_of_every_range_are_accepted() {
        let config = read(&[
            ("BUZZ_LIVE_ENABLED", "true"),
            ("BUZZ_LIVE_CREATORS", "members"),
            ("BUZZ_LIVE_MAX_LIVES", "64"),
            ("BUZZ_LIVE_KEY_MAX_SECS", "60"),
            ("BUZZ_LIVE_MAX_BPS", "50000000"),
            ("BUZZ_LIVE_MAX_LENGTH_SECS", "86400"),
        ])
        .expect("valid")
        .expect("on");
        assert_eq!(config.creators, Creators::Members);
        assert_eq!(config.max_lives, 64);
        assert_eq!(config.key_max_secs, 60);
        assert_eq!(config.max_bps, 50_000_000);
        assert_eq!(config.max_length_secs, 86_400);
    }

    #[test]
    fn one_lives_bytes_never_exceed_the_pods() {
        let config = read(&[
            ("BUZZ_LIVE_ENABLED", "true"),
            ("BUZZ_LIVE_MAX_BYTES", "2097152"),
        ])
        .expect("valid")
        .expect("on");
        assert_eq!(config.max_bytes, 2 * 1024 * 1024);
        assert_eq!(config.max_live_bytes, 2 * 1024 * 1024);
        let roomy = read(&[
            ("BUZZ_LIVE_ENABLED", "true"),
            ("BUZZ_LIVE_MAX_BYTES", "1073741824"),
        ])
        .expect("valid")
        .expect("on");
        assert_eq!(roomy.max_live_bytes, LiveConfig::default().max_live_bytes);
    }
}
