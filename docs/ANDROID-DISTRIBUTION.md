# Distributing the Android app

Checked 20 December 2026 against Google's [Android developer verification announcement](https://developer.android.com/blog/posts/android-developer-verification-rolling-out-to-all-developers-on-play-console-and-android-developer-console). Check [developer.android.com/developer-verification](https://developer.android.com/developer-verification) again before each release, because dates are still moving.

## What Google requires

- Every Android developer must register and verify their identity, including developers who only share APKs outside Google Play (for example on GitHub Releases). Registration is in the Android Developer Console, or in Play Console for Play developers.
- On certified phones, an app has to be registered by a verified developer to install and update normally. This started on 30 September 2026 in Brazil, Indonesia, Singapore and Thailand. Google says it will apply worldwide "in 2027 and beyond".
- An unregistered app can still be installed with ADB or Google's "advanced flow", but most people won't do that, so an unregistered APK will lose most installs once the rule reaches a country.
- A free "limited distribution" account (email only, no government ID) exists for students and hobbyists, but it only reaches up to 20 devices. That is fine for testers and not enough for a public launch.

## What Medusa should do

1. Register as a developer in the Android Developer Console with full verification (not the limited account) before the public launch. This is the owner's step: it needs identity verification.
2. Sign every release APK with the same long-lived upload key kept as a CI secret (checklist #3). Registration ties the app to its signing key, and today's CI builds use a fresh debug key each run, which can't be registered or updated.
3. Register the package name, then publish the signed APK on GitHub Releases. Mention in the README that Medusa is a registered app.
4. For Google Play later: the APK is over Play's 100 MB limit for plain APKs, so Play needs an app bundle, or the speech model has to download on first run (checklist #61).
