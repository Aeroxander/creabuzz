// A tiny front end to the stock `moq-auth` crate (0.22.2), the library behind `moq auth generate|sign|serve`. It exists only
// because the full `moq` CLI pulls in video and network stacks the spike does not need. It calls the same functions.
use std::path::PathBuf;

use moq_auth::serve::{Keys, Policy, Server};
use moq_auth::{Algorithm, Claims, Key, Permissions, Prefix, Prefixes};

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}
fn all(args: &[String], name: &str) -> Vec<String> {
    args.iter().enumerate().filter(|(_, a)| *a == name).filter_map(|(i, _)| args.get(i + 1).cloned()).collect()
}
fn prefixes(v: Vec<String>) -> anyhow::Result<Prefixes> {
    let mut out = Vec::new();
    for p in v {
        out.push(p.parse::<Prefix>().map_err(|e| anyhow::anyhow!("{e}"))?);
    }
    Ok(out.into_iter().collect())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("generate") => {
            let alg: Algorithm = flag(&args, "--algorithm").unwrap_or("HS256".into()).parse().map_err(|e| anyhow::anyhow!("{e}"))?;
            let key = Key::generate(alg, None)?;
            let out = flag(&args, "--out").expect("--out");
            key.to_file(&out)?;
            if let Some(p) = flag(&args, "--public") {
                key.public()?.to_file(&p)?;
            }
        }
        Some("sign") => {
            let key = Key::from_file(flag(&args, "--key").expect("--key"))?;
            let ttl: u64 = flag(&args, "--ttl-secs").map(|s| s.parse().unwrap()).unwrap_or(3600);
            let expires = kio::clock::wall().checked_add(std::time::Duration::from_secs(ttl));
            let claims = Claims::default()
                .with_root(flag(&args, "--root").unwrap_or_default())
                .with_publish(prefixes(all(&args, "--publish"))?)
                .with_subscribe(prefixes(all(&args, "--subscribe"))?)
                .with_expires(expires);
            println!("{}", key.sign(&claims)?);
        }
        Some("serve") => {
            let mut policy = Policy::default();
            if let Some(k) = flag(&args, "--key") {
                policy.keys = Some(Keys::File(PathBuf::from(k)));
            }
            policy.public = Permissions::new(prefixes(all(&args, "--public-publish"))?, prefixes(all(&args, "--public-subscribe"))?);
            let addr = flag(&args, "--listen").unwrap_or("127.0.0.1:4440".into());
            let listener = tokio::net::TcpListener::bind(&addr).await?;
            eprintln!("auth server listening on {addr}");
            Server::new(policy)?.serve(listener).await?;
        }
        _ => anyhow::bail!("usage: moq-auth-tool generate|sign|serve"),
    }
    Ok(())
}
