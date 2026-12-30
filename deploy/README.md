# SoleDesk 0.7.8-test.1 · Private TEST relay

This package is for one isolated shop and its linked registers. Use disposable data. It includes a Node 24 relay, configuration example, Linux systemd unit and SHA-256 manifest. Supply your own persistent host, DNS, trusted TLS certificate, private network and independent backup storage. There is no hosted account, certificate, private key, business data, Windows installer or third-party dependency inside.

## Prepare a private host

1. Compare the ZIP digest with a trusted release record. Extract into /opt/soledesk-test. From that directory run `sha256sum -c SHA256SUMS`. Keep program files owned by the administrator and read-only to a dedicated unprivileged soledesk-test account. Verify `node --version` reports a maintained Node 24 release in the service PATH. Use one process and one local persistent SQLite volume per shop. Never share a database over a network filesystem.
2. Create /var/lib/soledesk-test and a separate mounted /srv/soledesk-archives, mode 0700, owned by the service account. Require the archive mount before service start. Reserve space for the database, WAL, two temporary copies and the archives. Keep an independently protected off-host copy of completed archives. A directory on the same disk alone cannot survive disk loss.
3. Copy deploy/relay.env.example to /etc/soledesk-test/relay.env. Protect this file, the certificate chain and private keys with restricted permissions. Grant only necessary read access to the service. Use absolute paths. Bind defaults to loopback. Set SOLEDESK_BIND to a private interface for the pilot. Restrict inbound traffic to TEST clients through a firewall or VPN, apply rate limits at the edge and keep the admin shell private. Configure exact comma-separated browser origins. The installed evaluation counter uses http://127.0.0.1:48761. Never log authorization headers, ticket output or request bodies.
4. Run all commands below from the extracted root as the service user with the same reviewed environment loaded, including after a path change. The example uses a shell-compatible environment file with no spaces. Run keygen only once per shop into a **new** private, writable staging path if the configured directory is read-only. Have the administrator install the file at SOLEDESK_BACKUP_KEY with mode 0600 and service ownership. Secure an independent copy offline. Keep the archive key separate from the TLS key and all register recovery keys.

```sh
set -a
. /etc/soledesk-test/relay.env
set +a
umask 077
SOLEDESK_BACKUP_KEY=/var/lib/soledesk-test/new.key node scripts/relay.mjs keygen
# Stop here until the administrator moves new.key to the configured path.
# For a brand-new empty TEST shop only
node scripts/relay.mjs init
node scripts/relay.mjs host
```

For an existing Phase 7H TEST relay, pause trading and stop the original process. Preserve the database and its matching WAL and SHM files together in private offline storage. Test the upgrade on a separate isolated copy. Keep the existing register URL, origin and database path for the actual upgrade. Skip init. Opening the database adds monitoring and recovery tables and triggers. The client keeps its existing IndexedDB data. Never run two active copies.

Use foreground host for verification. Stop it before installing deploy/soledesk-relay.service under /etc/systemd/system. Match its paths, service account, mounts and PATH to your host. Run `systemd-analyze verify deploy/soledesk-relay.service`, then have the administrator reload systemd and start the unit. Confirm it can recover after a restart. Renew certificates before expiry and restart to reload them. Plain HTTP serve is for private loopback development only.

## Connect and monitor

- Verify HTTPS against the trusted hostname. GET /v1/ready should return 204 without a body. It only checks database readability. Monitor this endpoint and service logs independently. Configure external disk, certificate expiry, backup age and uptime alerts before any field test.
- On each Windows TEST computer set SOLEDESK_TEST_RELAY to the exact HTTPS origin with port if needed, without a path or trailing slash, **before first launch of this release**. For a web deployment allow that origin in connect-src. Do not clear profiles or bypass certificate errors.
- Pair all outlets using the shared folder first. Close shifts, finish baskets, sync and verify separate local backups and recovery keys. In Settings → Branches & Stores → Set up cloud copy each register ID. Record its shop, branch and physical device privately. Set SOLEDESK_MONITOR_ID to the main register ID only and restart the service. Run `node scripts/relay.mjs register REGISTER_ID` once per device. Give each ticket privately to the matching owner, who enters the relay URL, ticket and owner PIN. Keep the main register open for cross-branch delivery.
- On the main owner dashboard and in Branches & Stores check **Branch health** in Sri Lanka time. Only the designated register credential can fetch server-wide health. The UI also requires owner sign-in. Protect the main computer and its profile. The service sees routing IDs, revisions, timings, sizes, pause status and counts of held deliveries. Register records and route contents remain encrypted.
- Compare local revision, uploaded revision, last check-in, received documents and server archive separately. A branch can check in while locked or paused. After two minutes without contact, check power, signal and browser state. An idle unlocked register normally checks every 30 seconds. Failed cycles back off to about two minutes. Wake, reconnect and Sync now prompt a fresh check. A single part is limited to 64 MiB and the upload to 128 MiB. Very slow connections may time out. Keep originals and retry on a stable network.
- If an upload response is lost, check sync status and invoice history before taking any payment. Never repeat a sale to provoke synchronization. For held deliveries compare originals, correct at the source, then review the newer revision and approve only matching totals with the owner PIN.

## Backups and server recovery

The scheduler runs on startup if due and checks every minute. Defaults are a 60-minute interval and 168 verified generations per key. Allowed intervals are 5–1440 minutes and retention is 2–10000 files. Manual snapshots also count. Backups use SQLite online backup into private temporary storage. Each AES-256-GCM archive is authenticated and checked for database integrity and consistent sender revisions before publication and retention. A failed check leaves the previous verified copy. Inspect service errors, missing mounts, key permissions and disk space. After a crash inspect private .snapshot- or .verify- directories and .partial files with the service stopped. They are never recovery inputs. Preserve evidence privately.

```sh
node scripts/relay.mjs list
node scripts/relay.mjs backup
node scripts/relay.mjs verify /private/path/FILE.solearchive
```

Verify the independently stored copy regularly. Server verification cannot validate a shop's recovery key or sales totals. Rehearse an actual register restore. A server archive can miss every upload after its snapshot and any sale still offline. Keep earlier archive keys when rotating. Test a fresh archive with the new key before retiring the old key or volume.

1. Pause trading everywhere. Disconnect and isolate the old server and retain its complete disk. Save current local backups and record each register's latest revision, last invoice, payments, returns, drawer balance, pending transfers, sizes, colours, SKU stock and customer points. Compare with independent records. Check the device replacement history since the archive. Block lost devices from the network.
2. On a private recovery host use the corresponding archive key and verify the newest good copy. Restore only into a **nonexistent** directory. Use the same host name and trusted TLS when reconnecting clients. Do not point traffic at staging.

```sh
node scripts/relay.mjs restore /private/path/FILE.solearchive /var/lib/soledesk-test/recovery-01
export SOLEDESK_RELAY_DB=/var/lib/soledesk-test/recovery-01/relay.sqlite
node scripts/relay.mjs list
```

3. The staged database rejects service and ticket issuance. All prior credentials and pending tickets are disabled. Check IDs, revisions and UTC upload times. If an ID is missing, a register was replaced after the snapshot, or copies diverge, **stop**. Preserve both copies, find a more recent archive and reconcile with the owner. Never use an older snapshot to erase a newer profile.
4. Once the old server is fenced and the review is complete, update the service environment to this new database and a fresh archive directory. Preserve pre-incident archives separately. Align the systemd write paths and mounts. With that environment loaded, run `node scripts/relay.mjs release OLD-SERVER-ISOLATED` and start just the recovered service.
5. For an intact original register with a local revision at least as new as the recovered one, run `node scripts/relay.mjs reconnect REGISTER_ID`. On that register choose Sync now, then **Reconnect after server recovery** with the ticket and owner PIN. It retains local documents and stages a fresh credential. Repeat for each register. An older peer can trigger a warning until it also uploads. Check again across all branches.
6. For a lost device with a confirmed server upload use `node scripts/relay.mjs replace REGISTER_ID` instead. This immediately invalidates its access. A disconnected computer cannot learn this until it connects. On an empty replacement choose Recover an existing shop → Cloud backup. Supply the ticket and that register's recovery key. Check the preview, create a new owner PIN and restore. Resume interrupted activation only in the same profile. Check licensing, staff, payment settings and recovery keys. Keep the old device out of service.
7. Verify delivery in both directions, reconcile LKR totals, invoice sequence, stock per size and colour, loyalty and held deliveries. Confirm fresh local and off-host backups before trading. If any check fails, isolate the new relay and preserve all versions. Never switch back to a stale writer.

## Field acceptance still required

Use two isolated physical Windows TEST computers. Rehearse an offline LKR sale, sleep during split tender, resume on weak Wi-Fi, a controlled abrupt stop on disposable equipment, server outage, backup recovery and lost-device replacement. Compare printed receipts, payment references, physical pairs and owner totals after every step. Record timings and discrepancies. Simulation cannot certify physical power-loss behaviour or public hosting.
