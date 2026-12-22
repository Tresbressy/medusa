//! The encrypted link to the PC (API.md "Encryption"): TLS 1.3 to one certificate and no other, known by the SHA-256
//! of it that the QR code carries (the "pin"). No certificate authority, name or date is involved.
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, ring as provider, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, ClientConfig, ClientConnection, DigitallySignedStruct, SignatureScheme, StreamOwned};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use ureq::unversioned::resolver::DefaultResolver;
use ureq::unversioned::transport::{Buffers, ConnectionDetails, Connector, Either, LazyBuffers, NextTimeout, TcpConnector, Transport, TransportAdapter};

/// 43 characters of unpadded base64url: a SHA-256.
pub fn valid_pin(pin: &str) -> bool {
    pin.len() == 43 && pin.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn pin_of(cert: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let hash = ring::digest::digest(&ring::digest::SHA256, cert);
    let mut out = String::new();
    for three in hash.as_ref().chunks(3) {
        let n = three.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - three.len()));
        for i in 0..=three.len() {
            out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

/// Accepts the certificate whose pin is `want`. With none (a typed code), it accepts any and notes its pin in `seen`,
/// which `learn_pin` uses and nothing else: the code's proof then tells whether it was the PC's.
#[derive(Debug)]
struct Pinned {
    want: Option<String>,
    seen: Mutex<Option<String>>,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(&self, cert: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        let pin = pin_of(cert);
        if self.want.as_ref().is_some_and(|want| *want != pin) {
            return Err(CertificateError::ApplicationVerificationFailure.into());
        }
        *self.seen.lock().unwrap() = Some(pin);
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, _: &[u8], _: &CertificateDer<'_>, _: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::Error::General("TLS 1.2 is off".into()))
    }
    /// The other side holds the certificate's key. Without this check, anyone could show a copy of the certificate.
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

fn config(want: Option<String>) -> (Arc<ClientConfig>, Arc<Pinned>) {
    // ring rather than rustls's newer default: it needs no CMake for Android. It has no post-quantum key exchange,
    // which is why rustls marks it deprecated.
    #[allow(deprecated)]
    let provider = Arc::new(provider::default_provider());
    let check = Arc::new(Pinned { want, seen: Mutex::new(None), provider: provider.clone() });
    let mut config = ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .expect("ring has TLS 1.3")
        .dangerous() // the name of the call; `Pinned` is stricter than a certificate authority
        .with_custom_certificate_verifier(check.clone())
        .with_no_client_auth();
    config.enable_sni = false;
    (Arc::new(config), check)
}

/// The pin of whatever answers at `host:port`, for pairing by a typed code. Not to be trusted before the proof.
pub fn learn_pin(host: &str, port: &str) -> std::io::Result<String> {
    use std::io::Error;
    let addr = format!("{host}:{port}").parse().map_err(Error::other)?;
    let mut sock = std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
    sock.set_read_timeout(Some(Duration::from_secs(5)))?;
    sock.set_write_timeout(Some(Duration::from_secs(5)))?;
    let (config, check) = config(None);
    let mut conn = ClientConnection::new(config, server_name()).map_err(Error::other)?;
    conn.complete_io(&mut sock)?;
    conn.send_close_notify();
    let _ = conn.write_tls(&mut sock);
    check.seen.lock().unwrap().take().ok_or_else(|| Error::other("no certificate"))
}

// Never sent (no SNI) and never compared: the pin says who the PC is, so its address may change.
fn server_name() -> ServerName<'static> {
    ServerName::try_from("medusa.invalid").expect("a valid name")
}

/// An agent for one desktop. With a pin every request goes over TLS to that certificate; without one the link is plain
/// HTTP, which `link` allows only to this device itself (the mock server).
pub fn agent(settings: ureq::config::Config, pin: Option<&str>) -> ureq::Agent {
    let tls = pin.map(|p| config(Some(p.into())).0);
    ureq::Agent::with_parts(settings, ().chain(TcpConnector::default()).chain(PinnedConnector { tls }), DefaultResolver::default())
}

#[derive(Debug)]
struct PinnedConnector {
    tls: Option<Arc<ClientConfig>>,
}

impl<In: Transport> Connector<In> for PinnedConnector {
    type Out = Either<In, PinnedTransport>;
    fn connect(&self, details: &ConnectionDetails, chained: Option<In>) -> Result<Option<Self::Out>, ureq::Error> {
        let Some(transport) = chained else { return Ok(None) };
        // ureq refuses https on a transport that is not TLS, so a missing pin can't fall back to plain text
        let (true, Some(tls)) = (details.needs_tls(), &self.tls) else { return Ok(Some(Either::A(transport))) };
        let mut conn = ClientConnection::new(tls.clone(), server_name()).map_err(|e| ureq::Error::Io(std::io::Error::other(e)))?;
        let mut sock = TransportAdapter::new(transport.boxed(), details.current_time.clone());
        sock.set_timeout(details.timeout);
        conn.complete_io(&mut sock)?;
        let buffers = LazyBuffers::new(details.config.input_buffer_size(), details.config.output_buffer_size());
        Ok(Some(Either::B(PinnedTransport { buffers, stream: StreamOwned { conn, sock } })))
    }
}

struct PinnedTransport {
    buffers: LazyBuffers,
    stream: StreamOwned<ClientConnection, TransportAdapter>,
}

impl std::fmt::Debug for PinnedTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("PinnedTransport")
    }
}

impl Transport for PinnedTransport {
    fn buffers(&mut self) -> &mut dyn Buffers {
        &mut self.buffers
    }
    fn transmit_output(&mut self, amount: usize, timeout: NextTimeout) -> Result<(), ureq::Error> {
        self.stream.sock.set_timeout(timeout);
        self.stream.write_all(&self.buffers.output()[..amount])?;
        Ok(())
    }
    fn await_input(&mut self, timeout: NextTimeout) -> Result<bool, ureq::Error> {
        self.stream.sock.set_timeout(timeout);
        let amount = self.stream.read(self.buffers.input_append_buf())?;
        self.buffers.input_appended(amount);
        Ok(amount > 0)
    }
    fn is_open(&mut self) -> bool {
        self.stream.sock.get_mut().is_open()
    }
    fn is_tls(&self) -> bool {
        true
    }
}

/// Whether an error is the PC's certificate not matching the pin.
pub fn is_other_pc(e: &std::io::Error) -> bool {
    matches!(
        e.get_ref().and_then(|x| x.downcast_ref::<rustls::Error>()),
        Some(rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure))
    )
}

/// The token as the app keeps it: the PC's own token, a dot, the pin. Splits it back.
pub fn split(token: &str) -> (&str, Option<&str>) {
    match token.rsplit_once('.') {
        Some((secret, pin)) if valid_pin(pin) => (secret, Some(pin)),
        _ => (token, None),
    }
}

/// How the desktop proves a typed code (API.md "Pairing by a typed code"); slow on purpose.
pub struct Proof([u8; 32]);

impl Proof {
    pub fn new(code: &str, pin: &str) -> Self {
        let mut key = [0; 32];
        let rounds = std::num::NonZeroU32::new(600_000).unwrap();
        ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, rounds, format!("medusa-pair-1:{pin}").as_bytes(), code.as_bytes(), &mut key);
        Self(key)
    }
    pub fn of(&self, who: &str) -> String {
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &self.0);
        ring::hmac::sign(&key, who.as_bytes()).as_ref().iter().map(|b| format!("{b:02x}")).collect()
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A certificate the desktop made (src/phone-tls.ts), and its pin and proofs as the desktop worked them out.
    const CERT: &str = "MIIBNTCB3KADAgECAhBeAtVgpkEid1pNfbHUcMclMAoGCCqGSM49BAMCMBwxGjAYBgNVBAMMEU1lZHVzYSBwaG9uZSBsaW5rMCAXDTI2MDEwMTAwMDAwMFoYDzk5OTkxMjMxMjM1OTU5WjAcMRowGAYDVQQDDBFNZWR1c2EgcGhvbmUgbGluazBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABDRGBqB5GkPMkEQHwY40WH0Anf5U2tbyqNOf/oSsyGnMdggoYectjDWov7p8e/OULBpUO1Xj/BbVBSYZmlfnr6AwCgYIKoZIzj0EAwIDSAAwRQIgMZazN3Y2QAYgVXJGiCweNqKFYh/sHtWlEuru1/Rwqb4CIQChq0SeI92rJ4BNEtsYI2xv79Z27rOu9+KbQ6nIy8O0rw==";
    pub const PIN: &str = "PMd4BJEgvHAnIomRBDUSgpMPy-g2IZo80YZCR4BzSaU";

    fn cert() -> CertificateDer<'static> {
        use rustls::pki_types::pem::PemObject;
        CertificateDer::from_pem_slice(format!("-----BEGIN CERTIFICATE-----\n{CERT}\n-----END CERTIFICATE-----\n").as_bytes()).unwrap()
    }

    #[test]
    fn pins_and_proofs_match_the_desktops() {
        assert_eq!(pin_of(&cert()), PIN);
        assert!(valid_pin(PIN) && !valid_pin("") && !valid_pin(&PIN[1..]) && !valid_pin(&PIN.replace('-', "+")));
        let proof = Proof::new("K7MW3P", PIN);
        assert_eq!(proof.of("phone"), "412a9846054002e8f8e5f3f23e47aec4cbf921395e4f551da1e9c5b25ce5d299");
        assert_eq!(proof.of("desktop"), "75fbc6c326f38e7ea361c925153a5626cb8a4e84acedf5680ce4902d2e038128");
    }

    #[test]
    fn a_token_carries_its_pin() {
        assert_eq!(split(&format!("abc123.{PIN}")), ("abc123", Some(PIN)));
        for plain in ["abc123", "abc.123", "", "."] {
            assert_eq!(split(plain), (plain, None));
        }
    }

    /// A copy of the PC's certificate is public; only its key makes it the PC.
    #[test]
    fn a_copied_certificate_without_its_key_is_refused() {
        #[derive(Debug)]
        struct Copy(Arc<rustls::sign::CertifiedKey>);
        impl rustls::server::ResolvesServerCert for Copy {
            fn resolve(&self, _: rustls::server::ClientHello<'_>) -> Option<Arc<rustls::sign::CertifiedKey>> {
                Some(self.0.clone())
            }
        }
        let key = ring::signature::EcdsaKeyPair::generate_pkcs8(&ring::signature::ECDSA_P256_SHA256_ASN1_SIGNING, &ring::rand::SystemRandom::new()).unwrap();
        let key = rustls::pki_types::PrivateKeyDer::Pkcs8(key.as_ref().to_vec().into());
        let key = provider::sign::any_supported_type(&key).unwrap();
        #[allow(deprecated)]
        let server = rustls::ServerConfig::builder_with_provider(Arc::new(provider::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])
            .unwrap()
            .with_no_client_auth()
            .with_cert_resolver(Arc::new(Copy(Arc::new(rustls::sign::CertifiedKey::new(vec![cert()], key)))));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = Arc::new(server);
        std::thread::spawn(move || {
            for sock in listener.incoming().take(2) {
                let mut conn = rustls::ServerConnection::new(server.clone()).unwrap();
                let _ = conn.complete_io(&mut sock.unwrap());
            }
        });
        let e = agent(ureq::Agent::config_builder().proxy(None).build(), Some(PIN)).get(format!("https://127.0.0.1:{port}/")).call().unwrap_err();
        assert!(format!("{e:?}").contains("BadSignature"), "{e:?}");
        assert!(learn_pin("127.0.0.1", &port.to_string()).is_err(), "nor is its pin taken for a typed code");
    }
}
