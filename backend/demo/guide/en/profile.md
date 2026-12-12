# Your Profile

Open **Profile** from the menu at the top right. Everything here applies to your own account only.

## Profile and password

- Change your display name, email and bio (Markdown, wikilinks and @mentions work; it's shown on your public profile at `/u/<username>`)
- Change your password; this signs out your other devices

If you change your email yourself and sign in with SSO, an admin has to confirm the new address before SSO sign-ins with it link to your account (see **Confirm email** in the [[admin|Admin Guide]]).

## Two-step verification

Anyone who signs in with a password (local account or LDAP) can turn it on here. Signing in then also asks for the 6-digit code from an authenticator app such as Google Authenticator, typed into six boxes that send it once the sixth digit is in, or for one of the one-time recovery codes shown at setup. You can make new recovery codes or turn it off here too; each of these signs out your other devices.

Admins can require it for admins or for everyone, and can reset it for someone who lost both their phone and their recovery codes (see the [[admin|Admin Guide]]). SSO sign-in doesn't ask for it, since the identity provider handles that, and API tokens keep working as before.

## API tokens

Personal tokens for scripts, the `jw` client and AI tools are made under **API Tokens**; how they work is in the [[developer|Developer Guide]].

## Email digest

Once an admin has set up outgoing email, pick daily or weekly under **Email digest** to get your unread notifications in one email. Each digest only lists notifications that arrived since the previous one, and leaves out anything you've already read on the site; every email has an unsubscribe link at the bottom.

## Theme, font and language

The theme menu (top right) has 4 themes: **Journal** and **Lamplight**, a light and a dark notebook look, and **Plain** and **Plain dark**, the same colors without the handwritten headings and dot grid. You can also switch the body font to monospace. Your choice is remembered in the browser.

The language menu (top right) switches between **English, 繁體中文, 日本語 and 한국어**. It changes the interface only; page content isn't translated.
