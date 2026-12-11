# Native TLS was removed, and must not come back

**Decision:** the `tls` option, the `TlsOptions` type and the `SERVER_CERT_PATH`, `SERVER_KEY_PATH`, `SERVER_CA_PATH`, `SERVER_KEY_PASSPHRASE` variables were removed in 1.0.0 (#44).

**Why:** TLS termination belongs to the reverse proxy or load balancer; carrying it "for compatibility" kept code and a support surface for a non-goal. It also complicated `/_image`, whose self-fetch to the listening address failed certificate checks (#36).

**How it fails:** never silently downgrade to plaintext. A build with `tls` fails, and the server refuses to start while any of those four variables is set, naming it. `SERVER_NAME` is deliberately not checked, since it is a common unrelated variable (CGI, nginx). The messages say "removed in 1.0.0": the removal was first planned for 0.3.0, which was never released (#51).
