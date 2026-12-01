use reqwest::{header, redirect::Policy, Client, Url};
use std::{
    net::{IpAddr, SocketAddr},
    time::Duration,
};

fn is_public(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(matches!(a, 0 | 10 | 127 | 224..=255)
                || a == 100 && (64..=127).contains(&b)
                || a == 169 && b == 254
                || a == 172 && (16..=31).contains(&b)
                || a == 192 && (b == 168 || b == 0 && matches!(c, 0 | 2) || b == 88 && c == 99)
                || a == 198 && (matches!(b, 18 | 19) || b == 51 && c == 100)
                || a == 203 && b == 0 && c == 113)
        }
        IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            (0x2000..0x4000).contains(&a)
                && !(a == 0x2001 && (b < 0x200 || b == 0x0db8))
                && a != 0x2002
        }
    }
}

async fn addresses(url: &Url) -> Option<(String, Vec<SocketAddr>)> {
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    let port = url.port_or_known_default()?;
    let host = url.host()?;
    let hostname = url
        .host_str()?
        .trim_start_matches('[')
        .trim_end_matches(']');
    let addresses = tokio::net::lookup_host((hostname, port))
        .await
        .ok()?
        .collect::<Vec<_>>();
    if addresses.is_empty() || addresses.iter().any(|address| !is_public(address.ip())) {
        return None;
    }
    Some((host.to_string(), addresses))
}

async fn fetch(mut url: Url) -> Option<String> {
    const MAX_HTML: usize = 256 * 1024;
    for _ in 0..4 {
        let (host, addresses) = addresses(&url).await?;
        let client = Client::builder()
            .redirect(Policy::none())
            .no_proxy()
            .resolve_to_addrs(&host, &addresses)
            .build()
            .ok()?;
        let mut response = client.get(url.clone()).send().await.ok()?;
        if response.status().is_redirection() {
            url = url
                .join(response.headers().get(header::LOCATION)?.to_str().ok()?)
                .ok()?;
            continue;
        }
        if !response.status().is_success()
            || !response
                .headers()
                .get(header::CONTENT_TYPE)?
                .to_str()
                .ok()?
                .split(';')
                .next()?
                .trim()
                .eq_ignore_ascii_case("text/html")
        {
            return None;
        }
        let mut html = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            html.extend_from_slice(&chunk[..chunk.len().min(MAX_HTML - html.len())]);
            if html.len() == MAX_HTML {
                break;
            }
        }
        return Some(String::from_utf8_lossy(&html).into_owned());
    }
    None
}

pub async fn page_html(url: &str) -> Option<String> {
    tokio::time::timeout(Duration::from_secs(3), fetch(Url::parse(url).ok()?))
        .await
        .ok()
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_web_destinations() {
        for address in [
            "127.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "::ffff:127.0.0.1",
            "fc00::1",
            "2001:db8::1",
        ] {
            assert!(!is_public(address.parse().unwrap()));
        }
        for address in ["1.1.1.1", "2606:4700:4700::1111"] {
            assert!(is_public(address.parse().unwrap()));
        }
    }
}
