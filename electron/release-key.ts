// The key J-Master trusts for its own updates: the public half of the
// Jamware Records code-signing certificate, the same key that signs every
// .exe of a release. A public key can only check a signature, never make
// one, so it is safe to publish; the private half stays in the publisher's
// certificate store and is never in this repository.
//
// The update check believes a release list (J-Master-release.json) only if
// one of these keys signed it, whatever Windows thinks of the certificate.
//
// Changing keys: add the new one here and ship a release signed with the
// old one, so every copy in use already trusts the new key before the old
// one stops signing. Only then remove the old key.

export interface ReleaseKey {
  /** Who holds the private key. */
  name: string;
  /** SHA-1 thumbprint of the certificate, as Windows shows it. */
  thumbprint: string;
  /** Who issued the certificate. */
  issuer: string;
  /** The public key, ML-DSA-87, as SubjectPublicKeyInfo PEM. */
  pem: string;
}

export const RELEASE_KEYS: readonly ReleaseKey[] = [
  {
    name: 'Jamware Records',
    thumbprint: '8B7DB0092780E002ACD87FB8F457E82480361760',
    issuer: 'trust.jmwsoftware.com.au (JMW Software Root CA)',
    pem: `
-----BEGIN PUBLIC KEY-----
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
u1KIlauYUGCZgFETSdS9z3LgGOyC0g==
-----END PUBLIC KEY-----
`,
  },
];
