> **Draft for legal review — not legal advice.**
>
> This is the short text for the privacy step at first sign-in ("Before you start", `PrivacyStep.tsx` on web and app). It is meant to replace `PRIVACY_NOTICE.en` in `packages/shared/src/auth.ts` after the owner and a lawyer approve it. Paragraphs are separated by a blank line, as the components split on `\n\n`. Keep it under about 180 words so it fits a phone screen with little scrolling. Gujarati and Hindi versions of this same text are still needed (`PRIVACY_NOTICE.gu`, `.hi`).
>
> Placeholders: `[[OWNER: ...]]`.

---

## Text shown at sign-in

**Title:** Before you start

**Lede:** How GroNext uses your details on myGroNext.

**Body:**

GroNext Future Private Limited ("GroNext") uses your name, mobile number, email (if given), your store and role, your device type, IP address and approximate city, and your login records. We use them to sign you in, protect your account, and show your store's account with GroNext (outstanding, ledger, invoices, credit notes, deliveries).

Login codes and security alerts come on WhatsApp (and email, if on record). Your store's Owner is told about new-device logins. Our providers Meta (WhatsApp) and Cloudflare may process data outside India.

We keep login codes for 24 hours, devices for 90 days after last use, and your details while you have access, then for a limited time.

You can see, correct or erase your data, nominate someone, withdraw consent (this ends your login), or raise a grievance. If we do not solve it, you can complain to the Data Protection Board of India.

Full notice: https://my.gronext.in/privacy
Privacy contact: Kashinath Tiwari, kashinath.t@gronext.in, 93277 89151
Also in ગુજરાતી and हिन्दी.

**Button:** I agree

---

## Notes for reviewers (not shown to users)

- **Why this is enough for rule 3.** Rule 3 of the DPDP Rules, 2025 requires the notice to stand on its own, itemise the personal data, give the purpose and the service it enables, and give the link to the website or app plus how to withdraw consent, use rights and complain to the Board. The body covers each item. The full notice gives the detail.
- **Withdrawal "as easy as giving it" (s.6(4), rule 3(c)(i)).** Consent is given with one tap. Withdrawal should also be one tap in the signed-in account menu. That is not built yet (see the checklist). Until it is, the contact line is the only way, which a lawyer may find weaker than the giving.
- **The phone-step line.** The number step on web and app says "By continuing, you agree to GroNext's Terms of use and Privacy notice." Agreeing by "continuing" is not a clear affirmative action (s.6(1)). Suggested wording for that line: "We use your mobile number to send you a login code. See our Privacy notice." Consent is then given only by "I agree" on this step.
- **Data contact.** `PRIVACY_NOTICE.dataContact` is shown as a `mailto:` link under the text. Fill it with the same email as above. The release checks refuse an empty value (`packages/shared/src/release.ts`).
- **Version.** Change `PRIVACY_NOTICE.version` (today `pilot-1`) when this text replaces the draft, so every existing user is asked to agree again.
