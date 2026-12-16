# HalalScan local verification · 16 December 2026

The local development branch is codex/halalscan-next, based on eeee2b5. This is an unpublished pilot.

## Completed

- npm run test:release passed 182 tests across 78 TypeScript and database tests, 87 Python tests and 17 Chromium browser tests. The command also completed type checks, the Vercel adapter checks, the historical evaluator and the production build. npm audit reported zero known vulnerabilities.
- A fresh browser restored the encrypted file exported by another browser. The local tests also checked wrong passwords, modified ciphertext, repeated imports and rollback on a failed write.
- PGlite executed three SQL migrations against simulated Auth and Storage tables. Tests checked guest quotas, restricted access, approval after evidence, conflicting actions, revocation, staging a product and certificate, and the deadline for photo access. This exercise did not deploy the Edge Function or run a real storage cleanup.
- Android Gradle assembleDebug and testDebugUnitTest succeeded. The APK uses a debug signature verified by apksigner. The APK verification script compared the packaged web files byte for byte with dist.
- The packaged reader recognized four generated labels in a Chromium simulation using only the extracted APK files. The samples were “sugar, salt”, “tubig, asin”, “tubig, asukar” and “سكر ملح”. These are smoke checks and cannot measure real package accuracy.
- The local preview and Flask API gave Needs verification for “sugar may contain milk and pork”. The local API returned Non-compliant for “pork” and required review for “pork-free”, “may contain pork”, “alcohol-free” and “sugar,”.

Debug APK SHA-256 is `4d274b991bf460dad7490fa7f64f8d9b34c41e552168d123719e0e0f1e0a21bd`.

## Remaining work

No physical Android phone or configured Supabase project was available. The 40-package field pilot, production credentials, server deployment, trusted issuer automation, distribution rights review, signing arrangements, language and halal expert reviews are outstanding. The pilot uses four starter entries, one ingredient transcription and no unverified barcodes or live issuer matches. See [the setup and field guide](Pilot.md).

The UI has partial Cebuano coverage and English fallback. Several added tools and staff screens use English. The scanner uses heuristics for photo warnings and language hints. Users still need to check cropped regions, overlap and transcription. Signed database updates use full snapshots in the foreground. Alert checks use the current local label, and linked variants are needed for catalog change detection.
