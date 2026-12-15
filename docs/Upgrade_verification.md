# HalalScan upgrade verification

The local release candidate is based on [862a9a2](https://github.com/Gabbu69/HalalScan/tree/862a9a2). The review covered the existing mobile web app. It did not publish a new deployment.

On 15 December 2026, a clean install and `npm run test:release` passed all 138 automated tests (55 TypeScript, 68 Python and 15 browser tests). The production build succeeded. The npm audit reported zero known vulnerabilities at the time of this run.

## What the checks establish

| Area | Evidence |
| --- | --- |
| Screening | Shared tests exercise browser rules, Vercel and Flask. “Sunflower oil and gelatin” and the comma and line-break versions now require verification. “Halal certified” alone no longer produces a positive ingredient result. |
| Languages | Offline Chromium read generated labels containing “sugar, salt”, “tubig, asin”, “tubig, asukar” and “سكر ملح” after closing the first tab. Known terms and unfamiliar text are tested separately. |
| Privacy | Browser tests monitor product requests during local scans, comparisons, canceled actions and reconnection. Mocked requests check that a barcode lookup sends a barcode without requesting ingredient classification. |
| Storage | Tests cover a v1 database, legacy favorites, separate history deletion, dated changes, repeated imports, conflicting versions, invalid files and rollback after a failed write. |
| Interface | Playwright exercises mobile and desktop widths, keyboard focus, dark mode, Arabic layout, offline navigation, camera denial, a pending app update and failed saves. Automated accessibility checks cover key routes. |
| Downloads | The four pinned model files total 8,103,073 bytes. The text reader runs locally. A broken download is rejected, and the retry and removal paths are tested. |

## Before public use

1. Run the production app over HTTPS or localhost. Test the camera and storage on an actual phone with local and imported packages, small type, glare, curved labels and mixed scripts. Record recognition errors and elapsed time by language. No phone was connected for this run.
2. Have qualified reviewers check the multilingual aliases, screening rules, translations and source references. The added vocabulary is selective. The tests do not establish religious authority or real-world recognition accuracy.
3. Test an opt-in lookup with a known public barcode and test images on a staging server. The local health endpoint reported Google Vision and RapidAPI unconfigured. Provider outages and missing listings must preserve the shopper’s edits and uncertainty.
4. Check official references periodically. The [Philippine accreditation directory](https://pabaccreditation.dti.gov.ph/b855403c94dbe1ede38567c2928429727ad03dd6746471a411450aa2f69cdd1374a6e911b77e31d2037cdc8da1839256fe?page=1) lists certifiers. [IDCP Philippines](https://www.idcphalal.org/) provides issuer contact information. [Malaysia](https://www.halal.gov.my/) and [Indonesia](https://bpjph.halal.go.id/cari/sertifikat) provide searches. No issuer record is applied automatically to a result.

## Data recovery

Export the personal library before changing browsers or domains. The backup is unencrypted. Test restoration on a separate browser profile before clearing any site data. A restore merges saved products only. Historical scans and photo downloads are separate.

The database moves from version 1 to version 2. An old client that opens version 1 cannot open an upgraded database. For a failed rollout, keep the version 2 storage reader and ship a compatible fix. Avoid deleting or downgrading the database. Reinstall missing photo packs independently.

The build uses scoped overrides for glob in Workbox and Vercel tooling and tar in Vercel tooling. Retest packaging when updating those tools. The production site and live serverless deployment still require a separate deployment check.
