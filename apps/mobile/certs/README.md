# OTA code-signing certificates (DEV ONLY)

- `ota-certificate.pem` is the public certificate embedded in the app. Committed.
- `ota-private.key` is the matching PRIVATE signing key. It is git-ignored and must never be committed.

These were generated for development with `npx expo-updates codesigning:generate` (10-year validity,
CN "myGroNext dev OTA"). They are NOT the production keys. Before the first store release, generate
a production pair, keep the private key offline / in a CI secret, and replace the certificate here.
Rotating the certificate requires a new native build.
