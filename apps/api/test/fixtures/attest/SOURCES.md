# App Attest test vectors

`apple-attestation-production.json` and `apple-attestation-development.json` are real attestation
objects made by Apple's App Attest service for a public sample app (`io.uebelacker.AppAttestExample`,
team `V8H6LQ9448`), taken from the test fixtures of the open-source project `node-app-attest`
(github.com/uebelack/node-app-attest, MIT licence, © David Übelacker). They hold public
certificates and public keys only: no private key, no secret, nothing of ours.

They prove that our verifier accepts what Apple really issues and that the pinned Apple root is
the right one. Every other test case is generated in `test/helpers/attest.ts` with a throwaway
test root.
