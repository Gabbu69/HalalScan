# HalalScan

HalalScan is an Android and web app for shoppers checking packaged food in the Philippines, including imported products. It checks listed ingredients and points shoppers to the issuer of a certification claim. It cannot issue or verify a product certificate.

## Android and community pilot

See the [pilot build and setup guide](docs/Pilot.md) for the APK, offline tests, Supabase project, signed catalog and remaining release checks. Without Supabase configuration, local scans, private drafts, the starter directory and encrypted backups still work.

## Check a product

1. Open **Scan**. Read a barcode, select **Label photo** or type the ingredient list. The app checks saved barcodes on this device first.
2. If a lookup fails or a package has changed, keep the barcode and enter or photograph the current label. Check every word against the package before continuing. Use the ingredient list only.
3. Review the result and expand any flagged term to see the reason and source. Open **Official references** for the appropriate directory, issuer contact or product search.
4. Choose **Save product** or add a favorite. Choose an existing product to compare the label with its selected version. Confirm the variant before saving. Older versions remain available.
5. In **My products**, use the comparison buttons on two items to see dates, flagged terms and evidence side by side.

| Result | Meaning |
| --- | --- |
| No flagged ingredients | The entered list has matching positive screening evidence. Check that the transcription is complete. |
| Needs verification | Something is missing, unfamiliar or depends on a source. Check the label and ask the manufacturer or certifier. |
| Non-compliant | At least one term triggered a prohibition in the maintained screening rules. Inspect the matched term and source. |

The internal API strings are `HALAL COMPLIANT`, `REQUIRES REVIEW` and `NON-COMPLIANT`. Results apply to the words checked. A logo, certifier name or package claim alone cannot establish product status. Historical academic evaluations use earlier policies.

## Use the app offline

Android includes the four reader models in the APK. For the web version, open the production build once over HTTPS or localhost. Wait for the app to finish caching. Download the photo languages you need in **Settings → Offline label reader**. Confirm each shows **Ready offline**. Test a new photo in airplane mode before relying on the setup. Reinstall missing packs if the browser reclaims storage.

English, Filipino, Cebuano for Bisaya and Arabic use [Tesseract fast models](https://github.com/tesseract-ocr/tessdata_fast/tree/87416418657359cb625c412a48b6e1d6d41c29bd). The four files total about 8.1 MB plus the app and bundled recognition engine. The files in `public/ocr` include the [Apache 2.0 license](public/ocr/LICENSE.txt). The app checks each model’s SHA-256 digest before activation.

The dictionary covers selected terms in these languages. A language pack reads characters and cannot guarantee ingredient identification. The main navigation supports English, Tagalog, Cebuano and Arabic. Some controls, review workflows and rule explanations still use English. Camera permission, photos, storage and real package quality vary by device.

## Privacy and recovery

- Local screening, comparisons and rechecks do not require a server. New photos are held in memory while reviewing them. The app keeps a draft of edited text in session storage. It stores results in IndexedDB on the current browser and site.
- Optional actions ask before sending a barcode to Open Food Facts, a label image or complete PDF to Google Vision, or a selected term for a RapidAPI check through the app server. Ingredient classifications may be cached by the server. Online assistance does not revise the saved local result. PDF reading requires a connected, configured server.
- The assistant can answer from local rules. If you choose online assistance, the question goes to the server. Issuer links open external websites.
- **Clear history** removes ordinary checks. It keeps products, favorites and dated versions. **Clear app data** also removes the personal library, preferences and language downloads. Clearing site data or changing domains can make saved data unavailable.
- **My products → Encrypted backup** offers password-protected files with optional notes, saved photos, scan history and preferences. The password cannot be recovered.
- **My products → Backup and restore** exports a readable JSON file containing saved labels, dates, results, evidence and favorites. Keep it private. It excludes routine history, images and model downloads.
- To restore, choose the file, review the preview and confirm. Duplicate versions are skipped. Conflicting versions remain in the library with the current local selection intact. Select a different version in label history if needed. Invalid files should leave the existing database untouched.

## Develop and test

Use Node 22 or newer, npm and Python 3. The checked environment uses Node 24 and Python 3.14. Start with a fresh checkout and an isolated Python environment.

```sh
npm ci
python -m pip install -r backend/requirements.txt
npx playwright install chromium --only-shell
npm run test:release
```

The release command runs TypeScript, shared fixtures, storage tests, pytest, the Vercel adapter checks, the historical evaluator, the production build and Playwright. The browser suite uses a local preview fixture on port 4173 with simulated services and generated label photos. Use `npm audit` to review dependencies.

Run `npm run backend` and `npm run dev` in separate terminals for development. For service worker tests use `npm run build` followed by `npm run preview -- --host 127.0.0.1`. Vite proxies API requests to the Flask server on port 5000. Keep the same scheme, host and port to retain local data.

## Services and deployment

The React and Vite frontend can use the Flask routes locally or TypeScript functions on Vercel. Keep service credentials on the server. See [.env.example](.env.example) for the optional settings. Configure `RAPIDAPI_KEY` for ingredient lookups and `GOOGLE_APPLICATION_CREDENTIALS` for Flask or `GOOGLE_APPLICATION_CREDENTIALS_JSON` for Vercel. Local checks work without these.

- `POST /api/analyze` with `{"lookupOnly":true,"barcode":"3017620422003"}` requests product details only. Other analysis requests can invoke the external ingredient service.
- `POST /api/ocr` handles explicit online label or PDF reading.
- `GET /api/rules` returns the maintained rules. `GET /api/history` returns no shared scan records.
- `POST /api/chat` retrieves rule references. `GET /api/health` reports service configuration.

The production site needs HTTPS, the generated service worker, model files and a fallback to `index.html` for app routes. A frontend-only copy of `dist` needs a separate API host or proxy for online assistance. See [release checks](docs/Upgrade_verification.md) before publication.
