# SoleDesk for Windows · TEST release review

**Decision — internal TEST only.** Use synthetic shops and payments. Do not
distribute this package to paying customers. The installer identifies itself
as TEST and signs with a temporary, untrusted certificate.

## Set up one test counter

1. Use 64-bit Windows, a standard Windows account and current Microsoft Edge
   installed under Program Files. The counter needs no Node installation.
   Keep your existing shop and any production system closed and separate.
2. Use the evaluation artifact from a passing TEST run. Compare its SHA-256
   with a digest from a trusted independent channel before a manual installation.
   A checksum in the same download helps detect corruption only. If Windows
   security blocks the installer, stop. Never disable protection or install
   the TEST certificate. Use a disposable test environment for evaluation.
3. Run the installer for the current user. Open **SoleDesk TEST Evaluation**
   or **SoleDesk TEST Licensed** from Start or the desktop. Use this shortcut
   and account every time. Never browse to the counter port or create another
   PWA shortcut. If the counter is already open, use that window.
4. On a new counter, enter a sample shop, owner and private 6–8 digit PIN.
   Under **Settings → Windows App & Backups**, create the recovery key,
   store it separately and verify an encrypted backup outside the profile.
   A replacement counter starts with **Recover an existing shop** using
   the latest protected backup. Do not create a duplicate shop.
5. Evaluation has no subscription enforcement and cannot activate. For
   Licensed, use **Settings → License** to export the request. Verify the
   shop and counter IDs with the publisher, import the returned license,
   approve with the owner PIN and confirm the revision. Keep the separate
   owner transfer file off the device. Never share the PIN or recovery key.
6. Test sign-in and offline restart, clock, backup restoration to a disposable
   counter, actual printer, scanner and sleep/wake before any pilot. Stop if
   setup unexpectedly appears for an existing shop. Check the account,
   shortcut and edition before changing anything.

## Build the TEST installer

Use a clean Linux x64 checkout with Node 24, Go 1.23 or newer, Bash, OpenSSL,
osslsigncode, ImageMagick (convert), NSIS 3.09+, cpp and the MinGW x64
resource compiler. Example for Debian with Node and Go already installed

~~~sh
sudo apt-get install nsis osslsigncode imagemagick binutils-mingw-w64-x86-64 cpp openssl
npm ci
npm run lint
npm test
npm run lint:rules
npm run pack:windows
python tests/packaged.py Evaluation
~~~

The last command uses Python Playwright and Chromium. Set CHROMIUM to
an existing executable if necessary. It runs the embedded Linux test host
from an empty directory and uses a disposable browser profile. The Windows
job separately exercises the installer on a fresh hosted runner.

For a licensed test build, run `npm run build:licensed` on the trusted TEST publisher machine.
Copy the resulting signed `dist/` and the existing publisher's public PEM to a packaging checkout of the same revision.
Use the same SOLEDESK_VERSION on both machines. Keep the vault, customer directory and private
keys off the build machine. Never create a replacement key for an existing
publisher. Use a fresh increasing TEST version for each distribution.

~~~sh
SOLEDESK_LICENSE_PUBLIC_KEY=/secure/public.pem node --import tsx windows/package.mjs
python tests/packaged.py Licensed
~~~

The packaging command checks the existing manifest signature, issuer, version, file
list and asset digests, and embeds the app in the launcher. It generates
the Windows icon from the existing SoleDesk shoe artwork. A temporary
signing key signs the launcher, uninstaller and installer with Authenticode.
Verification uses the temporary certificate for that build only. The build
also checks that a damaged installer fails verification. The signing key
is removed with the temporary folder. A fresh build will have a different
signer and installer digest.

The output under build/windows/Evaluation or build/windows/Licensed contains
the installer, SHA-256 and TEST signer fingerprint. Only the evaluation
folder goes to the short-lived CI artifact. Never ship the repository,
publisher tools, test host, signing keys or issuer vault.

## Updates, removal and data boundaries

- The embedded server binds IPv4 loopback only. Evaluation uses port 48761
  and Licensed uses 48762. It serves a fixed set of static files. It has
  no shop API. The launcher refuses a busy port. Keep the PC and Windows
  account trusted. Local administrators and compromised profiles are
  outside this isolation model.
- The app lives under %LOCALAPPDATA%\Programs\RS Nextward. IndexedDB and
  offline caches stay in the dedicated Edge profile under
  %LOCALAPPDATA%\RS Nextward\SoleDesk TEST\<edition>\Profile.
  A browser-based shop or another edition will not appear automatically.
  A separate profile cannot prevent a second counter from duplicating sales.
- Close shifts, verify a current external backup, then close all counter
  windows before installation. New installer files only stage a candidate.
  Use **Settings → Windows App & Backups → Check for updates** and approve
  the in-app switch. Verify the active version, last receipt and stock.
  Use the in-app rollback control for a compatible earlier app.
- Removal through Windows Installed apps keeps the profile, backups and
  per-user publisher, version and payload binding. It is not a data wipe.
  Reinstall the same package or a newer one from the same publisher.
  A lower version, reused version with changed assets, or different issuer
  must stop. Never clear profile data or delete the binding to fix a failure.

## Pricing and release gates

The examples in src/domain/prices.json use whole LKR. Setup is 5,000 once,
monthly is 2,500 and annual is 25,000. Renewal charges only the chosen
term. Replacement, cancellation and resumption add zero. The dashboard
records a TEST estimate with new revisions. Older revisions have no estimate.
No card details are stored and no payment is collected by this workflow.
Confirm payment manually. The command-line issuer remains a privileged tool
without the dashboard's confirmation prompts. Rebuild the licensed app and
restart the publisher together after a price change.

The TEST policy in src/domain/license.ts gives a new licensed profile a
30-day trial and an active plan seven days of renewal grace. Cancellation
ends access at the paid date. Replacement requires the existing transfer
file and retirement of the previous device. An offline device cannot be
disabled remotely. Device identity belongs to the Edge profile.

Before commercial distribution, approve pricing, support and cancellation
terms, privacy and receipt requirements. Provision a protected commercial
signing service with a trusted certificate and timestamping, independent of
license issuance. Verify all three signatures on clean Windows without
installing new trust roots. Complete key recovery and backup drills, confirm
physical devices and owner handover, and obtain release approval. There is
no production signing or publishing path in this TEST workflow.

## Candidate evidence and commercial signing review

Build in a clean checkout to keep earlier installers separate. Each TEST package includes **TEST-candidate.json** with the edition, release number, storage versions, temporary signer fingerprint and SHA-256 hashes of the installer, launcher, device kit and embedded release manifest. The disposable Windows drill compares those values to the installed files and registry binding. Files supplied together are not independent proof of publisher identity.

For future production preparation, keep signing outside this TEST workflow. In a controlled publisher build, sign the launcher and generated uninstaller before embedding, then sign the finished installer. Use the approved commercial certificate and timestamp service. Record the expected installer digest and certificate SHA-256 fingerprint through an independent channel. Never reuse the license issuer or a TEST certificate.

On a clean Windows review host, use PowerShell 7 with the three matching files from the controlled build. The following check reads the files without launching them or altering trust.

~~~powershell
./windows/verify-commercial.ps1 -Installer $setup -Launcher $appExe -Uninstaller $removeExe -PublisherCertificateSha256 $approvedCertificate -InstallerSha256 $approvedInstaller
~~~

The review refuses TEST components, unexpected publisher identity, a changed installer, duplicate binaries, missing timestamps and signatures without a valid Windows trust result. The Windows TEST job exercises refusal using its own disposable certificate. A successful check with a real publisher, verification of the installed files and commercial approval are separate outstanding steps.
