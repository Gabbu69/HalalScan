# HalalScan Android and web pilot

This is a local build for testing. The APK uses the Android debug signing identity and the package name `com.gabbu69.halalscan`. Keep a backup before switching builds or domains. Production signing, a managed backend, issuer integrations and a real package pilot remain separate release checks.

## Try the shopper workflow

1. Enter **pork**, **pork-free** and **may contain pork** separately. The first is an explicit ingredient. The second is a claim that needs the actual ingredient list. The third is a precaution. Try the combination **pork-free, pork** too.
2. Choose **Label photo**. On the web, first install a language pack in Settings. Android includes all four. Rotate or trim the photo and apply the change. Compare the text against the original, correct missed words, and confirm the complete list before a positive screening. Glare warnings and word highlights are only aids.
3. Save a named label, reopen it in **My products**, and check the same package again. Compare Last checked with the date of the label version. Try adding gelatin and check the comparison before saving. Attach a note, product photo or a personal issuer reference separately.
4. Under **My products → Encrypted backup**, select the contents and use a password of at least ten characters. Save the file outside the app. Restore to a clean profile and compare the preview, versions and notes. Keep the password separately. Legacy JSON is readable and excludes the new private attachments.
5. Search the **Product catalog** for ketchup. The small starter directory uses [Del Monte Kitchenomics](https://delmontekitchenomics.com/del-monte/), [MILO Philippines](https://www.nestle.com.ph/brands/allbrands/milo) and [Bear Brand Philippines](https://www.nestle.com.ph/brands/allbrands/bear-brand-fortified-powdered-milk-drinks). Only the Original Blend starter entry includes an ingredient transcription. Other starter records point to manufacturers for comparison. No guessed barcodes or certificates. Check package size and local formulation before use. Verify redistribution terms before public release.
6. **Community reports** supports a private text draft without a backend. It never submits on reconnect. To try staff actions and publication, configure a staging project as described below.

## Reproduce the Android build

Use the Node and Python setup in the README, Java 21, Android SDK platform 36 and Build Tools 36.0.0. Set ANDROID_HOME to your SDK. From the repository root on Windows run the following commands.

```powershell
npm ci
npm run test:release
npx cap sync android
Push-Location android
.\gradlew.bat assembleDebug testDebugUnitTest --max-workers=2
Pop-Location
python scripts/verify-apk.py
node tests/apk-smoke.mjs
```

The smoke test intercepts browser requests and serves files extracted from the APK. It exercises local OCR with the Android platform flag and no service worker. It cannot verify WebView permissions, startup, Android sharing, notifications, native camera quality or upgrades. Test these separately on real phones. The Android library uses app-private WebView IndexedDB. Clearing app storage or uninstalling can erase it.

## Connect a Supabase staging project

1. Use a dedicated test project. Apply the three migrations in `supabase/migrations` in filename order with the Supabase CLI or SQL editor. Enable email authentication, verified email, and staff account protection. Create the first staff account. After verifying its UUID in Auth, assign the administrator role in the SQL editor with `insert into public.staff_roles(user_id,role) values ('<verified UUID>','admin');`. Reviewers are appointed by account ID in the app.
2. Deploy the `community` function from this project. The function handles public guest reports and verifies authorization internally for private actions. Its Supabase URL and API keys are server environment settings. Never place a service role or private signing key in a Vite variable. Test the public rate limit behind the actual proxy. Confirm the proxy supplies a trustworthy client IP, set upload quotas and monitor abuse before opening submissions.
3. Generate a P-256 ECDSA signing key pair in a controlled environment. Use base64 DER PKCS8 for the Edge Function secret `CATALOG_PRIVATE_KEY` and base64 DER SPKI for the app's public verification key. Keep this separate from Android signing. Store a random server-only `CLEANUP_TOKEN` in the function secrets.
4. Enable Cron, pg_net and Vault on staging. Set Vault secrets `halalscan_project_url` (without trailing slash) and `halalscan_cleanup_token` (same value as CLEANUP_TOKEN). Run [the schedule](../supabase/schedule_cleanup.sql). Check the job and HTTP response history. The access deadline is 30 days after approval or rejection. The job removes up to 100 due photos per run and retries failures. Monitor overdue objects and abandoned open cases. Pending photos have no decision date. Test object deletion on the actual storage service before accepting user photos.
5. Set the public Vite variables listed in .env.example, then rebuild the web and APK packages. For optional Android API assistance set VITE_API_ORIGIN to your HTTPS API origin and configure the server for the app origin. Verify browser and native requests with non-personal samples. Vision and RapidAPI still need server credentials.
6. Use separate contributor, reviewer, revoked reviewer and administrator accounts. Submit a guest text correction. Confirm that an evidence-free approval fails. Attach a reliable manufacturer link or cropped photo. Review the precise variant, record a reason, then stage the ingredient list and observation date as administrator. Check issuer scope separately. Publish only reviewed public fields. The client checks a signed, versioned snapshot. Test withdrawing an entry and publishing a newer corrected release. Keep site updates, API engines and reviewed rule files aligned.
7. Test the Wi-Fi, mobile and unknown connection paths. Updates run when the app opens, reconnects or returns to the foreground. Web connections with unknown network type require a manual check. The current transport fetches a full signed snapshot. Keep pilot releases small and check counts against server pagination limits. For a failed release publish the last known good records under a higher version. Keep old client storage readable.

## Release checks outstanding

Use at least two Android phones and 40 independently transcribed packages, targeting ten per language. Include imports, curved labels, reflective wrappers, fine print, partial photos and mixed scripts. Compare the transcribed ingredients with the screening result and record omissions, false alarms and elapsed time. Have language and halal reviewers check the findings. Retest known misses.

Do not present a historical reference as live verification. QR destinations get a preview, recognized issuer links can open on request, and all other references need manual confirmation. No product verification API has been authorized. The public catalog, automatic updates, remote permissions and retention job need real staging tests. Use an owner-controlled release key and establish package upgrade continuity before distributing publicly.
