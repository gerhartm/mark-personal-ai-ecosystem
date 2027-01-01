# Infrastructure Operations Ledger

This is an append-only operational record. Newest entries go at the bottom. Never rewrite a completed historical entry; add a corrective entry instead.

## Entry template

```markdown
## YYYY-MM-DD HH:MM UTC — Short action name

- Operator:
- Status: pending | completed | rolled back | failed
- Purpose:
- Scope:
- Before state:
- Actions and commands:
- Files/services/ports/data affected:
- Verification:
- Rollback:
- Follow-up:
- Secrets handling: no secret values recorded
```

## 2026-07-31 09:14–09:19 UTC — Ubuntu provisioning and secure SSH bootstrap

- Operator: Darshan with Codex-assisted verification
- Status: completed
- Purpose: replace the empty provider image and establish recoverable key-based administration.
- Scope: netcup RS 2000 G12 operating system and SSH access.
- Before state: new server with default Debian installation.
- Actions and commands: installed Ubuntu 24.04.4 UEFI AMD64 Minimal from netcup SCP; retained provider hostname; generated a dedicated Ed25519 key; appended the public key to root's authorized keys; verified a second key-based connection.
- Files/services/ports/data affected: primary disk reimaged; `/root/.ssh/authorized_keys`; local `~/.ssh/mark_netcup_v2`, `.pub`, and `~/.ssh/config`; SSH port 22.
- Verification: Ubuntu login succeeded; dedicated key connection succeeded.
- Rollback: provider console or reimage; key can be removed from `authorized_keys` only after another working recovery key exists.
- Follow-up: none for bootstrap.
- Secrets handling: root password and private key values were not recorded.

## 2026-07-31 09:19–09:22 UTC — Base hardening

- Operator: Codex under Darshan's authorization
- Status: completed
- Purpose: establish a secure, repeatable host baseline before installing applications.
- Scope: OS updates, UTC, swap, SSH, automatic security updates, trim timer, and UFW.
- Before state: no swap; password SSH enabled; X11 and agent forwarding enabled; UFW inactive.
- Actions and commands: updated apt metadata; confirmed no pending upgrades; created 8 GiB swap; set UTC; added sysctl settings; disabled SSH password, keyboard-interactive, X11, and agent forwarding; limited authentication attempts; enabled unattended upgrades, fstrim, and UFW rules.
- Files/services/ports/data affected: `/swapfile`, `/etc/fstab`, `/etc/sysctl.d/99-mark-v2.conf`, `/etc/ssh/sshd_config.d/99-mark-v2-hardening.conf`, `/etc/apt/apt.conf.d/20auto-upgrades`, SSH service, UFW.
- Verification: fresh key login succeeded after SSH reload; timezone UTC; swap active; UFW active; no failed systemd units.
- Rollback: documented in `BUILD-LOG.md` and `RUNBOOK.md`.
- Follow-up: add netcup provider firewall before production.
- Secrets handling: no secret values recorded.

## 2026-07-31 09:22–09:23 UTC — Coolify installation

- Operator: Codex under Darshan's authorization
- Status: completed, then intentionally paused
- Purpose: establish the self-hosted deployment control plane.
- Scope: Docker Engine, Docker Compose, Coolify 4.1.2 and supporting containers.
- Before state: fresh secured Ubuntu host with no Docker.
- Actions and commands: downloaded the official Coolify installer; recorded its SHA-256; ran the installer; validated container health and the HTTP setup redirect.
- Files/services/ports/data affected: Docker packages and daemon; `/data/coolify/`; `/root/coolify-install.sh`; installer logs; TCP 80, 443, 8000, 6001, and 6002 while running.
- Verification: all Coolify containers healthy; HTTP redirected to root-user setup; no failed systemd units.
- Rollback: pause commands in `RUNBOOK.md`; uninstall was not performed.
- Follow-up: create initial root administrator only after ownership and credential storage are confirmed.
- Secrets handling: generated Coolify `.env` values were not displayed or exported.

## 2026-07-31 09:27–09:30 UTC — Secure pause before administrator creation

- Operator: Codex following Darshan's instruction
- Status: completed
- Purpose: prevent public exposure of an unclaimed Coolify registration page while documentation is prepared.
- Scope: Coolify source stack, proxy stack, and sentinel container.
- Before state: Coolify registration page publicly reachable on TCP 8000; no root administrator existed.
- Actions and commands: stopped both Docker Compose stacks and the standalone sentinel container without deleting containers, volumes, configuration, databases, or environment files.
- Files/services/ports/data affected: runtime state only; no persistent data removed.
- Verification: zero running Docker containers; public TCP 8000 unreachable; only SSH and local DNS listeners remain.
- Rollback: resume commands in `RUNBOOK.md`.
- Follow-up: obtain explicit approval before creating the initial administrator.
- Secrets handling: no administrator password was generated or stored.

## 2026-07-31 09:30–09:37 UTC — Infrastructure documentation and recovery mirror

- Operator: Codex following Darshan's documentation requirement
- Status: completed
- Purpose: ensure every completed change, verification, rollback, limitation, and pending action is recoverable without relying on chat history.
- Scope: local infrastructure documentation and a non-secret server-side mirror.
- Before state: server configuration and logs existed, but there was no unified build log or recovery runbook.
- Actions and commands: created the infrastructure README, build log, operations runbook, append-only operations ledger, and redacted state snapshot; scanned the files for secret-like patterns; validated stopped Compose definitions; copied the documentation to `/root/mark-v2-docs/`; compared SHA-256 hashes between local and remote copies.
- Files/services/ports/data affected: local `docs/infrastructure/` and remote `/root/mark-v2-docs/`; no runtime services or client data changed.
- Verification: all documentation files are non-empty; secret-pattern scan returned no findings; all five local/remote Markdown hashes matched.
- Rollback: the mirror can be regenerated from the authoritative local copy; historical ledger entries should not be deleted.
- Follow-up: append an entry for every future infrastructure change and refresh the verified mirror.
- Secrets handling: only non-secret operational metadata was documented.

## 2026-07-31 09:43 UTC — Credential audit and Coolify environment permission hardening

- Operator: Codex following Darshan's credential-accounting request
- Status: completed
- Purpose: identify every credential class created during provisioning without exposing values, and reduce read access to Coolify's generated secret environment.
- Scope: netcup ownership credentials, Ubuntu root password status, operator and Coolify SSH keys, Coolify internal environment variables, and credentials not yet created or migrated.
- Before state: credential classes were described across the build log, but no unified register existed; `/data/coolify/source/.env` had mode `0644`.
- Actions and commands: created `CREDENTIAL-REGISTER.md`; audited only credential names, fingerprints, ownership, permissions, and set/empty state; changed only `/data/coolify/source/.env` to mode `0600`; validated the stopped Compose definition; refreshed the server-side documentation mirror.
- Files/services/ports/data affected: local and mirrored documentation plus file permissions on `/data/coolify/source/.env`; no secret values, running services, ports, or client data will change.
- Verification: environment mode is `0600 root:root`; Compose configuration validates; both expected authorized-key fingerprints match; Coolify administrator fields remain empty; zero containers are running; documentation secret-pattern scan is clean; local and mirrored documentation hashes match.
- Rollback: restore mode `0644` only if a verified runtime requirement demands it; no such requirement is expected for root-managed Compose.
- Follow-up: Mark should rotate the netcup panel password, enable 2FA, store or rotate the root recovery password, and approve a secure off-server Coolify-secret backup before production.
- Secrets handling: no credential values will be read into output or documentation.

## 2026-07-31 10:00–10:13 UTC — Client-folder consolidation and credential custody

- Operator: Codex following Darshan's explicit restructure approval
- Status: completed
- Purpose: make the Mark Gerhart client folder the single local source of truth and preserve both old- and new-VPS credentials in owner-only storage.
- Scope: local project files, external Mark audit/source files, Codex attachments, SSH keypairs, Coolify secret backup, documentation paths, and reversible quarantine.
- Before state: project artifacts were divided between `GERHART`, `PDF's`, `_source`, LVLUP working directories, Codex attachments, and `~/.ssh`; only the old VPS had a raw master credential record.
- Actions and commands: captured pre-move hashes; reverified all 1,396 legacy-export checksums; created the canonical numbered folder structure; relocated authoritative source, deliverable, evidence, tools, and credential material; copied app-managed conversation/transcript attachments; moved duplicate/generated content into dated quarantine; relocated both Mark SSH keypairs; updated the netcup SSH alias; securely copied Coolify's internal environment into the new-VPS credential directory; created the V2 master credential record; updated tool and documentation paths.
- Files/services/ports/data affected: local Mark client folder, local `~/.ssh/config`, Mark-specific SSH key files, and a read-only copy operation from `/data/coolify/source/.env`; no server application, port, container, database, or client dataset was changed.
- Verification: netcup key-only SSH succeeded from the relocated key; zero containers remain running; both credential masters are mode `0600`; the final deliverables retain their pre-move hashes; the legacy export checksum manifest passes from its new parent location.
- Rollback: authoritative relocations are documented in `docs/migration/RESTRUCTURE-EXECUTION-LOG.md`; generated and duplicate material remains under `_quarantine/2026-07-31/`; pre-move hashes are retained in private migration storage.
- Follow-up: create the Coolify administrator under Mark's ownership, complete missing provider/recovery entries, and delete quarantine only after explicit approval.
- Secrets handling: raw values exist only under the client folder's ignored `.secrets/` tree; no raw value was printed or added to normal documentation.

## 2026-07-31 10:34 UTC — Coolify administrator bootstrap

- Operator: Codex under Darshan's explicit authorization
- Status: in progress
- Purpose: resume the verified Coolify installation and establish the first client-owned administrator.
- Scope: existing Coolify containers, initial administrator record, V2 master credential record, and login verification.
- Before state: Coolify is installed with persistent state intact but all containers are stopped; no administrator exists; public setup page is offline.
- Authorized owner identity: Mark-controlled account using `gerhartmark@gmail.com`.
- Planned actions: resume the existing Coolify source, proxy, and sentinel containers; generate a unique temporary administrator password; create the administrator; verify login in a fresh session; store the credential only in the ignored owner-only master credential file; notify Darshan for later rotation.
- Files/services/ports/data affected: Docker runtime state, Coolify database administrator record, `.secrets/credentials/new-vps/ALL-CREDENTIALS.txt`, and the non-secret infrastructure documentation mirror.
- Rollback: if bootstrap fails before account creation, stop the containers using the documented pause procedure; if an unexpected administrator exists, stop without attempting a reset.
- Secrets handling: the generated password must remain in the private credential record and the authorized project conversation; it must not enter Git, ordinary documentation, shell history, or server logs.

## 2026-07-31 10:42 UTC — Coolify administrator bootstrap completed

- Operator: Codex under Darshan's explicit authorization
- Status: completed
- Purpose: close the initial Coolify ownership and registration-security checkpoint.
- Scope: existing Coolify runtime, root administrator, root-team ownership, registration state, private credential record, and redacted documentation.
- Before state: all Coolify containers stopped; no administrator; registration bootstrap route unclaimed.
- Actions and commands: resumed the existing Compose source and proxy stacks and sentinel container; observed the configured image refresh; generated a unique temporary credential; stored it in the ignored mode-`0600` V2 credential master; invoked Coolify's validated `RootUserSeeder`; verified application/database state and HTTP redirects without disclosing the credential.
- Files/services/ports/data affected: Coolify image advanced from `4.1.2` to `4.2.0`; six Coolify containers running; one root user and root-team membership created in Coolify PostgreSQL; instance registration disabled; private credential master updated.
- Verification: approved email present; password hash matches; team ID `0` role is `owner`; registration disabled; `/register` redirects to `/login`; all six containers healthy; zero failed systemd units.
- Rollback/recovery: runtime can be safely paused with the documented Compose stop procedure; do not delete the root user as a routine rollback. Use Coolify's official root password/email commands for credential recovery.
- Follow-up: configure a Mark-controlled domain and HTTPS, verify interactive login over TLS, rotate the temporary administrator password, add the netcup provider firewall, and close temporary direct ports.
- Secrets handling: plaintext password exists only in the private credential master and the authorized project conversation; it was not persisted in Coolify's `.env`, ordinary documentation, Git, or logs.

## 2026-07-31 10:44 UTC — Post-bootstrap documentation mirror verified

- Operator: Codex under Darshan's documentation requirement
- Status: completed
- Purpose: preserve the administrator-bootstrap record independently on the server without copying secrets.
- Scope: seven non-secret Markdown files under the local infrastructure directory and `/root/mark-v2-docs/`.
- Actions and commands: scanned the active non-secret tree for the generated password and common private-key/API-key patterns; copied the updated infrastructure documents and new redacted state snapshot to the server mirror; calculated SHA-256 hashes locally and remotely.
- Verification: secret scan passed; the owner-only credential master remains mode `0600`; all seven local and mirrored Markdown hashes match exactly.
- Rollback/recovery: the remote mirror may be regenerated from the authoritative local project copy at any time.
- Follow-up: refresh and reverify the mirror after the domain, HTTPS, firewall, or application-deployment checkpoints.
- Secrets handling: no raw password, private key, API key, token, cookie, or `.env` content exists in the mirrored documentation.

## 2026-07-31 11:00 UTC — Domain hardening parked; Milestone 2 opened

- Operator: Codex under Darshan's explicit direction
- Status: completed decision checkpoint
- Purpose: continue useful implementation while Mark selects the Personal AI Ecosystem domain.
- Parked work: Coolify domain, HTTPS, interactive login over TLS, temporary-password rotation, netcup provider firewall, and closure of public TCP `8000`, `6001`, and `6002`.
- Interim access rule: use the SSH tunnel for Coolify; do not submit credentials to the raw public HTTP endpoint; do not expose a new public application endpoint.
- Active scope: internally stage and validate one Hermes central brain, then connect the official self-hosted OpenViking memory provider with no duplicated Hermes capability.
- Verification boundary: the parked controls remain required before production/public acceptance even if internal application staging succeeds.
- Secrets handling: no credential value changed or moved during this decision checkpoint.

## 2026-07-31 11:08 UTC — Hermes v0.19.1 internal deployment preparation

- Operator: Codex under Darshan's instruction to continue to Milestone 2
- Status: pending
- Purpose: freeze and stage the first Hermes central-brain deployment without exposing a new public endpoint.
- Scope: official Hermes Docker image, one Coolify user-defined service, one persistent data volume, loopback-only dashboard access, runtime dashboard credentials, resource limits, and rollback documentation.
- Before state: Coolify 4.2.0 and its six platform containers are healthy; approximately 14 GiB RAM and 468 GiB disk are available; no Hermes or OpenViking container, data, credential, or public endpoint exists on the new VPS.
- Planned actions: pin Hermes release `v0.19.1` using official image tag `v2026.7.30` and its Linux AMD64 digest; create the Coolify project/service; generate unique dashboard credentials into approved secret stores; deploy internally; enable unattended loop-guard hard stops; verify image identity, runtime health, authentication, loopback-only listeners, restart persistence, and logs.
- Files/services/ports/data affected: local `02-Project-Workspace/deploy/hermes/`; Coolify project and service metadata; one Hermes container; one persistent `/opt/data` volume; server-loopback TCP `9119`; private V2 credential master. TCP `8642` and all public application routes remain closed.
- Rollback: stop the Hermes service without deleting its volume; remove the service only after preserving or intentionally discarding `/opt/data`; never start two gateways against the same volume.
- Follow-up: connect an approved model provider, then deploy and connect OpenViking separately only after the Hermes-native baseline passes.
- Secrets handling: dashboard password and session secret will be generated directly into approved private storage and will not enter normal documentation, Git, command output, or Obsidian memory.

## 2026-07-31 11:16 UTC — Temporary Coolify API bootstrap authorization

- Operator: Codex under Darshan's continuing Milestone 2 authorization
- Status: pending
- Purpose: use Coolify's official API to create and deploy the Hermes service while the HTTPS dashboard login remains parked.
- Scope: one seven-day, team-scoped Coolify access token with `read`, `write`, and `deploy` permissions; temporary API enablement; project, environment, service, and runtime-environment creation.
- Before state: Coolify API access is disabled; no API token, project, environment, or Hermes service exists.
- Planned actions: create the least-privilege token inside Coolify without printing it; store it temporarily on the server with mode `0600`; enable the API; make loopback API calls only; deploy and verify Hermes; revoke the token, delete the temporary token file, and disable the API again.
- Files/services/ports/data affected: Coolify token and project metadata; Coolify API state; no additional public listener because API calls target `127.0.0.1:8000`.
- Rollback: revoke the temporary token and disable API access; delete an empty or failed project/service only after confirming no persistent data is attached.
- Secrets handling: the temporary token remains server-local and is destroyed after use; it is not copied into the project credential master because it is intentionally non-recoverable and short-lived.

## 2026-07-31 11:18–11:35 UTC — Hermes service created and deployed

- Operator: Codex under Darshan's continuing Milestone 2 authorization
- Status: completed
- Purpose: establish the first private Hermes central-brain baseline on the new VPS.
- Scope: Coolify project/environment/service metadata, official Hermes image, dashboard authentication, persistent volume, resource envelope, and loopback exposure.
- Before state: no Hermes project, service, container, volume, credential, or application listener existed.
- Actions and commands: created Coolify project `Mark Personal AI Ecosystem` and production environment; generated owner credentials into the private V2 master; created the user-defined `Hermes Central Brain` service; set encrypted environment variables; deployed the frozen Compose definition.
- API recovery detail: the first service-description request was rejected because Coolify disallowed a semicolon and created no object; a later upload pipe stalled before object creation and was interrupted only after database verification; the successful retry used a mode-`0600` staged request file.
- Files/services/ports/data affected: project UUID `wldhdj3wjm2zacaf3317u0w4`; environment UUID `9sd4ykxw1k8bsmzfzbr8lgoj`; service UUID `27am3wgv7vkohkenprml4s3p`; container `hermes-27am3wgv7vkohkenprml4s3p`; volume `27am3wgv7vkohkenprml4s3p_hermes-data`; server-loopback TCP `9119`; private credential master.
- Verification: Hermes reported version `0.19.1`; running Linux AMD64 image matched `sha256:5316c2c2534c49f5e1b1691e1a2115f1230d900033c3b35d1c8fc2e47352b26d`; limits were 2 vCPU and 4 GiB; unauthenticated dashboard redirected to login; valid credential login and `/api/auth/me` succeeded; the public address could not reach `9119`; TCP `8642` was not listening.
- Rollback/recovery: stop the service in Coolify without deleting the named volume; preserve `/opt/data` before any service deletion or image rollback; never run two gateways against the same volume.
- Follow-up: connect an approved model provider, then deploy OpenViking separately.
- Secrets handling: raw dashboard password and signing secret exist only in approved private stores and were never added to normal documentation or source.

## 2026-07-31 11:35–11:42 UTC — Hermes migration and restart acceptance

- Operator: Codex under Darshan's documentation and verification requirement
- Status: completed
- Purpose: make the provider-free Hermes baseline safe for unattended operation and prove persistence.
- Before state: Hermes running with the official default configuration at raw schema version `0`.
- Actions and commands: created `/opt/data/config.yaml.pre-migrate-20260731T1138Z`; enabled exact-failure and idempotent-no-progress hard stops at five repetitions; ran `hermes config migrate`; restricted config files to `0600`; wrote a non-secret persistence probe; restarted the container; repeated gateway, config, listener, authentication, volume, and resource checks; removed the probe.
- Recovery detail: the first probe command referenced unavailable `su-exec`, so no restart occurred; the probe was recreated with root ownership adjustment and the acceptance sequence was repeated successfully.
- Files/services/ports/data affected: `/opt/data/config.yaml`, its pre-migration backup, the transient removed probe, Hermes container process, and the existing authenticated dashboard session.
- Verification: schema version `33` passed `hermes config check`; gateway returned under supervision; config, permissions, hard-stop values, volume data, and authenticated session survived; only loopback `9119` listened; resource limits remained active.
- Known diagnostic: the direct Docker restart left a recent-history warning that the recorded pre-restart process was gone; the current gateway and dashboard were independently verified healthy.
- Rollback/recovery: restore the pre-migration config only if the current release rejects version `33`; preserve a copy first and use Coolify to restart once, then rerun all acceptance checks.
- Secrets handling: no secret value was added to command output or documentation.

## 2026-07-31 11:42 UTC — Coolify API bootstrap cleanup

- Operator: Codex under Darshan's security requirement
- Status: completed
- Purpose: remove the temporary automation path immediately after successful deployment.
- Scope: Coolify API enablement, temporary bootstrap token, staged payloads/responses/cookies, and acceptance probe.
- Actions and commands: revoked the `codex-hermes-bootstrap` token; disabled the Coolify API; removed explicit temporary server/container files; removed the persistence probe after verification.
- Verification: Coolify reported API disabled and zero matching bootstrap tokens; the Hermes service continued running; no targeted bootstrap artifact remained.
- Rollback/recovery: create a newly scoped, short-lived token only for a separately documented future automation task; never restore the revoked token.
- Follow-up: refresh the non-secret server documentation mirror and retain normal UI/tunnel administration.
- Secrets handling: no temporary token or cookie was retained in any credential file.

## 2026-07-31 11:46 UTC — Hermes documentation and recovery mirror finalized

- Operator: Codex under Darshan's documentation requirement
- Status: completed
- Purpose: make the completed Hermes baseline reproducible without copying any credential value.
- Scope: local infrastructure documents, frozen Hermes Compose/README, redacted state snapshot, and `/root/mark-v2-docs/` on the new VPS.
- Actions and commands: updated the runbook, credential register, build log, operations ledger, deployment record, and redacted snapshot; validated Compose using dummy values; scanned the non-secret tree for exact generated secrets and common credential patterns; streamed files over key-authenticated SSH using `tar` because the server has no `rsync`; compared local and remote SHA-256 manifests.
- Files/services/ports/data affected: non-secret Markdown/YAML files only; no application container, credential, listener, or client data changed.
- Verification: exact password/signing-secret scan returned no match; generic secret scan returned no match; all local and mirrored file hashes matched; master credential and operator key remained mode `0600`.
- Rollback/recovery: the server mirror is non-authoritative and may be regenerated from the local client folder; application recovery follows `RUNBOOK.md` and the persistent `/opt/data` volume.
- Follow-up: select the approved model-provider authentication method, then prepare the separate OpenViking service.
- Secrets handling: the mirror contains no raw password, token, API key, signing secret, private key, cookie, or environment file.

## 2026-07-31 12:16 UTC — Mark-owned OpenAI Codex OAuth connection

- Operator: Codex under Darshan's instruction to continue with the next smaller build step
- Status: pending user authorization
- Purpose: connect the provider-free Hermes baseline to Mark's eligible ChatGPT/Codex subscription without adding Codex CLI, an API key, or a redundant model proxy.
- Scope: Hermes-native `openai-codex` provider, one Mark-owned OAuth credential in the persistent Hermes credential pool, model selection, and a minimal non-destructive inference smoke test.
- Before state: `hermes auth status openai-codex` reports logged out; no model-provider credential is stored; Hermes gateway and dashboard are healthy.
- Planned actions: start Hermes' native OpenAI device-code flow; have Mark authorize through OpenAI's browser page; confirm the credential is stored under `/opt/data`; select an eligible Codex model; run one short response test; restart and confirm credential/provider persistence without printing tokens.
- Files/services/ports/data affected: the existing Hermes persistent volume and provider configuration only; no new container, public listener, API key, Telegram integration, or legacy data.
- Rollback/recovery: `hermes auth remove openai-codex 1` or `hermes auth logout openai-codex`, followed by provider-status verification; do not delete the Hermes volume.
- Secrets handling: OAuth access and refresh tokens must remain only inside Hermes' persistent credential store and must never enter documentation, chat, logs, or the client credential text file.

## 2026-07-31 12:20 UTC — Provider path changed from OAuth to OpenAI API key

- Operator: Codex under Darshan's explicit correction that Mark has no ChatGPT account and the preserved API key should be used
- Status: in progress
- Purpose: use the already-approved Mark-owned OpenAI Platform credential instead of an unavailable ChatGPT subscription login.
- Before state: the OpenAI device-code flow was waiting for authorization; no OAuth credential had been stored.
- Actions and checks: cancelled the device-code process with Ctrl+C; verified `openai-codex` remains logged out; selected the normalized old-VPS `OPENAI_API_KEY` source rather than transcript/archive copies; confirmed the canonical environment copies match; validated the key with `GET /v1/models`, which returned HTTP 200; confirmed the account lists GPT-5.6 Sol, Terra, and Luna.
- Planned continuation: add one `openai-api` credential to Hermes' native credential pool using secret stdin; set the initial model by role; run a minimal paid inference smoke test; verify persistence after restart without exposing the key.
- Files/services/ports/data affected: Hermes persistent credential/config storage only; no new service, public listener, OAuth token, or copied raw credential file.
- Cost boundary: the model-list validation was non-generative; the following smoke test will make one minimal API request and may incur a small normal OpenAI API charge.
- Rollback/recovery: remove the new `openai-api` pool entry and restore the provider-free config; the preserved old-VPS credential source remains unchanged.
- Secrets handling: the API key will be read from the owner-only normalized credential file and passed over stdin; it must not appear in arguments, process lists, output, documentation, or Obsidian.

## 2026-07-31 12:30 UTC — OpenAI API provider connection completed

- Operator: Codex under Darshan's explicit API-key authorization
- Status: completed
- Purpose: give Hermes a verified primary reasoning model using its native provider path and the approved existing credential.
- Actions and commands: added one `openai-api` pool entry through secret stdin; backed up the previous config; selected `openai-api`, `gpt-5.6-sol`, and the official OpenAI base URL; ran config validation; performed one exact-response inference; removed temporary usage/output files; restarted the container; repeated provider, model, permission, gateway, dashboard, listener, and host checks.
- Files/services/ports/data affected: `/opt/data/auth.json` mode `0600`; `/opt/data/config.yaml`; `/opt/data/config.yaml.pre-openai-api-20260731T1225Z`; existing Hermes container process. No new container, public listener, Compose secret, Coolify environment value, Telegram credential, or legacy dataset.
- Verification: OpenAI model listing returned HTTP 200; GPT-5.6 Sol/Terra/Luna were listed; Hermes returned exactly `HERMES_OPENAI_SMOKE_OK` through `gpt-5.6-sol`; one API credential is active; restart preserved credential/config; dashboard returned its login redirect on `127.0.0.1:9119`; TCP `8642` remained closed; zero systemd units failed.
- Cost/efficiency observation: the smoke request used 14,414 input and 12 output tokens because the full Hermes baseline context was loaded; do not use Sol indiscriminately for high-volume ingestion without role-based measurement and routing.
- Rollback/recovery: remove the `mark-openai-api` credential, restore `/opt/data/config.yaml.pre-openai-api-20260731T1225Z`, restart once, and verify the provider-free baseline. Rotate the migrated key before production cutover.
- Secrets handling: raw key remains confined to approved owner-only credential sources and Hermes' `0600` auth store; it is absent from output, docs, Compose, environment, and mirror files.

## 2026-07-31 12:33 UTC — OpenAI provider documentation mirror verified

- Operator: Codex under Darshan's documentation requirement
- Status: completed
- Purpose: preserve the redacted provider configuration, validation, rollback, and rotation record on the VPS.
- Actions and checks: scanned the updated non-secret tree for the exact OpenAI key, dashboard password, signing secret, and common key patterns; confirmed the key is absent from the container definition and recent logs; validated Compose with dummy values; streamed the updated docs/deployment files to `/root/mark-v2-docs/`; compared SHA-256 manifests.
- Verification: all secret scans passed; the new-VPS master remained mode `0600`; all local and remote non-secret file hashes matched.
- Rollback/recovery: regenerate the non-authoritative server mirror from the local client folder; provider rollback remains documented separately.
- Secrets handling: no raw credential was copied to the documentation mirror.

## 2026-07-31 13:28 UTC — Darshan Cloudflare member access bootstrap

- Operator: Codex under Darshan's instruction to connect his invited Cloudflare member account.
- Status: pending browser authorization
- Purpose: replace operational dependence on the preserved legacy-VPS account certificate with an auditable login belonging to Darshan's invited Cloudflare member identity.
- Scope: Darshan's local workstation only; Cloudflare account membership, `forkedbrain.fyi`, DNS records, tunnels, and the new VPS remain unchanged.
- Before state: Darshan reports that Mark granted him complete Cloudflare account access; no local `cloudflared` account certificate or Wrangler OAuth configuration existed.
- Actions and commands: attempted a read-only dashboard verification, which the Codex in-app browser blocked because its admin-enforced security policy could not be verified; installed official Homebrew `cloudflared` version `2026.7.3`; started `cloudflared tunnel login` and opened Cloudflare's one-time authorization page.
- Files/services/ports/data affected: Homebrew installation under `/opt/homebrew/Cellar/cloudflared/2026.7.3`; no Cloudflare object, DNS record, tunnel route, local project file, server service, or public listener changed.
- Verification: `cloudflared` installation completed; authorization remains incomplete until Darshan selects `forkedbrain.fyi` and approves the browser prompt, after which the issued account certificate must be validated without displaying its contents.
- Rollback/recovery: cancel the pending login process; after authorization, revoke the related Cloudflare Tunnel API token from Darshan's Cloudflare profile and securely delete the local certificate if workstation management is no longer required.
- Follow-up: complete browser authorization, verify account/zone/tunnel visibility read-only, register only the credential class and fingerprint/permissions, then plan the V2 hostname and tunnel without altering the legacy route.
- Secrets handling: the one-time authorization URL and any eventual certificate value are excluded from project documentation and chat output.

## 2026-07-31 14:35 UTC — Darshan Cloudflare member access verified

- Operator: Codex under Darshan's authorization.
- Status: completed
- Purpose: confirm that Darshan's own invited identity can manage Mark's Cloudflare tunnels without reusing the legacy VPS certificate.
- Actions and commands: completed Cloudflare's one-time browser authorization for `forkedbrain.fyi`; restricted the local account certificate to mode `0600`; queried the tunnel inventory read-only; recorded only the certificate file fingerprint and location in approved credential records.
- Files/services/ports/data affected: `~/.cloudflared/cert.pem`, the private V2 credential master, and redacted infrastructure documentation. No Cloudflare DNS record, tunnel route, zone setting, old-VPS connector, new-VPS service, or public listener changed.
- Verification: `cloudflared` `2026.7.3` authenticated successfully; the account returned active tunnel `crypto-intel` with UUID `68e4f425-54d3-475b-8773-cdea15f98f9c`; the certificate file is owned by Darshan and mode `0600`.
- Rollback/recovery: revoke the Cloudflare Tunnel API token issued to Darshan from his Cloudflare profile, then securely delete `~/.cloudflared/cert.pem`; this does not delete the tunnel or its routes.
- Follow-up: choose the V2 public hostname, create a separate V2 tunnel/route, verify TLS and authentication, then retire the legacy route only after acceptance.
- Secrets handling: the raw certificate and authorization URL were not copied into documentation, chat, the client folder, or the VPS.

## 2026-07-31 14:40 UTC — Legacy hostname protection and V2 domain plan

- Operator: Codex following Darshan's explicit domain-change gate.
- Status: plan only; no Cloudflare mutation authorized
- Purpose: continue V2 infrastructure work without affecting the live Crypto Intelligence system on the old VPS.
- Protected production state: `intel.forkedbrain.fyi`, the existing `crypto-intel` tunnel, its DNS/public-hostname route, and its old-VPS connector.
- Proposed isolated V2 state: a separate new-VPS tunnel; `brain.forkedbrain.fyi` for the authenticated Hermes interface; `manage.forkedbrain.fyi` for Coolify behind Cloudflare Access; OpenViking reachable only on the internal service network with no public hostname.
- Verification boundary: inspect conflicts before creation; verify each new hostname and Access boundary externally; confirm `intel.forkedbrain.fyi` remains healthy before and after every V2 change.
- Rollback: remove only the newly created V2 hostname records and V2 tunnel; the protected legacy record and tunnel must remain untouched.
- Follow-up: present the exact execution plan to Darshan and wait for explicit approval before making any Cloudflare change.
- Secrets handling: no credential or authorization material changed.

## 2026-07-31 14:52–14:58 UTC — Isolated V2 Cloudflare tunnel and approved hostnames

- Operator: Codex following Darshan's explicit approval of the presented hostname plan.
- Status: completed
- Purpose: publish the new Hermes and Coolify interfaces without affecting the live Crypto Intelligence hostname.
- Before state: `intel.forkedbrain.fyi` returned HTTP 200 through `crypto-intel`; `brain.forkedbrain.fyi` and `manage.forkedbrain.fyi` returned NXDOMAIN; no Cloudflare service or tunnel credential existed on the new VPS.
- Actions and commands: created locally managed tunnel `mark-personal-ai-v2`; generated a tunnel-specific credential directly into owner-only storage; installed signed `cloudflared` `2026.7.3` on Ubuntu Noble; transferred only the tunnel-specific credential; validated ordered ingress rules; installed and started the systemd service; created CNAME tunnel routes for only `brain` and `manage`.
- Files/services/ports/data affected: local ignored tunnel credential; `/etc/cloudflared/config.yml`; `/etc/cloudflared/<V2-tunnel-UUID>.json`; signed apt repository metadata; `cloudflared.service`; two new Cloudflare DNS routes.
- Verification: service enabled and active; four QUIC connections registered; public HTTPS for `brain` and `manage` returned their respective authentication redirects; `intel` remained HTTP 200; both old and V2 tunnels remained connected.
- Rollback/recovery: stop the V2 service first; remove only the two V2 DNS routes and V2 tunnel if explicitly authorized; never edit the legacy hostname or tunnel during rollback.
- Follow-up: configure Cloudflare Access for `manage`; obtain separate approval before adding the Coolify realtime support hostname.
- Secrets handling: the account certificate stayed workstation-only; the tunnel credential is mode `0600` locally and on the VPS and was never printed or copied into ordinary documentation.

## 2026-07-31 14:58–15:05 UTC — Coolify direct-port isolation and merge recovery

- Operator: Codex under the approved tunnel hardening scope.
- Status: completed after one recovered validation failure
- Purpose: prevent Docker's published ports from bypassing UFW now that Cloudflare Tunnel provides the administrative path.
- Before state: UFW allow rules for `8000`, `6001`, and `6002` were removed, but external connection tests still succeeded because Docker's forwarding rules bypassed the host firewall.
- Actions and commands: created Coolify's persistent official `docker-compose.custom.yml`; the first ordinary Compose merge appended loopback mappings and Docker rejected the duplicate bind before either replacement container started; updated the override to use Compose `!override`; validated the exact merged port objects; recreated only Coolify and realtime containers; rechecked health, listeners, direct access, and tunnel URLs.
- Files/services/ports/data affected: `/data/coolify/source/docker-compose.custom.yml`; Coolify and realtime container runtime instances; no database, volume, user, Hermes container, Cloudflare route, or client data changed.
- Verification: Coolify and realtime returned healthy; mappings are exclusively `127.0.0.1:8000`, `127.0.0.1:6001`, and `127.0.0.1:6002`; Hermes remains on `127.0.0.1:9119`; direct public-IP port `8000` timed out; `brain` and `manage` continued returning HTTPS authentication redirects; `intel` remained HTTP 200.
- Rollback/recovery: keep the custom file because Coolify upgrades preserve it; to roll back, restore the prior public mappings only after another protected path is verified and explicitly authorized.
- Follow-up: do not consider `manage` production-hardened until Cloudflare Access is configured; do not add the realtime hostname without approval.
- Secrets handling: no credential value changed or entered logs or documentation.

## 2026-07-31 15:10 UTC — Cloudflare V2 documentation mirror verified

- Operator: Codex under Darshan's documentation requirement.
- Status: completed
- Purpose: preserve the tunnel, DNS, port-isolation, recovery, and pending-boundary record independently on the new VPS.
- Actions and checks: updated the private credential master by reference only; created frozen Cloudflare and Coolify deployment files; updated the redacted register, runbook, current-state README, operations ledger, and acceptance snapshot; scanned the ordinary documentation tree for common raw-secret patterns; copied only non-secret documentation/configuration to `/root/mark-v2-docs/`; compared normalized local/server SHA-256 manifests.
- Verification: ten selected authoritative files matched exactly; the tunnel credential copies separately matched exactly and remained mode `0600`; no raw account certificate, tunnel credential, API key, password, token, or environment file entered the documentation mirror.
- Rollback/recovery: regenerate the non-authoritative server mirror from the local client folder; infrastructure rollback follows the V2 tunnel and custom-Compose procedures above.
- Secrets handling: only credential paths, scopes, UUIDs, modes, and SHA-256 file fingerprints were documented.

## 2026-07-31 15:20–15:28 UTC — Coolify realtime hostname and tunnel wiring

- Operator: Codex following Darshan's explicit approval to implement the realtime hostname and Cloudflare Access together.
- Status: realtime completed; Access pending one scoped API permission.
- Purpose: complete Coolify's supported realtime path before protecting both management hostnames with one Cloudflare Access application.
- Before state: `manage-realtime.forkedbrain.fyi` had no DNS answer; Coolify realtime was healthy only on loopback port `6001`; the V2 tunnel had no ingress for that hostname; no stored Cloudflare credential exposed Access Apps and Policies write permission.
- Actions and commands: confirmed the hostname was unused; added the ordered V2 tunnel ingress to loopback port `6001`; added non-secret `PUSHER_HOST` and `PUSHER_PORT` values to the persistent custom Compose override; created timestamped server-side configuration backups; validated Cloudflare ingress and the three-file Compose merge; restarted `cloudflared`; recreated only the Coolify application container; created the V2 tunnel DNS route; removed the temporary local copy of Coolify's secret environment after it was no longer needed.
- Files/services/ports/data affected: local and server V2 tunnel configuration; local and server `docker-compose.custom.yml`; `cloudflared.service`; Coolify application container; one new Cloudflare DNS route. No database, volume, Pusher secret, Hermes service, legacy tunnel, legacy DNS record, or client content changed.
- Verification: `cloudflared` active; Coolify and realtime containers healthy; Coolify container exposes the approved realtime host and port values; loopback realtime `/ready` and public `https://manage-realtime.forkedbrain.fyi/ready` returned HTTP 200; `manage` and `brain` retained their login redirects; `intel` remained HTTP 200.
- Rollback/recovery: delete only the `manage-realtime` DNS route if explicitly approved, restore `/etc/cloudflared/config.yml.pre-realtime-20260731` and `/data/coolify/source/docker-compose.custom.yml.pre-realtime-20260731`, validate both configurations, restart the tunnel, and reapply the Coolify three-file Compose stack. Never modify `intel.forkedbrain.fyi` or tunnel `crypto-intel` during rollback.
- Follow-up: create one self-hosted Cloudflare Access application covering `manage.forkedbrain.fyi` and `manage-realtime.forkedbrain.fyi`, then add an allow policy restricted to Mark and Darshan. This requires a short-lived scoped token with Access Apps and Policies write permission; the existing tunnel certificate and tunnel credential do not provide that API scope.
- Secrets handling: the temporary `.env` copy was mode `0600`, was never printed, and was deleted; no secret value entered Compose overrides, documentation, chat, or command output.

## 2026-07-31 15:29 UTC — Realtime documentation mirror verified

- Operator: Codex under the standing infrastructure documentation requirement.
- Status: completed.
- Actions and checks: updated the local source-of-truth documents and redacted acceptance snapshot; scanned ordinary documentation/deployment files for common secret patterns; refreshed the non-secret VPS mirror; compared SHA-256 hashes for the changed runbook, status, operations log, snapshot, Cloudflare files, and Coolify override.
- Verification: all seven selected local and server mirror hashes matched; the private credential master remained mode `0600`; the first burst of separate SCP sessions caused one transient SSH refusal, but TCP 22 and subsequent SSH connections recovered without intervention and all public services stayed healthy.
- Rollback/recovery: the local client folder remains authoritative; regenerate the server mirror from it if any mirror file is damaged. The transient SSH refusal required no configuration change.
- Secrets handling: no secret file entered the mirror; the private credential master update recorded only the additional public hostname and a reference to an owner-only mode-`0600` short-lived Access-token placeholder. The placeholder contains no credential and must be deleted after the eventual token is revoked.

## 2026-07-31 15:47–16:00 UTC — Shared Cloudflare Access application completed

- Operator: Codex following Darshan's explicit approval to use the supplied short-lived account API token and his instruction to revoke it immediately after use.
- Status: application and policy completed; client-side token revocation confirmation pending.
- Purpose: add an identity gate in front of both Coolify management hostnames without affecting Hermes or the protected legacy Crypto service.
- Before state: both hostnames were served through the isolated V2 tunnel, but only Coolify's application login protected the management UI and the realtime readiness endpoint was publicly reachable.
- Preflight: verified the token was active; read back exactly two accepted Cloudflare account members; confirmed there were no existing Access applications; found one configured email one-time-PIN identity provider and the existing Access organization. The first token shown in a screenshot was not used because OCR/transcription failed API validation; Darshan then supplied the exact token explicitly.
- Actions and API objects: created self-hosted application `Mark V2 Infrastructure Management` (`529f193c-2aad-4acf-af00-05ad556b58d0`) with public destinations `manage.forkedbrain.fyi` and `manage-realtime.forkedbrain.fyi`, the existing one-time-PIN provider, automatic identity redirect, hidden App Launcher entry, and 12-hour application sessions; created exclusive allow policy `Allow Mark and Darshan` (`a5166e47-b9a3-4c51-82c2-977e0eacb171`) at precedence 1 with only the two accepted member emails and a 12-hour policy session.
- Verification: API readback matched the exact application type, two destinations, one identity provider, session duration, policy decision, precedence, and emails; unauthenticated requests to both management hostnames returned HTTP 302 to the same Cloudflare Access organization; `brain` retained its Hermes login redirect; `intel` remained HTTP 200.
- Files/services/data affected: Cloudflare Access application and policy only; no DNS, tunnel ingress, VPS service, container, port, database, volume, legacy record, or client content changed.
- Credential handling: the setup token was exposed in the authorized client chat, was therefore treated as compromised, was never written into project documentation or the VPS, and its temporary macOS Keychain copy was deleted after final API readback. The owner-only placeholder file still contains no token. Darshan was instructed to revoke account token `restless-morning-62df` immediately.
- Rollback/recovery: delete only policy `a5166e47-b9a3-4c51-82c2-977e0eacb171` and application `529f193c-2aad-4acf-af00-05ad556b58d0` after explicit approval; tunnel routes and DNS must remain unchanged. Never modify `intel.forkedbrain.fyi` or tunnel `crypto-intel` as part of Access rollback.
- Follow-up: receive Darshan's token-revocation confirmation; run one interactive one-time-PIN login for each approved email and confirm Coolify plus realtime behavior in the same browser session.

## 2026-07-31 16:01 UTC — Access documentation mirror verified

- Operator: Codex under the standing infrastructure documentation requirement.
- Status: completed.
- Actions and checks: updated the redacted current state, runbook, credential register, deployment note, operations ledger, and Access acceptance snapshot; scanned ordinary files for common secret patterns and the Cloudflare token prefix; refreshed the non-secret VPS mirror; compared six selected SHA-256 hashes.
- Verification: all six local/server hashes matched; no Access API token was found in the project tree or mirror; private credential files remained mode `0600`; Cloudflare redirects and VPS service health remained correct.
- Follow-up: token revocation confirmation and interactive OTP acceptance are the only remaining Access closeout checks.

## 2026-07-31 16:23 UTC — Cloudflare Access setup token revocation confirmed

- Operator: Darshan in the client-owned Cloudflare account; recorded by Codex.
- Status: completed.
- Purpose: close the temporary credential lifecycle after the approved Access deployment.
- Action: Darshan confirmed deletion of account token `restless-morning-62df` in Cloudflare. The already-deleted temporary Keychain item was not restored, and the empty owner-only placeholder was removed.
- Verification boundary: revocation is recorded from the account owner's explicit confirmation; the revoked credential was deliberately not reused for an API probe.
- Secrets handling: no raw token is retained in the project, credential master, Keychain, documentation, or VPS.
- Follow-up: complete one interactive email one-time-PIN login for each approved owner; then begin the separately documented internal OpenViking deployment.

## 2026-07-31 16:48 UTC — OpenViking private deployment plan frozen

- Operator: Codex following Darshan's instruction to continue after successful interactive Cloudflare Access acceptance.
- Status: plan and local deployment definition completed; no runtime mutation yet.
- Purpose: add OpenViking as Hermes's official external memory provider without creating a second agent, public interface, custom RAG layer, or redundant infrastructure.
- Approved design: add one separately persistent `openviking` container to the existing Hermes Coolify Compose stack; use only the isolated stack network at `http://openviking:1933`; publish no port, hostname, Traefik route, or Cloudflare route; disable OpenViking's optional bot; use native local storage, native API-key tenancy, native at-rest encryption, and Hermes's built-in OpenViking provider.
- Frozen release: OpenViking `v0.4.11`, Linux AMD64 manifest digest `sha256:6bca0c71301a918b6cb6a614677d0a15556ce2d62ba3e491e3be78c490008bbe`.
- Files affected: local frozen Compose and the Hermes/OpenViking deployment documentation only. No server service, container, volume, port, credential, Cloudflare object, DNS record, or client data changed in this planning step.
- Verification boundary: validate the rendered Compose, save the current Coolify and Hermes state, deploy the waiting container, initialize secrets directly in its persistent volume, and import no client data until the full acceptance gate passes.
- Rollback/recovery: restore the pre-change Compose through Coolify and retain both named volumes; if OpenViking alone fails, disable Hermes's external provider and remove only the OpenViking service without altering Hermes or any Cloudflare object.
- Secrets handling: future generated root, user, model, and encryption values must be written only to mode-`0600` owner storage and runtime secret files; none may enter Compose, API payload logs, ordinary documentation, or chat output.

## 2026-07-31 16:58 UTC — OpenViking waiting container deployed; variable scope corrected

- Operator: Codex under the frozen OpenViking deployment scope.
- Status: first container deployment completed; secret initialization intentionally paused for a recovered preflight finding.
- Actions: created an owner-only rollback directory; archived Hermes's current volume and config; saved Coolify's pre-change service response; validated the proposed Compose on both Mac and server; created a short-lived local Coolify API window; updated the service; and started OpenViking in its supported waiting-for-configuration state.
- Runtime result: Hermes restarted successfully; official OpenViking `v0.4.11` started on the isolated stack network; `openviking_data` was created; Docker publishes no host port for `1933`; no client data or OpenViking secret was written.
- Recovered issue: Coolify injected the service's Hermes dashboard variables into both Compose containers. The values never left the server or became publicly reachable, but their presence in the OpenViking environment violated least privilege.
- Correction: the frozen OpenViking service now explicitly blanks the three Hermes dashboard credential variables. Redeploy and inspect the resulting container before creating OpenViking model, root, user, or encryption secrets.
- Credential incident: the first short-lived Coolify token was accidentally displayed during an internal format check, then immediately deleted from Coolify and securely removed from disk before it was used. A replacement token was created and remains owner-only for the unfinished deployment window.
- Rollback/recovery: restore the pre-change Coolify service JSON/Compose and `hermes-data.tar.gz` from the timestamped mode-`0700` rollback directory; retain the new empty OpenViking volume until the cause is understood.

## 2026-07-31 17:03 UTC — Hermes secret-scope migration recovery

- Operator: Codex during the OpenViking pre-initialization hardening.
- Status: recovery in progress at entry time.
- Purpose: remove Hermes dashboard secrets from Coolify's Compose-wide environment so OpenViking cannot inherit them.
- Actions: copied the six required dashboard values from the running Hermes process directly into `/opt/data/runtime/hermes-dashboard.env`; restricted the directory to `0700` and file to `0600`, owned by the Hermes runtime user; deleted only the three dashboard secret records from Coolify's service environment; changed Hermes startup to source the private runtime file.
- Recovered failure: the first wrapper invoked `hermes` by name through a shell whose runtime path did not expose that executable, causing Hermes to enter a restart loop with exit `127`. OpenViking continued only in its empty waiting state; no client data or OpenViking credential existed.
- Correction: invoke the frozen image's Hermes executable by its absolute path `/opt/hermes/.venv/bin/hermes` through a non-login shell, then redeploy and re-run dashboard, model, persistence, and environment-isolation checks.
- Rollback/recovery: restore the prior Compose and the three Coolify environment records from the owner-only credential master if the corrected wrapper fails; the pre-change Hermes volume archive remains available.
- Secrets handling: no dashboard value was printed, copied into Compose, or added to ordinary documentation.

## 2026-07-31 17:13 UTC — Native Hermes dashboard-auth configuration selected

- Operator: Codex during recovery of the Compose-wide environment issue.
- Status: corrective design frozen; runtime validation pending.
- Finding: Hermes's s6-supervised dashboard starts independently of the gateway command, so a child-shell runtime file cannot configure the dashboard even though it can configure the gateway. This caused a temporary HTTP `502` after the secret-scope change; the gateway itself stayed healthy after the absolute-path wrapper correction.
- Native correction: move the username, a derived scrypt password hash, and the stable session-signing secret into Hermes's supported `dashboard.basic_auth` section in mode-`0600` `/opt/data/config.yaml`; restore the stock `gateway run` command; retain only the non-secret dashboard enable/host/port values in Compose; securely delete the temporary plaintext runtime file after acceptance.
- Security result expected: the raw password remains only in the owner credential master; Coolify stores no dashboard secret variable; OpenViking receives no Hermes dashboard credential; Hermes source, prompts, tools, and agent logic remain unchanged.
- Rollback/recovery: restore `config.yaml` from the pre-migration owner-only backup and re-add the three Coolify secret records only if the native supported config fails; then restore the original Compose.

## 2026-07-31 17:28 UTC — Hermes recovered; private OpenViking initialized

- Operator: Codex under Darshan's approved private OpenViking deployment scope.
- Hermes result: restored the stock `gateway run` command; migrated dashboard authentication to Hermes's supported `dashboard.basic_auth` configuration using a scrypt password hash; removed the temporary plaintext wrapper file; confirmed zero dashboard-secret variables in both containers and zero Coolify service environment records; restart count remained zero; internal status returned HTTP `200` and the public dashboard returned the expected authenticated redirect.
- OpenViking result: official pinned `v0.4.11` is running on the isolated Compose network with no published host port; native local AGFS/vector storage, OpenAI embedding/VLM configuration, API-key authentication, AES encryption, and Argon2id API-key hashing were validated and written to owner-only runtime storage; the native master key was created mode `0600`.
- Verification: `/health` returns HTTP `200`; VectorDB, API-key manager, and embedding probes report `ok`. `/ready` returns HTTP `503` only because the new AGFS namespace has not yet been bootstrapped (`viking://` root absent). No client data has been imported and Hermes still reports its external memory provider as unset.
- Remaining work: create the Mark/Hermes OpenViking account and user namespace, initialize the AGFS root, connect Hermes through its built-in OpenViking provider, run write/search/read and restart-persistence acceptance tests, perform backup/restore validation, escrow the generated OpenViking credentials and master key in the owner-only local credential store, then securely remove staging secrets and close the temporary Coolify API window.
- Cloudflare boundary: no DNS, tunnel, route, hostname, or Access-policy change was made; OpenViking remains private and has no public URL.

## 2026-07-31 17:28–17:53 UTC — OpenViking tenancy, Hermes integration, restore acceptance, and closeout

- Operator: Codex under Darshan's approved private-memory deployment scope.
- Status: completed.
- Purpose: finish the official OpenViking integration, prove recoverability and persistence, escrow all generated credentials, and close every temporary deployment path before any client-data import.
- Actions: created account `mark-gerhart` and dedicated user/agent `hermes`; initialized the tenant namespace; created owner and tenant CLI profiles inside the private volume; wrote only the supported `OPENVIKING_*` provider settings to Hermes's mode-`0600` profile environment; set `memory.provider=openviking` through Hermes's native config command; ran remember/search/read through the actual Hermes provider; independently restarted OpenViking and Hermes; created a consistent volume archive; restored it under the same pinned image into a disposable volume/container with no port; then deleted the acceptance marker and all disposable test objects.
- Runtime verification: Hermes remains on stock command `gateway run`, internal dashboard HTTP `200`, public dashboard authentication redirect `302`, restart count `0`, native memory provider installed/available; OpenViking is running/healthy, `/health` HTTP `200`, restart count `0`, no host-published port, connected tenant, zero queue errors, healthy VectorDB/models/lock/retrieval/filesystem; restored semantic search and exact read returned the original acceptance marker; backup checksum passed; the production acceptance marker is no longer readable.
- Readiness clarification: after tenant bootstrap, OpenViking 0.4.11's unauthenticated `/ready` still reports `503` because its native root probe calls the `viking://` root without tenant context. Authenticated tenant status and operations are healthy. No upstream source or readiness behavior was patched.
- Credential handling: root API key, dedicated Hermes key, encryption master key, and private config were transferred without displaying values to the mode-`0700` local secret tree; the V2 master record and secret files are mode `0600`; exact-value scanning found zero OpenViking-secret matches in ordinary project/source/deliverable files. Server staging copies and the in-container test script were securely removed.
- Temporary access closeout: the short-lived Coolify token was revoked, the token file removed, and Coolify API access disabled. Neither container has a sensitive Compose/container environment variable. The accepted backup remains mode `0600` at `/root/mark-v2-backups/20260731T175000Z-openviking-acceptance/openviking-data.tar.gz` with its checksum manifest.
- Files/services/data affected: Hermes config/profile environment in `hermes_data`; OpenViking config, tenant metadata, and encrypted native data in `openviking_data`; owner-only local credential escrow; retained acceptance backup; redacted documentation. No Cloudflare, DNS, tunnel, Access policy, legacy VPS, Telegram credential, or client content changed.
- Rollback/recovery: return Hermes to built-in memory using its supported configuration path, verify provider status, stop/remove only the OpenViking service while retaining its volume, or restore the frozen pre-change Compose. Recover OpenViking only with the matching backup, private config, and encryption master key. Never start a second writer on the production volume.
- Next step: define and build the thin Crypto ingestion/provenance layer, then migrate selected legacy content only after its own acceptance plan is approved.

## 2026-07-31 17:54 UTC — Clean documentation mirror replaced and verified

- Operator: Codex under the standing requirement to document and mirror every infrastructure change.
- Status: completed.
- Purpose: replace the earlier mixed-layout server mirror, which contained obsolete root-level duplicates and macOS metadata, with one clean recovery copy of the authoritative infrastructure and Hermes/OpenViking deployment records.
- Actions: removed the local infrastructure `.DS_Store`; generated a new secret-excluded mirror in a unique temporary server directory; excluded `.DS_Store`, AppleDouble files, bytecode, and `__pycache__`; compared sorted SHA-256 manifests; atomically swapped the verified directory into `/root/mark-v2-docs`; removed only the replaced generated mirror after the swap succeeded.
- Verification: all selected local/server file hashes matched before activation; active mirror mode is `0700`; it contains 21 regular files and zero detected metadata/bytecode artifacts. No `.secrets` path, runtime configuration, API key, master key, password, token, or client content was copied.
- Recovery: regenerate `/root/mark-v2-docs` from the local client folder using the same exclusions and hash comparison. The local client folder remains authoritative.

## 2026-07-31 18:16–18:38 UTC — Crypto provenance live acceptance and cleanup

- Operator: Codex under the Hermes-first application build scope.
- Status: completed.
- Purpose: verify the smallest Crypto-specific gap—deterministic provenance, identity, receipts, and replay safety—through Hermes's native OpenViking provider before any client-data migration.
- Before state: OpenViking was healthy and empty for the Hermes tenant; the legacy audit and 113-resource dry run were write-free; no V2 Crypto namespace existed.
- Actions: created four non-sensitive Markdown fixtures; exercised native public-URL, local-document, transcript, and linked-event ingestion; searched and read each result through Hermes; added the deterministic pre-storage identity guard; tested failed-receipt semantics; and ran thirteen local unit tests.
- Recovered findings: synchronous native resource calls can time out while healthy semantic work continues; use asynchronous submission plus exact search/read verification. OpenViking strips Markdown front matter; moved provenance into a visible body block. Native target replay can reprocess an existing target; the Crypto guard must skip before calling it.
- Verification: every accepted packet read back with its schema, exact source/event ID, date, source URL where applicable, and marker; the native URL resource read successfully; the final tree held one canonical raw copy per packet; all unit tests passed; OpenViking reported zero queue errors.
- Cleanup: removed only `viking://user/hermes/resources/crypto-fixtures-20260731T181655Z`, the acceptance-only resource-reason session, exact server/container staging, and disposable local fixture files. No client content was imported.
- Files affected: Crypto provenance helper and tests; migration design; this operations record and redacted acceptance snapshot. No Hermes/OpenViking source, prompts, tools, service definition, credential, Cloudflare object, or legacy endpoint changed.
- Rollback/recovery: code changes are local and isolated; restore the prior helper revision if needed. Runtime rollback is unnecessary because all synthetic resources were deleted and production memory remained empty.
- Follow-up: build the production executor around the verified planner, run another write-free reconciliation, and obtain Darshan's review before importing the 47 source and 66 event resources.
- Secrets handling: fixtures were synthetic; no secret or client content entered test output or ordinary documentation.

## 2026-07-31 18:39 UTC — Crypto acceptance documentation mirror verified

- Operator: Codex under the standing documentation requirement.
- Status: completed.
- Actions: scanned ordinary documentation/deployment paths for common raw-secret patterns; copied the changed infrastructure records, new redacted acceptance snapshot, and Crypto ingestion design to the private VPS recovery mirror; compared SHA-256 manifests.
- Verification: all six selected local/server hashes matched; OpenViking's Hermes tenant resource and session roots were empty; the queue was idle with zero errors.
- Secrets handling: no credential, private key, API token, client content, or synthetic fixture entered the mirror.

## 2026-07-31 18:49–19:00 UTC — Production Crypto migration bundle prepared write-free

- Operator: Codex under the approved next-stage build scope; client-data import remains separately gated.
- Status: local bundle and executor ready; no OpenViking write performed.
- Purpose: convert the already audited canonical dataset into deterministic review packets and make the eventual import replay-safe and observable.
- Actions: built a local source/event packet builder, independent manifest verifier, and native-provider executor; generated 47 source and 66 event packets; extracted text from all 18 resolved JSON/DOCX/PDF/TXT transcript references; normalized dead VPS paths to stable archive references; simulated create and replay behavior; ran the executor in plan-only mode.
- Verification: database integrity `ok`; 113 unique packet targets; exact match to all 66 canonical database event IDs; every event source link resolved; all bytes and checksums matched; 17 tests passed; common secret-pattern and active legacy-path scans returned zero findings; plan-only executor reported 113 records and zero V2 writes.
- Data boundary: the client-content bundle exists only at the ignored local `.work` path recorded in the migration review. It was not copied to the VPS, server documentation mirror, OpenViking, Cloudflare, or another service.
- Files affected: local Crypto source helper, migration builder/verifier/executor, synthetic tests, migration review/design, infrastructure records, and redacted readiness snapshot.
- Rollback/recovery: delete and regenerate only the local ignored packet bundle from the unchanged preserved export. Runtime rollback is unnecessary because V2 remained empty.
- Follow-up: Darshan must review the 47-source/66-event gate. After explicit approval, create a pre-import backup and follow the controlled receipt-backed import sequence.
- Secrets handling: no credential was read into packet content or ordinary documentation; a strong common-secret-pattern scan found no candidate material.

## 2026-07-31 19:01 UTC — Migration recovery mirror verified

- Operator: Codex under the standing documentation and recoverability requirement.
- Status: completed.
- Actions: copied only the non-secret Crypto provenance source, migration tools, synthetic tests, design/review records, infrastructure updates, and redacted readiness snapshot into `/root/mark-v2-docs/`; excluded the client-content packet bundle, preserved export, credentials, bytecode, and caches.
- Verification: all 17 selected local/server SHA-256 hashes matched. The packet bundle remains workstation-only and V2 memory remains empty.
- Recovery: the local Mark project remains authoritative; the server copy is a non-secret recovery mirror and cannot perform an import without the separately reviewed packet bundle and explicit apply confirmation.

## 2026-08-03 04:54 UTC — Complete Crypto migration and dashboard handoff

- Operator: Codex following Darshan's explicit instruction to import all legacy Crypto Intelligence data and prepare the system through the Claude Code dashboard-design handoff.
- Status: dashboard/data handoff completed; semantic import paused cleanly pending funded model access.
- Purpose: preserve all meaningful legacy knowledge in Mark's unified Hermes/OpenViking memory, create a clean normalized dashboard data contract, stage the original transcript/media archive privately, and stop before dashboard UI implementation.
- Approved boundary: Hermes and OpenViking remain native and unmodified; no dashboard UI is being designed; `intel.forkedbrain.fyi`, Cloudflare, DNS, tunnels, credentials, and the old VPS are unchanged.
- Local preparation: audited the canonical SQLite database, current event files, conversations, transcripts, and media archive; generated 131 source/artifact packets plus 66 linked event packets; created a normalized SQLite dashboard handoff and checksum media manifest; excluded credentials, cookies, tool calls/results, logs, caches, duplicate backups, and binary media from semantic memory.
- Validation: 18 local tests pass; all 197 packets have unique targets and verified checksums; all 66 canonical event IDs and 32 transcript files reconcile; dashboard SQLite integrity is `ok` with no foreign-key violations; secret and dead-path scans are clean.
- Recovery point: created and checksum-verified `/root/mark-v2-backups/20260803T050000Z-pre-complete-crypto-import/openviking-data.tar.gz` before the first client-content write.
- Staging recovery: rejected the first streamed packet directory after detecting 208 macOS AppleDouble metadata files; created a clean 199-file packet stage with zero sidecars and exactly three importer code files.
- Importer recovery: the first resource proved that OpenViking owns the final stored filename and may append a generated suffix. The initial sequential verifier was interrupted after one source, before bulk import. The importer now resolves canonical URIs by deterministic schema and provenance identity through Hermes's native search/read tools, retains the provider's canonical URI, and performs bounded transient-search retries; its generated-filename replay test passes.
- Live attempt: the corrected run confirmed one skip and 18 creates. The twentieth submission stopped after native OpenViking search/embedding returned `credit_balance_exhausted`; inspection confirmed that Mark's configured OpenAI Platform balance was zero. No additional packets were submitted.
- Dashboard/media result: `/srv/mark-v2/crypto-dashboard-handoff/v1/` contains the immutable database and manifests; `/srv/mark-v2/crypto-legacy-media/v1/` contains exactly 89 approved files totaling 1,758,729,074 bytes. Both are owner-only. The independent verifier passed every database count, integrity/foreign-key check, byte count, and SHA-256 locally and on the VPS.
- Rollback performed: preserved the attempt receipts, rechecked the pre-import archive checksum, stopped OpenViking, restored the production volume under the frozen image, and restarted it. Final status is healthy with zero pending/running/error jobs and an empty Hermes resource root. The partial attempt is therefore not present in production memory.
- Cleanup: removed the dirty 208-sidecar server/container stage; moved two failed local generated bundles to recoverable macOS Trash; retained only the clean resume-ready stage, validated final local bundles, and attempt receipts.
- Recovery/resume: the pre-import archive remains the recovery point. After credits are added or another provider is approved, verify a fixture, rerun all 197 identities with a new receipt, require a 197-skip replay, test Hermes retrieval/citations, and create a post-import backup. Do not touch the legacy hostname or old VPS.

## 2026-08-03 05:36 UTC — Documentation mirror refresh recovered

- Operator: Codex under the standing non-secret recovery-mirror requirement.
- Status: recovered and completed.
- Purpose: replace `/root/mark-v2-docs/` with the current non-secret infrastructure, migration, deployment, source, test, and tool records.
- Recovered issue: the first refresh used one zsh scalar containing multiple source paths. Zsh did not split it, so `tar` received one nonexistent combined pathname and the subsequent empty-manifest comparison allowed an empty temporary mirror to replace the prior server mirror. The authoritative local project, private handoff, credentials, containers, volumes, and client data were never affected.
- Recovery: immediately rebuilt a unique temporary mirror using explicit source arguments and pipeline failure checking; required a non-empty local manifest; compared sorted SHA-256 manifests before activation; atomically replaced the empty mirror; and deleted only the empty generated predecessor.
- Verification: active `/root/mark-v2-docs/` is mode `0700`, contains 49 regular files including the root project/Claude entry documents, contains no AppleDouble, `.DS_Store`, bytecode, or cache files, and every selected local/server SHA-256 matches.
- Prevention: future full-mirror refreshes must use an array or explicit tar arguments, `pipefail`, and a non-empty manifest assertion before any atomic swap.

## 2026-08-03 13:01 UTC — ForkedBrain private command center deployment

- Operator: Codex under Darshan's instruction to complete and deploy the private ForkedBrain system.
- Status: production origin and protected root-domain cutover completed.
- Purpose: deploy the approved private root experience, bounded live Crypto memory graph, real memory inspector, and selected-memory Hermes chat without adding a database, memory provider, or parallel reasoning stack.
- Before state: Hermes and OpenViking are healthy and unmodified; the verified Crypto dashboard handoff and legacy media are private on V2; no root-domain route exists; all existing subdomains and the old VPS remain unchanged.
- Planned runtime: one non-root standalone Next.js container on the existing private application network, a read-only copy of the evolved Crypto SQLite database, loopback-only port `9320`, Hermes native authenticated `llm.oneshot` transport, and Cloudflare Access before any public root route.
- Safety boundary: no Docker socket, no public container port, no OpenViking/Hermes source or configuration change, no legacy hostname change, and no root-domain exposure before identity protection is verified.
- Verification required: local tests/build/audit, database integrity and record counts, bounded graph and detail APIs, unauthorized API rejection, Hermes transport and provider-state handling, restart persistence, loopback-only publication, container resource health, authenticated root-domain access, and unchanged existing hostname checks.
- Rollback: remove only the ForkedBrain tunnel route/DNS and Access app if created, then stop/remove only the ForkedBrain container while retaining its source, image, database copy, environment escrow, and this record. Existing services and hostnames are not part of rollback.
- Data preparation: created a consistent SQLite backup from the verified handoff, switched only the production copy from WAL to `journal_mode=DELETE`, required `quick_check=ok`, and mounted it read-only. The first runtime attempt exposed the WAL/read-only incompatibility and was rolled back without touching the source database or another service.
- Accepted release: `20260803T1408Z`, image `mark-forkedbrain:20260803T1408Z`, loopback origin `127.0.0.1:9320`, and current link `/srv/mark-v2/forkedbrain/current`.
- Source cleanup: moved the unused Sites, Cloudflare worker, Drizzle, Vite, generated build, and unused ChatGPT-auth scaffold into the local owner-only recoverable quarantine. Rebuilt and reran the complete test suite before accepting the clean-source image. The active source now contains only the Next.js application, runtime integration, tests, and deployment files.
- Runtime hardening: non-root UID/GID `1001`, read-only root filesystem, read-only database and Hermes password-file mounts, no Docker socket, all Linux capabilities dropped, `no-new-privileges`, PID/memory/CPU limits, and no raw password in the container environment.
- Product result: dark-default responsive command center, importance-ranked force graph with 20 total visible nodes and 16 live records, retained research conversations, mobile-specific label deconfliction, real memory details and provenance, search and branch filters, original-source links, and selected-memory Hermes chat.
- Local verification: four contract tests, TypeScript, ESLint, production build, and production dependency audit passed; the audit reported zero vulnerabilities.
- Runtime verification: database health `ok`; unauthenticated data access HTTP `401`; authenticated graph 20 nodes, 24 edges, 164 indexed memories, and 16 ranked records; real detail body, metadata, and insights returned; Hermes network/auth transport reached the provider; loopback binding, read-only root, non-root user, and secret-file isolation passed.
- Restart verification: container returned healthy, the database checksum remained unchanged, and the complete running-service name set remained unchanged.
- Visual verification: desktop and 390 by 844 mobile views were inspected against the production image; mobile horizontal overflow was zero and memory labels no longer collide by default.
- Provider boundary: Hermes currently returns the documented provider-credit failure because Mark's configured OpenAI Platform project has no remaining balance. No provider was silently changed. Non-model product functions remain operational.
- Domain cutover: added `forkedbrain.fyi` to the existing Access application before exposure, preserved the exclusive exact-email allow policy and 12-hour session, added one root ingress to the existing V2 tunnel immediately before the final 404 rule, validated and restarted `cloudflared`, and created one proxied root CNAME to that tunnel. The application origin remains loopback-only.
- Final promotion: release `20260803T1408Z` passed an isolated canary, production promotion, restart persistence, database checksum preservation, 20-node and 24-edge graph checks, 164 indexed memories, two visible retained research conversations, real conversation detail, unauthenticated HTTP `401`, and the documented Hermes provider-credit response. The previous accepted release remains stopped as `forkedbrain-rollback-20260803T1357Z`.
- External verification: unauthenticated `https://forkedbrain.fyi/` returned HTTP `302` to the expected Cloudflare Access organization. Existing `brain`, `manage`, and `manage-realtime` hostnames retained HTTP `302`; legacy `intel` retained HTTP `200`. The Access app still contains only the approved three destinations, and its policy still contains only Mark and Darshan.
- Recovery: owner-only API snapshots and request/response records are stored under `.secrets/cloudflare-backups/20260803T143828Z-root-cutover/`. The prior tunnel file is `/etc/cloudflared/config.yml.before-forkedbrain-root-20260803T143828Z`. Roll back only the root DNS record, root tunnel ingress, and root Access destination. Do not alter another destination, policy member, tunnel, or legacy service.
- Credential closeout: the temporary account-owned cutover token was never stored and is not required at runtime. Darshan was instructed to revoke it immediately after final verification.

## 2026-08-03 15:19-15:45 UTC - Hermes provider switch and Crypto dashboard production origin

- Operator: Codex under Darshan's approved Crypto Intelligence deployment scope.
- Status: native provider and production origin completed; public hostname held at the Access gate.
- Purpose: make the Claude Code dashboard production-capable, connect Ask to the existing Hermes brain, align its interface with ForkedBrain, and deploy without altering Hermes or OpenViking native behavior.
- Provider decision: the configured OpenAI project returned exhausted quota. The existing approved Anthropic credential was installed through secret stdin and Hermes was switched natively to `anthropic` with default model `claude-sonnet-5`. Venice was tested but not selected because the funded native Anthropic path gave the stronger privacy and quality fit for client research.
- Provider safety: captured provider and configuration backups first; corrected the initial provider-file ownership before activating it; required mode `0600`, owner UID/GID `10000:10000`; ran isolated safe-mode, schema, restart, direct response, ForkedBrain chat, and Crypto Ask checks. No provider key entered source, Compose, application environments, logs, or ordinary documentation.
- Application work: added the Cloudflare Access identity boundary for data routes, bounded corpus-evidence assembly, native authenticated Hermes transport, safe degraded errors, Ask rate limiting, production security headers, non-root Docker build, versioned deployment records, and a ForkedBrain-aligned responsive shell. The backend remains a thin evidence and authorization layer and adds no model, vector database, or memory service.
- Accepted release: `20260803T155532Z`, image `mark-crypto-dashboard:20260803T155532Z`, container `crypto-dashboard`, loopback origin `127.0.0.1:9330`, existing private application network, writable database directory only, and read-only media and Hermes credential mounts. This release adds the Access identity requirement to static production requests as defense in depth.
- Verification: local server, web build, TypeScript, 56 of 56 tests, database integrity, zero foreign-key errors, 66 events, 47 sources, 89 media files, HTTP `401` without identity, HTTP `206` media range, real Hermes answer with evidence, non-root/read-only/capability hardening, restart health, unchanged database checksum, and unchanged source/event counts all passed.
- Cleanup: removed the accepted canary container and its disposable database copy. The production image, source release, canonical database, media archive, runtime environment, and provider recovery copies remain.
- Public-route gate: created DNS for `crypto.forkedbrain.fyi` and tested the prepared tunnel ingress. The static interface returned HTTP `200`, proving the hostname was not yet in Cloudflare Access. The ingress was immediately restored to the pre-route configuration, leaving the hostname on the tunnel's final HTTP `404`; the data API still required identity throughout. Legacy `intel.forkedbrain.fyi` remained HTTP `200` and unchanged.
- Recovery: restore `/srv/mark-v2/operator-backups/20260803T154358Z-cloudflared-crypto-route/config.yml` to remove the crypto ingress. Provider recovery copies are under `/opt/data/operator-backups/provider-switch-20260803T151944Z/`. Roll back only the affected provider or Crypto container after capturing the current state.
- Follow-up: add `crypto.forkedbrain.fyi` to the existing exact-email Access application, confirm the login redirect, restore the validated crypto ingress, run authenticated application and legacy regression checks, then revoke the temporary Cloudflare token.

## 2026-08-04 04:19 UTC - Crypto hostname cutover guard prepared

- Operator: Codex continuing the approved Crypto Intelligence release.
- Status: cutover automation verified locally; no Cloudflare or VPS production state changed.
- Purpose: make the final Access and tunnel promotion atomic, narrowly scoped, recoverable, and repeatable.
- Guardrails: the script accepts only the documented Access application, exact two-email allow policy, 12-hour session, and expected destination set. It captures owner-only API and tunnel backups before mutation, adds only `crypto.forkedbrain.fyi`, validates the tunnel, requires the actual Cloudflare Access login location rather than a generic redirect, and checks every existing V2 hostname plus legacy `intel`.
- Rollback: any failure after mutation restores both the prior Access application payload and prior tunnel configuration. The short-lived token is accepted only through a hidden prompt or standard input, placed in a mode-`0600` temporary curl configuration, cleared from the shell variable, removed on exit, and never written to the repository or ordinary logs.
- Verification: Bash syntax, whitespace checks, empty-token fail-closed behavior, destination payload shape, and secret-pattern scans passed. `crypto.forkedbrain.fyi` remains intentionally held at HTTP `404`, while existing Access hostnames remain protected and legacy `intel.forkedbrain.fyi` remains HTTP `200`.
- Follow-up: create a fresh token scoped only to `Account > Access: Apps and Policies > Edit`, run `dashboard/deploy/activate-crypto-hostname.sh`, complete authenticated application acceptance, revoke the token, and delete its local file.

## 2026-08-04 04:26-04:33 UTC - Crypto Intelligence public cutover and acceptance

- Operator: Codex following Darshan's supplied short-lived token and standing approval to deploy the accepted Crypto dashboard.
- Status: completed; `crypto.forkedbrain.fyi` is live behind Cloudflare Access.
- Access mutation: verified the existing application, expected destination set, 12-hour session, and exclusive two-email allow policy; added only the Crypto public destination; read back exactly four destinations and the unchanged policy. No token value was written to a command, file, repository, runtime configuration, image, or ordinary log.
- Tunnel mutation: captured the pre-change configuration, installed the prepared Crypto ingress in the isolated V2 tunnel, validated it, restarted `cloudflared`, and confirmed the service active. The dashboard origin remains loopback-only at `127.0.0.1:9330` and direct public port access times out.
- Edge verification: Crypto returns HTTP `302` to the actual Cloudflare Access login; a forged external identity header still returns HTTP `302`. Existing `forkedbrain`, `brain`, `manage`, and `manage-realtime` behavior remained HTTP `302`; legacy `intel.forkedbrain.fyi` remained HTTP `200` and unchanged.
- Application verification: missing and unknown identities return HTTP `401`; an approved identity returns HTTP `200`; the brief reports 66 events, 47 sources, and 89 media files; range streaming returns HTTP `206`; Hermes returned a connected substantive answer grounded in six canonical evidence records.
- Persistence and hardening: database integrity is `ok` with zero foreign-key errors; its checksum persisted through a production restart; the container returned healthy as non-root user `dashboard` with read-only root filesystem, all capabilities dropped, `no-new-privileges`, 2 GiB memory, 2 CPU, and 256 PID limits.
- Release checks: server and web type checks and production builds passed; all 56 server tests passed; saved desktop, mobile, relationship-map, reduced-motion, and high-contrast production captures remain visually accepted.
- Recovery: tunnel rollback is `/srv/mark-v2/operator-backups/20260804T042710Z-cloudflared-pre-crypto-live/config.yml`; owner-only Access API rollback material is `.secrets/cloudflare-backups/20260804T042650Z-crypto-cutover/`; application and database rollback points remain unchanged.
- Follow-up: Darshan must revoke the short-lived Cloudflare token immediately and confirm one interactive OTP login. Runtime operation does not depend on the token.

## 2026-08-04 05:46 UTC - Crypto cutover credential and owner-login closeout

- Operator: Codex following Darshan's confirmation.
- Status: completed.
- Human acceptance: Darshan confirmed that the Cloudflare one-time-PIN login succeeds and the Crypto Intelligence dashboard loads at `crypto.forkedbrain.fyi`.
- Credential verification: the account token verification endpoint now reports the short-lived cutover token revoked or invalid. No local token file, temporary header file, runtime credential, repository value, or server copy exists.
- Final regression: the public Crypto hostname still redirects unauthenticated users to Cloudflare Access, the dashboard container and tunnel service remain healthy, and legacy `intel.forkedbrain.fyi` remains HTTP `200`.
- Recovery mirror: refreshed the changed non-secret acceptance records, verified their hashes, identified and removed exactly seven generated macOS AppleDouble sidecars from prior tar transfers, and confirmed the clean mirror contains 171 regular files with no `._*`, `.DS_Store`, or `__MACOSX` artifacts.
- Recovery and future changes: retain the recorded Access and tunnel rollback material. Any future Cloudflare mutation requires a new narrowly scoped short-lived token and the standing domain-change approval gate.

## 2026-08-04 06:52 UTC - Phase 3 authenticated source capture release

- Operator: Codex continuing the approved Personal AI Ecosystem build.
- Status: completed and promoted at 07:11 UTC.
- Purpose: add a focused URL and pasted-text capture workflow to Crypto Intelligence using the existing application database and Hermes tenant in native OpenViking memory.
- Architecture boundary: the browser calls only the authenticated dashboard backend. The backend establishes deterministic source identity, submits the source through OpenViking's native resource API, and records the local source and receipt only after memory accepts it. Hermes remains the reasoning brain. No scraper, queue, vector database, memory provider, or agent is being added.
- Runtime change: mounted the existing tenant-scoped OpenViking credential from `/srv/mark-v2/secrets/crypto-dashboard-openviking-key` as a read-only file; added only the private service URL and non-secret tenant identifiers; deployed through the existing disposable-database canary and versioned promotion scripts. No raw OpenViking or model-provider key exists in the container environment, image, source, logs, or repository.
- Implementation: added URL and pasted-text capture, stable source IDs, exact duplicate skipping, processing/created/skipped/failed receipts, native service status, public error sanitization, and local registration only after OpenViking accepts the resource. The interface includes desktop and mobile Capture states and recent receipts.
- Recovered native edge case: OpenViking can materialise the requested target before its embedding step fails. The first canary exposed this under the existing exhausted-credit condition. The implementation now removes an exact remote-only target before retry, attempts exact cleanup after native failure, and returns `memory_processing` when a provider lock prevents safe cleanup. A remote-only target can never be promoted as a ready local source. Both disposable canary resources were removed and exact stat checks returned not found.
- Verification: all 65 server tests passed, including URL, text, normalization, duplicate, provider-failure, partial-write cleanup, and locked-resource safety; server and web type checks and production builds passed; desktop and mobile captures were visually inspected; the canary reported memory configured and connected; database integrity remained `ok` with zero foreign-key violations; counts remained 66 events, 47 sources, and 89 media files; Ask remained connected to Hermes; the legacy hostname remained HTTP `200`; and the new public hostname remained behind the Access redirect.
- Dependency review: the server production tree reports zero known vulnerabilities. The web tree reports `GHSA-qwww-vcr4-c8h2` against React Router 7.18.2; the upstream advisory states that only unstable React Server Components APIs are affected. This dashboard is a client-only `BrowserRouter` application and has no React Router server actions or RSC path, so the affected code is not reachable. Keep the exact version pinned and upgrade once the upstream patched release is available from npm.
- Promotion: accepted release `20260804T071121Z`, image `mark-crypto-dashboard:20260804T071121Z`, loopback origin `127.0.0.1:9330`, stopped rollback container `crypto-dashboard-rollback-20260804T065421Z`, and pre-promotion database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260804T071121Z/crypto-intelligence.db`. Production remained non-root with a read-only root filesystem, all capabilities dropped, `no-new-privileges`, and its existing CPU, memory, and PID limits.
- Known external gate: the configured OpenAI embedding project still reports `credit_balance_exhausted`. No provider was changed. Capture is deployed and fails safely, but a production source and the 197-record semantic migration must wait for funded native embedding access and a passing disposable recall fixture.
- Rollback: restore the pre-promotion database backup and recreate prior image `mark-crypto-dashboard:20260804T065421Z` with its prior environment and mounts; remove only the dashboard OpenViking secret mount and environment entries if retiring Capture. Retain Hermes, OpenViking, Cloudflare, legacy content, and the legacy hostname unchanged.
- Recovery mirror: refreshed 21 changed non-secret source, test, deployment, migration, and operations files under `/root/mark-v2-docs/`; every local/server SHA-256 matched and no AppleDouble, `.DS_Store`, or `__MACOSX` artifact was present.

## 2026-08-04 07:53 UTC - Hermes-powered Studio release

- Operator: Codex continuing the approved Personal AI Ecosystem build.
- Status: completed and promoted at 08:01 UTC.
- Purpose: complete the next Crypto Intelligence workflow by letting Mark generate speaking preparation, X threads, LinkedIn posts, and period briefs through the existing Hermes brain, then edit them through append-only draft revisions.
- Architecture boundary: reuse Hermes's existing authenticated `llm.oneshot` transport and the existing unified Crypto database. The application selects a bounded set of existing corpus records, gives them to Hermes with an output contract, verifies every returned canonical citation before saving, and records edits as new revisions. No new agent, model provider, database, vector store, memory service, or Hermes/OpenViking patch is introduced.
- Planned release: image `mark-crypto-dashboard:20260804T075332Z`; isolated canary on a disposable database copy; one real Hermes draft plus citation and revision acceptance; guarded promotion to the existing loopback origin; no Cloudflare, DNS, tunnel, Access, legacy hostname, Hermes, OpenViking, or provider mutation.
- Verification plan: server and web type checks/builds; all automated tests; desktop and mobile visual review; authenticated and unauthenticated boundaries; actual Hermes generation with at least one resolvable event/source citation; invalid-citation rejection without partial persistence; append-only revision history; database integrity and foreign keys; restart persistence; existing Ask, Capture status, media range, counts, public Access redirect, and legacy endpoint regression.
- Rollback plan: retain the previous image and stopped production container, create a pre-promotion SQLite backup, and restore both if any production check fails. Canary data is disposable and must be removed after acceptance. No generated canary draft may enter the production database.
- Implementation: added a Studio composer for the five preserved draft formats, bounded corpus evidence packaging, format-specific Hermes instructions, strict event/source citation resolution, atomic draft/revision-0 persistence, append-only browser edits, resolved evidence links, live availability states, rate limiting, and safe provider errors. Existing 41 legacy drafts remain readable and editable.
- Automated and visual verification: 72 server checks passed, including an isolated mock-Hermes end-to-end generation/revision test; server and web type checks and production builds passed; server production dependencies report zero known vulnerabilities; wide and 390-pixel composer, draft, and edit states were visually inspected. The existing React Router RSC-only advisory remains inapplicable to this client-only BrowserRouter build, as recorded in the prior release.
- Canary acceptance: the disposable copy began with 41 drafts, generated one real Hermes speaking brief with resolvable canonical citations, appended revision 1, retained revision 0, maintained one current FTS draft entry, passed database integrity with zero foreign-key rows, and ended with 42 drafts. The production database remained at 41 throughout. The canary container and copy were removed during promotion.
- Transfer recovery: the first release transfer was rejected before image build because macOS AppleDouble sidecars were detected. Only the failed new release directory was removed. The retransmission suppressed and excluded sidecars, its scan returned clean, and the image then built successfully. Production was untouched during recovery.
- Promotion: accepted release `20260804T075332Z`, image `mark-crypto-dashboard:20260804T075332Z`, loopback origin `127.0.0.1:9330`, stopped rollback container `crypto-dashboard-rollback-20260804T071121Z`, and pre-promotion backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260804T075332Z/crypto-intelligence.db`.
- Production acceptance: unauthenticated origin requests return `401`; authenticated static requests return `200`; counts remain 66 events, 47 sources, 89 media files, and 41 drafts; Ask is connected and answered through Hermes; Studio reports connected with five formats; Capture/OpenViking reports connected; media range returns `206`; the database checksum survived restart; the container remains non-root and read-only with all capabilities dropped, `no-new-privileges`, 2 GiB memory, 2 CPU, and 256 PID limits. Public Crypto remains an Access `302`; legacy `intel.forkedbrain.fyi` remains HTTP `200`.
- Runtime isolation: no Cloudflare, DNS, tunnel, Access policy, legacy service, Hermes, OpenViking, model-provider, or credential change occurred. No canary content entered production.
- Rollback: restore the pre-promotion backup, remove only the current dashboard container, rename `crypto-dashboard-rollback-20260804T071121Z` back to `crypto-dashboard`, restore its restart policy, and start it. Retain all other services and hostnames unchanged.
- Recovery mirror: refreshed the 15 changed non-secret application, test, deployment, and operations files under `/root/mark-v2-docs/`; every local/server SHA-256 matched and the full mirror contains no AppleDouble, `.DS_Store`, or `__MACOSX` artifact.

## 2026-08-05 04:41 UTC - Complete Crypto semantic-memory import

- Operator: Codex continuing Darshan's approved Option 1 completion sequence.
- Status: pending; the funded run stopped safely after 26 records were created when record 27 timed out. Resume only after reconciling that identity.
- Purpose: resume the clean, staged 197-record Crypto semantic-memory migration now that Mark's configured OpenAI embedding project can spend successfully.
- Funding verification: one direct `text-embedding-3-small` request returned HTTP `200`, a 1536-dimension vector, and two billed input tokens. No Mark content was submitted in this check.
- Planned sequence: capture the clean OpenViking baseline; verify the checksum-protected pre-import backup and all staged packets; run and remove one non-sensitive native fixture; import 131 source/artifact packets plus 66 event packets with a new exclusive receipt; require an idle zero-error queue; reconcile all identities; replay and require 197 skips with zero creates; test representative exact reads and Hermes retrieval; then create, checksum, and disposable-restore-test a post-import backup.
- Safety boundary: do not change Cloudflare, DNS, tunnels, public hostnames, Telegram, dashboard code, Hermes/OpenViking source, provider selection, credentials, or the legacy VPS. Stop on any genuine queue, identity, checksum, or retrieval failure and restore only OpenViking from the verified pre-import backup if rollback is required.

## 2026-08-05 06:29 UTC - Add Mari to the shared Cloudflare Access policy

- Operator: Codex following Darshan's explicit approval and scoped token delivery.
- Status: completed at 06:37 UTC.
- Purpose: add `marimarbasong@gmail.com` to the existing exact-email allow policy shared by the private root command center, Crypto Intelligence dashboard, and Coolify management endpoints.
- Planned guardrails: verify the short-lived token; read and validate the existing application, four approved destinations, policy ID, current exact-email rules, and 12-hour session; capture owner-only before-state rollback material; append only Mari's exact email; read back the policy and application; require every protected hostname to retain its Cloudflare Access redirect; then have Darshan revoke the temporary token.
- Safety boundary: do not add `Everyone`, an email-domain wildcard, a bypass, another application, hostname, DNS record, tunnel route, identity provider, or session-duration change. `brain.forkedbrain.fyi` retains its separate Hermes authentication and is not converted by this policy update.
- Change: appended only `marimarbasong@gmail.com` to policy `a5166e47-b9a3-4c51-82c2-977e0eacb171`. The existing exact-email entries, `allow` decision, empty exclude/require rules, non-reusable scope, precedence, four application destinations, and 12-hour session remained unchanged.
- Verification: the API read-back returned exactly the three approved email identities. Unauthenticated requests to `forkedbrain.fyi`, `crypto.forkedbrain.fyi`, `manage.forkedbrain.fyi`, and `manage-realtime.forkedbrain.fyi` each returned HTTP `302` to Cloudflare Access after the change.
- Recovery: owner-only before/after API state, rollback payload, update response, and edge results are stored under `.secrets/cloudflare-backups/20260805T063706Z-mari-access/` with mode `0600` inside a mode-`0700` directory.
- Follow-up: revoke the supplied short-lived Cloudflare token, then have Mari request an OTP using the exact approved email. This policy does not create a Hermes account for `brain.forkedbrain.fyi`.

## 2026-08-05 06:56 UTC - OpenAI credit-burn root-cause audit

- Operator: Codex following Darshan's request for a read-only cost investigation.
- Status: completed; no provider, model, credential, application, Cloudflare, or server configuration was changed.
- Root cause: OpenViking's native configuration uses `gpt-5.4` as its VLM/content-processing model. Resource ingestion therefore performed expensive GPT-5.4 parsing and synthesis in addition to the intended `text-embedding-3-small` vector creation.
- Measured OpenViking lifetime usage: 972,051 GPT-5.4 input tokens, 542,249 GPT-5.4 output tokens, and 339,215 embedding input tokens. At OpenAI's current standard short-context prices, this is approximately $10.57: about $10.56 from GPT-5.4 and less than one cent from embeddings.
- Measured 2026-08-05 usage: 852,688 GPT-5.4 input tokens, 458,552 GPT-5.4 output tokens, and 284,942 embedding input tokens, approximately $9.02 at the same rates.
- Interpretation: the small 197-record corpus and its embeddings did not consume the credits. The unusually large GPT-5.4 output volume generated by OpenViking's ingestion pipeline did. The local audit does not support a full $15 of OpenViking spend; the OpenAI Usage dashboard remains authoritative for any remaining account-level or project-level difference.
- Safety state: the migration remains stopped after 26 created records and the record-27 timeout. Do not resume the import or add credits for it until the native VLM is moved to an approved economical model, a single-record canary has a measured cost ceiling, and project budget alerts/limits are in place.

## 2026-08-05 07:06 UTC - OpenAI model and migration-cost remediation proposal

- Operator: Codex following Darshan's request for current official model research and a costed recovery path.
- Status: proposal only; no live model, provider, OpenViking, Hermes, credential, data, or server change was made.
- Standing constraint: do not use GPT-5.4 again for this project.
- Recommended native split: retain `text-embedding-3-small`; use `gpt-5.6-luna` with minimal reasoning for OpenViking's high-volume ingestion/extraction; use `gpt-5.6-terra` as the balanced OpenAI workhorse if Hermes is later moved to OpenAI; reserve `gpt-5.6-sol` at high/xhigh for explicit difficult agent/research escalations rather than routine ingestion.
- Rationale: OpenAI positions Luna for efficient high-volume work, Terra for balanced intelligence/cost, and Sol for frontier work. All support OpenViking's required Chat Completions endpoint, text/image input, structured output, and large context. OpenViking natively accepts an OpenAI model string in `vlm.model`, so the ingestion fix is configuration-only and requires no source patch.
- Cost projection from the measured 26-record run: a clean 197-record re-import with the same token volume would cost approximately $5.50 on Luna standard, $54.66 on Terra standard, or $136.58 on Sol standard, including roughly $0.04 for embeddings. Completing only the remaining 171 records on Luna would project to about $4.78. GPT-5.6 may use fewer tokens, but these estimates deliberately use the observed workload as the planning baseline.
- Proposed safety gate: remove or roll back only the 26 deterministic migration resources, change only OpenViking's native VLM model, run representative small and large one-record canaries, reconcile memory quality and measured tokens, then import in bounded batches with a hard project spend ceiling. A clean all-197 rerun is preferred because its projected Luna premium over keeping the first 26 is only about $0.73 and avoids mixed-model memory.

## 2026-08-05 07:15 UTC - OpenAI dashboard billing reconciliation

- Operator: Codex reviewing the client-supplied OpenAI Usage screenshots; read-only, with no live change.
- Dashboard evidence: total spend for the displayed July 21-August 5 range is $14.65; August spend is $13.09 of a $15 limit. The dashboard reports 505,950 `text-embedding-3-small` input tokens over the full range and 284,944 on August 5.
- Embedding cost: at $0.02 per million input tokens, the full displayed embedding usage cost approximately $0.0101 and the August 5 portion approximately $0.0057. Existing vectors stored in OpenViking's local vector database do not incur a monthly OpenAI storage charge.
- Reconciliation: effectively all displayed spend came from Responses/Chat Completions rather than embeddings. The dashboard confirms 716 Responses/Chat Completions requests and about 1.403 million input tokens. The gap between the earlier OpenViking-local estimate and the account dashboard represents model activity outside the subset captured by OpenViking's local token audit; the OpenAI dashboard is authoritative for the account total.
- Recurring-cost implication: there is no fixed monthly embedding requirement. Future charges occur only when new/query text is embedded or a generation model is called. The projected clean 197-record migration contains only about $0.04 of embedding work; the remaining projected migration cost is Luna-powered native processing.

## 2026-08-04 09:09 UTC - Portable full-VPS recovery capture

- Operator: Codex following Darshan's explicit request for a locally retained, non-encrypted, deployable full-server backup.
- Status: aborted before capture; superseded by the data-free portable deployment kit below.
- Purpose: preserve the complete used V2 server state in an owner-only portable recovery bundle without creating a wasteful 512 GB raw image of unused disk space.
- Planned scope: Ubuntu root, boot and EFI contents; numeric ownership, permissions, ACLs and extended attributes; Docker/Coolify images, containers and volumes; application data and credentials; system/package/firewall/network/container inventories; recovery-friendly logical exports where supported; SHA-256 manifest; and a plain-English restore README installed both in the bundle and at `/root/VPS-RECOVERY-README.md` before capture.
- Exclusions: virtual runtime filesystems, temporary mount points, `/tmp`, the recreatable swapfile, and the new on-server staging directory. No persistent application or client data is excluded.
- Consistency plan: record pre-state, create logical exports, briefly stop Docker, capture the filesystem while all containers are stopped, restart Docker immediately, require every production container and endpoint to recover, then transfer and verify the archive locally. SSH, UFW and the host remain available; public applications may be briefly unavailable during the capture.
- Security boundary: the bundle is intentionally unencrypted but contains credentials and private client data. Store it only under the owner-only Mark `.secrets/backups/new-vps/` tree with directory mode `0700` and file mode `0600`; exclude it from Git, server documentation mirrors, cloud sync, chat and ordinary logs.
- Rollback: if capture fails, remove only the incomplete staging/bundle, restart Docker if necessary and verify the unchanged live server. The operation does not alter application databases, Hermes/OpenViking configuration, Cloudflare, DNS, tunnels, Access policies or the legacy VPS.
- Outcome: the requirement was clarified before any service pause or archive creation. The incomplete remote staging directory and draft recovery README were removed; the incomplete local draft was moved to Trash. Docker was never stopped, no full-data archive was produced, and the Crypto and ForkedBrain production containers remained healthy.

## 2026-08-04 09:15 UTC - Portable V2 deployment kit

- Operator: Codex following Darshan's clarified requirement.
- Status: completed locally; no production mutation.
- Purpose: package the complete V2 software architecture and reproducible host/deployment instructions so it can be installed on another compatible VPS without copying Mark's private data.
- Included scope: Ubuntu host requirements and bootstrap, Docker/Coolify management layer, pinned Hermes and OpenViking services, ForkedBrain and Crypto application source/build definitions, environment templates, health verification, component manifest and recovery README.
- Excluded scope: client databases, memories, media, credentials, API keys, Cloudflare tokens, SSH host/operator keys, provider-specific server identity and generated build/dependency directories. Those remain separate owner-controlled inputs.
- Safety boundary: no live VPS, Cloudflare, DNS, tunnel, Access, legacy service, Hermes, OpenViking, provider or credential mutation is required to build this package.
- Implementation: added a provider-independent standard Compose stack, digest-pinned Hermes and OpenViking releases, source builds for ForkedBrain and Crypto Intelligence, fresh-state bind mounts, staged platform/application deployment, host bootstrap, guarded SSH hardening, immediate Coolify loopback binding, runtime-input checks, health/security verification, a value-free tunnel template and a Git-archive bundle builder.
- Recovery behavior: the platform can be rebuilt without Coolify's internal database, while Coolify remains available as the management layer. The application stage fails closed until separate owner-controlled database and secret files exist. No private input is copied into the source bundle.
- Verification: every shell script passes Bash syntax; the complete Compose model renders with four services; Hermes and OpenViking digests match the accepted AMD64 images; OpenViking publishes no host port; Hermes, ForkedBrain and Crypto publish only loopback origins; secret and client-identifier scans are clean; `git diff --check` passes; ForkedBrain tests, production build and lint pass; the Crypto web type/build pass; and all 72 Crypto server tests plus type/build pass against an isolated current server and disposable database.
- Build-environment note: Docker Desktop was not running locally, so a duplicate local image build was not executed. No Dockerfile or application source failed. Both Dockerfiles are the same accepted sources currently running in production, and their language-level production builds passed in this verification.
- Live-system isolation: Docker was never stopped and no live service, data, credential, Cloudflare object or host configuration changed. A read-only version inventory confirmed the current production services remained healthy before packaging.

## 2026-08-04 08:10 UTC - Studio transactional hardening follow-up

- Operator: Codex completing the Studio release acceptance review.
- Status: completed and promoted at 08:13 UTC.
- Purpose: keep generation and revision audit records inside the same SQLite transaction as their corresponding draft writes, and require every edit to a newly generated Studio draft to retain only resolvable canonical citations. Migrated legacy drafts remain editable under their existing contract.
- Architecture boundary: validation and persistence only. Hermes remains the sole generation and reasoning engine; no agent, model, memory, search, database, provider, credential, Cloudflare, DNS, tunnel, Access, or legacy-service change is planned.
- Planned release: image `mark-crypto-dashboard:20260804T081020Z`, isolated real-Hermes canary on a disposable database copy, guarded promotion to the existing loopback origin, restart/security verification, and unchanged production counts.
- Pre-deployment verification: all 72 server tests pass, including valid edit persistence and invalid edit rejection without a partial revision; server and web type checks and production builds pass; `git diff --check` is clean.
- Rollback plan: retain release `20260804T075332Z` as the stopped predecessor and take a new pre-promotion SQLite backup. Restore both together if any production acceptance check fails. No canary draft may enter production.
- Canary acceptance: a disposable database copy generated a real Hermes speaking brief with resolvable canonical citations, appended a citation-preserving revision, retained revision `0`, and passed the existing identity, counts, memory, Ask, and Studio checks. The canary and its database copy were removed during promotion.
- Promotion: accepted release `20260804T081020Z`, image `mark-crypto-dashboard:20260804T081020Z`, stopped predecessor `crypto-dashboard-rollback-20260804T075332Z`, and pre-promotion backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260804T081020Z/crypto-intelligence.db`.
- Production acceptance: the database checksum persisted through restart; production remained at 41 drafts; Studio reports connected; the container is healthy as non-root user `dashboard` with a read-only root filesystem, all capabilities dropped, `no-new-privileges`, 2 GiB memory, and 256 PID limit. Public Crypto remains an Access `302`; legacy `intel.forkedbrain.fyi` remains HTTP `200`.
- Runtime isolation: no Cloudflare, DNS, tunnel, Access policy, legacy service, Hermes, OpenViking, provider, credential, or schema change occurred. No canary content entered production.
- Rollback: restore the new pre-promotion backup, remove only the current dashboard container, rename `crypto-dashboard-rollback-20260804T075332Z` back to `crypto-dashboard`, restore its restart policy, and start it. Retain every other service and hostname unchanged.
- Recovery mirror: refreshed the 15 changed non-secret application, test, deployment, and operations files under `/root/mark-v2-docs/`; every local/server SHA-256 matched and the full mirror contains no AppleDouble, `.DS_Store`, or `__MACOSX` artifact.

## 2026-08-05 08:08-11:35 UTC - Clean Luna Crypto semantic import accepted

- Operator: Codex continuing Darshan's approved Option 1 completion sequence under the explicit $10 new-credit ceiling.
- Status: completed and accepted; 197 of 197 deterministic Crypto identities are live in native OpenViking memory.
- Cost correction: removed only the partial GPT-5.4 migration branch after restoring the verified clean baseline, changed only OpenViking's native VLM configuration to `gpt-5.6-luna`, retained `text-embedding-3-small`, disabled reasoning, limited retries to one, and used native VLM concurrency four. Hermes stayed on its existing provider. No Hermes or OpenViking source was patched.
- Recovery before mutation: created and verified `/root/mark-v2-backups/20260805T080836Z-pre-luna-cost-control/`; preserved the pre-concurrency configuration at `/app/.openviking/ov.conf.pre-concurrency-4-20260805T104320Z`; synchronized the current restricted config to the owner-only local secret escrow by checksum without printing it.
- Importer hardening: replaced semantic identity lookup with native deterministic target `stat`. A target is accepted only when it is an unlocked non-empty directory. This made interruption/replay safe and removed model spend from identity checks. Targeted regression tests pass 4 of 4 and `git diff --check` passes.
- Import result: exact reconciliation found 131 of 131 source/artifact targets and 66 of 66 event targets, with zero missing, locked, or error results. Queue completion ended at zero pending, zero running, and zero errors. One record that completed while the importer was being stopped was detected and skipped on resume rather than duplicated.
- Replay proof: the independent acceptance receipt contains 197 records, 197 skips, zero creates, zero failures, and 197 unique target URIs.
- Read and intelligence acceptance: six representative recursive deep reads preserved the exact source/event provenance IDs. A raw unconstrained Hermes memory answer retrieved the correct event but produced an unverified source hash, confirming that model text must not be trusted as authorization or identity. The existing production Crypto Ask boundary then returned through Hermes with eight canonical evidence records and four citations; all four resolved to returned evidence.
- Model usage: the clean import's combined pre/post-restart OpenViking observers estimate approximately $3.46 at the approved standard Luna and embedding prices. The embedding portion is only cents; the OpenAI billing dashboard remains authoritative.
- Accepted backup: briefly stopped only OpenViking after its queue was idle, created `/root/mark-v2-backups/20260805T112800Z-post-complete-crypto-import/openviking-data.tar.gz`, set it mode `0600`, and verified `SHA256SUMS`. The archive is 34,801,436 bytes.
- Restore drill: restored the archive into a uniquely named disposable volume under the same digest-pinned OpenViking image with no host port, required the restored container to become healthy, and verified an exact imported target stat. The first verifier attempt expected unwrapped JSON and failed locally without affecting data; the corrected verifier consumed the CLI's `result` wrapper and passed. Both disposable attempts were cleaned up. Production returned healthy and private with the correct Luna/vector models available.
- Private evidence retention: copied the final manifest and 21 receipts into `.secrets/migration-manifests/crypto-v2-20260805-complete/`, mode `0700` directory and `0600` files, with a local SHA-256 manifest. No client packet content or credential entered Git or ordinary documentation.
- Regression boundary: Hermes, OpenViking, ForkedBrain, Crypto Dashboard, and the V2 tunnel are healthy; public Crypto remains behind Cloudflare Access; legacy `intel.forkedbrain.fyi` remains HTTP `200`. No Cloudflare, DNS, tunnel, Access, dashboard code, Telegram, legacy-service, or client-credential change occurred.
- Rollback/recovery: use the accepted post-import archive for current-state recovery. To remove the entire accepted import only under explicit approval, stop OpenViking and restore the verified pre-Luna baseline. Never run two writers against the production volume and never use semantic search as an identity check.

## 2026-08-05 12:38-12:44 UTC - Crypto Intelligence workflow polish

- Operator: Codex implementing Darshan's approved Crypto dashboard polish.
- Status: completed and promoted as release `20260805T123859Z`.
- Product scope: promoted Ask from a command shortcut to a first-class grounded workflow; converted the preserved Recall archive into a live evidence-linked Quiz with bounded generation and single-pass grading; added task-first Studio launchers for X, LinkedIn, review briefs, and Speaking Preparation; added the four primary workflows to the Brief; and tightened the responsive mobile hierarchy.
- Architecture boundary: Hermes remains the only reasoning and generation layer, OpenViking remains the only semantic-memory provider, and the existing SQLite database remains the only structured product store. No new database, vector store, agent runtime, provider, scraper, Cloudflare object, DNS record, tunnel route, Access policy, or legacy-service change was made.
- Cost control: a new quiz uses one bounded Hermes call for generation and one bounded call to grade the complete answer set. The real-Hermes acceptance ran only on a disposable database copy; no canary quiz, Studio draft, or answer entered production.
- Pre-deployment verification: all 74 server tests passed; server and web type checks and production builds passed; `git diff --check` and deployment-script syntax checks passed; desktop and 390-pixel mobile captures were visually inspected.
- Canary acceptance: identity rejection/acceptance, 66/47/89 corpus counts, native memory status, grounded Ask, cited Studio generation and revision, and a three-question evidence-linked Quiz with complete grading feedback all passed. The canary database was disposable and removed after promotion.
- Promotion: active image `mark-crypto-dashboard:20260805T123859Z`; stopped predecessor `crypto-dashboard-rollback-20260804T081020Z`; pre-promotion database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260805T123859Z/crypto-intelligence.db`.
- Production acceptance: container healthy and loopback-only as non-root user `dashboard`, read-only root filesystem, all capabilities dropped, `no-new-privileges`, unchanged 66 events, 47 sources, 89 media records, 41 drafts, and 15 preserved quiz sessions. SQLite integrity is `ok` with zero foreign-key violations. Ask, Studio, Quiz, memory status, and private byte-range media are connected. Public Crypto remains behind Access, plain HTTP redirects to HTTPS, and legacy `intel.forkedbrain.fyi` remains HTTP `200`.
- Rollback: restore the new pre-promotion database backup, remove only the active dashboard container, rename `crypto-dashboard-rollback-20260804T081020Z` back to `crypto-dashboard`, restore its restart policy, and start it. Do not alter Hermes, OpenViking, ForkedBrain, Cloudflare, or the legacy service.

## 2026-08-05 14:20-14:52 UTC - Hermes daily intelligence command center

- Operator: Codex completing Darshan's approved world-class Crypto Intelligence iteration.
- Status: completed and promoted as release `20260805T143933Z`.
- Product scope: rebuilt the Brief as a decision-oriented command center with Today's briefing, Needs Attention, sourced What Changed, suggested actions, watchlists, strongest stored signals, continue-working history, system activity, and direct launchers for Ask, Quiz, X and LinkedIn creation, Speaking Preparation, and Library. Existing workflow screens accept the command center's focused handoff without duplicating state.
- Architecture boundary: Hermes remains the only reasoning and agent layer, OpenViking remains the only semantic memory, and the existing SQLite file remains the only structured application database. The accepted briefing is stored in the existing `generation_meta` table. No new database, vector store, memory provider, scraper service, queue, agent runtime, model provider, credential, Cloudflare object, DNS record, tunnel route, Access policy, or legacy-service change was made.
- Native research capability: installed Hermes's official optional DDGS web backend with `hermes tools post-setup ddgs` and selected it with `hermes config set web.backend ddgs`. A direct native web-search canary returned results. The backend is key-free and runs inside the existing Hermes container; the runbook records the one post-setup command required after a container recreation.
- Cost controls: each review permits at most five focused searches and eight sources, uses low reasoning, runs on a 24-hour cadence, is manually limited to once per ten minutes per authenticated user and IP, and keeps the last accepted brief on any error. Both successful and failed scheduled attempts back off for 24 hours, preventing a retry spend loop. The accepted production review's Hermes session was estimated at about $0.15; the provider dashboard remains authoritative.
- Canary recovery: the initial disposable canary exposed that Hermes can preface valid fenced JSON with one sentence. Production was untouched. The response boundary now extracts and validates the first complete JSON object, strips unsupported dash characters, requires at least one real HTTP or HTTPS source, bounds every list and field, and preserves the previous brief on rejection. A regression test reproduces the exact wrapped-output shape.
- Verification: all 77 server tests, 18 Python migration and provenance tests, server type/build, web production build, Bash syntax checks, and `git diff --check` passed. Real Chrome captures covered all dashboard screens at 1440 and 390 pixels plus reduced-motion and high-contrast variants. The final isolated canary passed identity rejection and acceptance, 66/47/89 corpus counts, a real sourced daily briefing, native memory, grounded Ask, cited and revised Studio generation, and evidence-linked Quiz generation and grading. Canary data was disposable and removed during promotion.
- Production acceptance: generated and persisted the first live briefing, restarted only `crypto-dashboard`, and verified the exact briefing ID and database checksum survived. The database reports `integrity=ok`, zero foreign-key violations, and 66 events. The container is healthy, loopback-only, non-root user `dashboard`, read-only root filesystem, all capabilities dropped, and `no-new-privileges`. Public Crypto remains an Access `302`, plain HTTP redirects with `301`, and legacy `intel.forkedbrain.fyi` remains HTTP `200`.
- Promotion: active image `mark-crypto-dashboard:20260805T143933Z`; stopped predecessor `crypto-dashboard-rollback-20260805T123859Z`; pre-promotion backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260805T143933Z/crypto-intelligence.db`.
- Rollback: restore that pre-promotion database backup, remove only the active dashboard container, rename `crypto-dashboard-rollback-20260805T123859Z` back to `crypto-dashboard`, restore its restart policy, and start it. Do not alter Hermes, OpenViking, ForkedBrain, Cloudflare, or the legacy service.

## 2026-08-05 14:53 UTC - Command-center recovery record finalized

- Operator: Codex completing the non-secret handoff for release `20260805T143933Z`.
- Scope: current infrastructure index, redacted release snapshot, application source, tests, deployment definitions, and supporting non-secret project documentation.
- Safety check: scanned the selected local source and documentation for common API-token and private-key patterns before transfer; credentials, client databases, media, generated builds, dependency trees, screenshots, and secret directories were excluded.
- Recovery mirror: refreshed the selected non-secret tree under `/root/mark-v2-docs/` using the existing key-authenticated SSH path. Every selected local/server SHA-256 matched. The local project remains authoritative.
- Runtime impact: none. No container, database, model, memory, provider, Cloudflare object, hostname, tunnel, Access policy, or legacy service changed during documentation closeout.

## 2026-08-05 15:28-15:47 UTC - Navigation correction deployed

- Operator: Codex implementing Darshan's approved navigation correction.
- Status: completed and promoted as release `20260805T152846Z` for ForkedBrain and Crypto Intelligence.
- Product scope: changed ForkedBrain's Crypto branch and primary action from the legacy Intel hostname to `https://crypto.forkedbrain.fyi/`; made both the Memory Graph logo and Back control return to the main brain overview; made the Crypto Intelligence logo return to its dashboard home route.
- Architecture boundary: navigation only. No database, client content, Hermes, OpenViking, provider, model, memory, Cloudflare object, DNS record, tunnel route, Access policy, credential, or legacy service changed.
- Verification: ForkedBrain tests, lint, and build passed; Crypto type checking and build passed; real Chromium navigation passed at desktop and mobile widths against local builds, isolated production-image canaries, and the promoted production containers. Both production containers are healthy and retain their non-root, read-only, capability-dropped, loopback-only security boundary.
- Public regression: ForkedBrain and Crypto Intelligence return the expected Cloudflare Access redirects, Crypto HTTP redirects to HTTPS, and legacy `intel.forkedbrain.fyi` remains HTTP `200` and unchanged.
- Recovery: ForkedBrain predecessor `forkedbrain-rollback-20260803T1408Z`; Crypto predecessor `crypto-dashboard-rollback-20260805T143933Z`; Crypto pre-promotion backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260805T152846Z/crypto-intelligence.db`.

## 2026-08-06 04:44-05:35 UTC - Native context skills and Studio writing lenses deployed

- Operator: Codex implementing Darshan's approved unified-context design.
- Status: completed and promoted as Crypto Intelligence release `20260806T052651Z`.
- Hermes: installed and validated the local `crypto-intelligence`, `creator-reference`, and `humanized-content` skills in the existing persistent Hermes skill directory. The unmodified Hermes runtime and the single OpenViking memory remain authoritative.
- Product: added Mark and Creator Reference writing lenses inside Content Studio. Creator Reference is not a top-level product branch. It changes expression only, keeps facts grounded in verified Crypto evidence, and returns a clear unavailable state until manually supplied creator material exists.
- Telegram: prepared a dormant native private-topic configuration for General, Crypto Intelligence, and Creator Reference. Activation remains gated on BotFather topic enablement and confirmation that the selected token has no competing poller. No live Telegram configuration or token changed.
- Verification: all 80 server tests passed; server and web type checks and production builds passed; desktop and mobile Studio checks passed; all three skills report enabled. The disposable canary passed identity, corpus, sourced intelligence, memory, Ask, Studio lens persistence, citations, append-only revision, and Quiz checks.
- Production: container is healthy, loopback-only, non-root, read-only, capability-dropped, and protected by Cloudflare Access. The previous release is retained as `crypto-dashboard-rollback-20260805T152846Z`.
- Recovery: pre-promotion database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260806T052651Z/crypto-intelligence.db`; retained predecessor image `mark-crypto-dashboard:20260805T152846Z`.

## 2026-08-06 07:23-07:42 UTC - Satoshi Telegram topics activated and contextualized

- Operator: Codex following Darshan's approved Telegram activation and context-readiness request.
- Status: active for the temporary implementation tester; Mark owner handoff remains pending his Telegram numeric ID.
- Safety: created a pre-activation SQLite-consistent Hermes state backup plus configuration and environment copies, then a second pre-context backup containing the live config and all Mark skills. Both remain outside Git. The bot token, allowed-user ID, and generated topic IDs remain only in owner-controlled runtime and credential storage.
- Gateway: connected the Mark-owned Satoshi bot through Hermes' native Telegram polling adapter with a closed allowlist and root-DM bypass disabled. The restart-stable gateway registered its command menu and persisted three private topics: General, Crypto Intelligence, and Creator Reference.
- Context: added `mark-general` for everyday assistant, planning, research, recall, and coordination. Tightened the existing Crypto Intelligence and Creator Reference skills with Satoshi identity, Mark's intended outcomes, shared-memory boundaries, source/date discipline, and safe creator attribution. `humanized-content` remains an invisible final writing pass rather than a separate topic.
- Architecture: all topics are isolated conversation sessions over the same Hermes brain and the same OpenViking memory. No Hermes or OpenViking source, model, provider, database, vector store, dashboard, Cloudflare object, DNS record, tunnel, Access policy, or legacy service was changed.
- Initial verification: BotFather capability discovery passed; Telegram polling connected without conflict or authentication errors; topic creation and restart persistence passed; a real Crypto Intelligence message auto-loaded `crypto-intelligence` and returned through Hermes. General and Creator Reference binding checks are queued as the final interactive acceptance because Telegram requires a real user message in each named topic.
- Owner handoff: after Mark starts the bot, add his numeric ID to the closed allowlist and an equivalent three-topic block, run the same acceptance checks from his account, then remove the temporary tester and their topic configuration.

## 2026-08-06 - Unified Satoshi conversation approved and prepared

- Operator: Codex following Darshan's approved simplification of Satoshi's Telegram experience.
- Status: single-chat router skill prepared and documented; live cutover remains pending the required BotFather Topics toggle.
- Product decision: replace the three visible private topics with one ordinary Satoshi conversation. Mark may explicitly label new material as Crypto Intelligence, Creator Reference, or General; obvious material is inferred; genuinely ambiguous ingestion receives one short clarification. Humanization is opt-in through ordinary language.
- Architecture: added one native `satoshi` skill that delegates to the existing specialist skills and OpenViking tools. The single Hermes brain, single OpenViking memory, model, databases, dashboard, and security boundaries remain unchanged. No router service, second bot, agent, store, or model was added.
- Safety gate: do not remove the live `dm_topics` configuration or enable root-DM processing until BotFather reports that Topics are disabled. The existing topic configuration remains the rollback state until the unified root chat passes real-message acceptance.
- Recovery material: `deploy/hermes/telegram-single-chat.example.yaml` records the value-free target configuration; live token, user ID, chat ID, and prior generated topic IDs remain outside Git.
- Interaction contract: routing is internal and invisible during ordinary use. Satoshi presents as one natural personal assistant, may use any installed native Hermes or approved Mark skill, consults unified memory when day-to-day context is relevant, verifies real tool access rather than assuming it, and asks for a branch only before genuinely ambiguous ingestion.

## 2026-08-06 - Satoshi identity customized

- Operator: Codex following Darshan's explicit instruction to make the assistant feel like a capable friend who understands Mark's day-to-day work.
- Identity: named the assistant Satoshi in the supported Hermes `SOUL.md` identity slot. The persona is warm, candid, context-aware, proactive without noise, honest about uncertainty, and able to use the full installed Hermes tool and skill set without exposing internal routing.
- Knowledge boundary: dynamic facts about Mark remain in the unified OpenViking memory and current conversation instead of being copied into a static persona file. Satoshi must search that memory when Mark's projects, preferences, people, routines, decisions, or commitments affect the answer.
- Safety: the identity requires real access verification, privacy and budget protection, source fidelity, and confirmation before destructive, public, financial, or externally consequential actions. No Hermes source, model, provider, database, or memory implementation was changed.

## 2026-08-06 08:44-08:52 UTC - Canonical Mark owner context accepted

- Operator: Codex following Darshan's explicit request that Satoshi understand Mark, his professional background, the Personal AI Ecosystem, Crypto Intelligence, and Creator Reference as one assistant context.
- Status: completed and verified in the existing native OpenViking memory.
- Data design: added one bounded private owner-context resource at `viking://user/hermes/resources/mark/core-profile/v1`. It contains confirmed or confidence-labelled professional background, Mark's intended assistant use, the single-brain architecture, the active Crypto Intelligence capabilities and accepted 197-record migration, Creator Reference boundaries, optional humanization, and correction rules.
- Privacy boundary: excluded speculative travel or lifestyle observations, invasive OSINT, credentials, private infrastructure paths, and unsupported claims about Dialectic ownership, mandate, or investment authority. The source document is mode `0600` under the owner-only client secret tree and is not tracked by Git or copied to the server documentation mirror.
- Replay safety: added a deterministic plan/apply importer using Hermes's existing native OpenViking provider. A live preflight found the target absent. The first post-write semantic verification ran before the final indexed child was searchable, so no retry write was attempted. Direct deterministic browse/read proved the resource complete; a replay returned `skipped_existing` and verified the same target with no duplicate.
- Assistant behavior: updated only the repository-owned `satoshi` skill so Mark-specific identity, career, goal, architecture, Crypto Intelligence, and Creator Reference questions retrieve the canonical owner context and preserve confidence labels. Hermes source, SOUL identity, model, provider, database, vector store, memory provider, Telegram config, Cloudflare, dashboards, and legacy services were not changed.
- End-to-end acceptance: one disposable Hermes one-shot loaded `satoshi`, searched and read the new resource, correctly summarized Mark's current role and focus, described the active assistant capabilities, and named the unconfirmed career details instead of inventing them. The test session and temporary usage file were deleted after verification.
- Runtime state: Hermes remained running with restart count zero. Temporary copies of the private context and helper scripts were removed from both the host and container.

## 2026-08-06 10:01-10:05 UTC - Satoshi authorized-collaborator identity behavior corrected

- Operator: Codex following Darshan's report of an incorrect Telegram response during implementation testing.
- Problem: Satoshi correctly refused a free-text identity switch from Darshan to Mark, but incorrectly described itself as a generic Hermes Agent, treated Mark's project context as a separate inaccessible user profile, and directed the authorized tester to another session.
- Correction: updated the repository-owned `SOUL.md`, `satoshi`, and `mark-general` instructions so the gateway allowlist remains the access boundary, authenticated sender identity remains accurate, and authorized staff or implementation operators may retrieve and test Mark's shared context without impersonating Mark.
- Safety: the correction does not let chat text override authenticated Telegram identity. First-person language continues to refer to the authenticated sender when known, while explicit questions about Mark use Mark's canonical owner context.
- Deployment: preserved a host-side rollback copy, deployed only the three instruction files, mirrored them to the server documentation tree, and restarted only the Hermes container. No Telegram token, allowlist, topic mapping, model, provider, OpenViking data, dashboard, Cloudflare configuration, or legacy service changed.
- Acceptance: a disposable live Hermes one-shot preloaded `satoshi` and correctly identified itself as Satoshi, confirmed Darshan's authorized tester access to Mark's context, rejected identity reassignment by chat claim, and retained Darshan as the sender. The disposable session and usage file were deleted; Hermes and the Telegram gateway remained healthy with no new errors.

## 2026-08-07 12:02-12:20 UTC - Bounded Mark owner simulation and Sol provider activated

- Operator: Codex following Darshan's explicit request to test the exact owner experience from his existing allowlisted Telegram account and to use Sol with high reasoning.
- Recovery first: preserved the prior Hermes config, repository-owned identity files, a redacted export of the four recent tester Telegram sessions, and a consistent SQLite state snapshot at `/root/mark-v2-backups/20260807T120931Z-mark-owner-simulation-sol/`.
- Identity behavior: added a single native channel-scoped prompt for the existing allowlisted implementation chat. In that chat only, Satoshi addresses the tester as Mark, resolves first-person language as Mark, consults Mark's canonical context, and exercises the same workflows intended for Mark. The numeric allowlist, bot token, memory tenancy, and other chats are unchanged.
- Provider: switched Hermes through its supported configuration path to native `openai-api`, default model `gpt-5.6-sol`, and reasoning effort `high`. No model key was added to source, Compose, application code, logs, or ordinary documentation.
- Cached state: the generic-Hermes and identity-refusal responses existed in four recent Telegram session histories. After backup, only those Telegram test sessions were deleted. OpenViking memory, the 197-record Crypto import, and non-Telegram sessions were untouched.
- Verification: live configuration readback returned the expected provider, model, reasoning, exactly one channel prompt, and the owner-simulation marker; deployed identity-file hashes matched the repository; Telegram session listing returned empty; Hermes and its s6-supervised gateway remained running.
- Behavioral acceptance: a disposable live Sol call loaded `satoshi`, identified itself as Satoshi, treated the tester as Mark, searched and read the canonical OpenViking owner profile, and returned a correct confidence-aware summary of Mark. The disposable acceptance and earlier canary sessions plus usage files were deleted afterward.
- Boundaries: no Hermes or OpenViking source modification, new agent, profile, database, vector store, provider service, dashboard change, Cloudflare mutation, DNS or tunnel change, or legacy-VPS action occurred.
- Rollback: stop only Hermes, restore the configuration, identity files, and state database from the recovery point, restart Hermes, and rerun provider plus Telegram acceptance. Do not restore OpenViking or dashboard data for this change.

## 2026-08-07 15:21-16:11 UTC - Final Option 1 reliability release accepted

- Operator: Codex completing Darshan's approved working-system handoff.
- Status: completed and promoted as Crypto Intelligence release `20260807T152605Z`.
- Architecture boundary: Hermes remains the only brain and agent runtime, OpenViking remains the only semantic memory, and the existing SQLite database remains the only structured application store. No second model service, vector store, scraper service, router service, or database was added.
- Recovery first: created and checksum-verified `/root/mark-v2-backups/20260807T152133Z-pre-final-option1/`, including pre-change Hermes configuration, environment, session state, Mark skills, dashboard environment and deployment material. Created a SQLite-consistent pre-promotion backup at `/srv/mark-v2/crypto-dashboard/backups/pre-20260807T152605Z/crypto-intelligence.db`.
- Grounding correction: Ask and Studio now load real source bodies from native OpenViking reads rather than relying on metadata-only summaries. Creator Reference uses the same native memory and performs one bounded retry if indexed material is still settling. Canonical citations remain mandatory before a draft can be stored.
- Capture correction: YouTube capture is accepted only after Hermes's native media skill returns a real transcript and an exact readback verifies the stored source. Duplicate captures can repair stale text and refresh the existing FTS projection. Loopback/private targets are rejected. Unsupported X and Instagram URLs return an honest request for pasted source text; no custom scraper or false-success path was added.
- Verification: all 61 server tests passed; server and web type checks and production builds passed; deployment-script syntax, `git diff --check`, and a raw-secret pattern scan passed. The isolated canary passed identity, 66/52/89 disposable counts, daily intelligence, native memory, source-grounded Ask, Studio generation/revision, Quiz generation/grading, private-URL rejection, unsupported-social handling, exact YouTube recall, Creator Reference, Satoshi persona, and humanization fidelity checks.
- Production acceptance: Mark and Mari identities return HTTP `200`; an unauthenticated origin request returns `401`; public ForkedBrain and Crypto return Cloudflare Access `302`; legacy Intel remains `200`. The live database reports `integrity_check=ok`, zero foreign-key violations, and final canonical counts of 66 events, 47 sources and 89 media files. The active container is healthy with restart count zero, user `dashboard`, read-only root filesystem, all capabilities dropped, `no-new-privileges`, and a loopback-only port.
- Data hygiene: after a verified backup, removed exactly five explicitly named QA capture fixtures and their related identity, receipt, sighting, FTS and audit records. Zero QA fixtures remain and no client source was removed. Created and checksum-verified the clean post-release database recovery point at `/srv/mark-v2/crypto-dashboard/backups/post-20260807T152605Z/`.
- Telegram: after BotFather reported Topics disabled, removed the obsolete live `dm_topics` block, set `ignore_root_dm: false`, and retained one native channel prompt for the approved owner-simulation tester. Satoshi now presents one continuous conversation and routes General, Crypto Intelligence, Creator Reference and opt-in humanization through existing native skills over the same memory. The gateway runs as Linux user `hermes`; a real Telegram Bot API delivery to the allowlisted tester succeeded.
- Provider: Hermes remains on native `openai-api`, model `gpt-5.6-sol`, with high reasoning. No provider key entered the repository, application image, ordinary documentation, or logs.
- Server security: effective SSH settings are key-only with password and keyboard-interactive authentication disabled; UFW is active; root password login over SSH is disabled. Client application services are loopback-only and hardened. OpenViking remains private on the isolated application network with no host port.
- Build note: the first image build encountered a transient native-module prebuild download failure while the slim build stage lacked a compiler. The Dockerfile now permits a build-only compiler fallback; the final runtime remains slim and non-root. Production was not affected. `rsync` was unavailable on the host, so the approved tar-stream transfer path was used.
- Dependency review: server production dependencies report zero known vulnerabilities. The web audit reports the upstream React Router RSC/server-action advisory, but this product is a Vite client-only SPA and does not enable or ship the affected RSC action path. A forced downgrade was rejected as a larger post-acceptance risk; track a normal upstream upgrade.
- Rollback correction: the promotion completed, but the old default Compose project identity adopted the renamed predecessor, so the reported stopped rollback container was not retained. The previous image `mark-crypto-dashboard:20260806T052651Z` and both verified database backups remain intact. `promote-release.sh` now assigns each future release a unique Compose project, preventing that reuse. To roll back this release, point the deployment definition to the previous image, recreate only `crypto-dashboard`, and restore the pre-release database only if schema/data rollback is required.
- Owner handoff: the build is complete. Mark must still start the bot and provide his Telegram numeric ID before the closed allowlist can be moved from the temporary tester to the owner; this is an account handoff, not remaining implementation.

## 2026-08-08 05:05-05:10 UTC - Satoshi Mark-owner allowlist handoff accepted

- Operator: Codex following Darshan's receipt of Mark's Telegram numeric user ID.
- Status: Mark is added to the existing closed Telegram allowlist and has a dedicated native owner channel prompt.
- Recovery first: created and checksum-verified `/root/mark-v2-backups/20260808T050500Z-pre-mark-telegram-handoff/` containing the pre-change Hermes config, environment, state database, gateway/channel state and session index. The directory is owner-only and the archive plus checksum manifest are mode `0600`.
- Runtime change: added Mark exactly once to `TELEGRAM_ALLOWED_USERS` and added one channel prompt that addresses the authenticated sender as Mark, loads the existing `satoshi` skill, consults canonical Mark context, and routes General, Crypto Intelligence, Creator Reference and opt-in humanization invisibly. The temporary tester remains allowlisted until Darshan completes owner acceptance; no numeric ID or credential is recorded here.
- Verification: configuration schema validation passed before restart; after restarting only Hermes, the gateway runs as Linux user `hermes`; the allowlist and channel-prompt counts are both two with no duplicates; `ignore_root_dm=false`; no `dm_topics` exist; Telegram `getMe` succeeds and confirms Topics disabled.
- Architecture boundary: authorization and native channel context only. No bot, token, skill, memory, model, provider, database, dashboard, Cloudflare, DNS, tunnel or legacy service changed.
- Next: Mark opens the existing Satoshi bot and sends `/start`, then completes owner-behavior, memory, Crypto, Creator Reference and humanization acceptance. Mari's Telegram numeric ID remains pending. After both owner/staff checks pass, Darshan may explicitly approve removal of the temporary tester.
- Rollback: stop only Hermes, restore the verified archive into `/opt/data` with the preserved ownership and modes, restart Hermes, and repeat config plus Telegram API checks. OpenViking and dashboard data are not involved.

## 2026-08-11 - Telegram source synchronization promotion opened

- Operator: Codex completing Darshan's approved pending synchronization task.
- Status: in progress; production mutation is gated on local tests, consistent database backup, canary acceptance, and rollback capture.
- Intended change: after Satoshi completes native OpenViking ingestion, submit a safe metadata-only reference to a persistent FIFO dashboard queue. The queue reads the completed source from OpenViking, idempotently registers it in the existing SQLite source/identity/FTS tables, and makes it visible in Library, Ask, Studio, Quiz, and ForkedBrain search.
- Architecture boundary: Hermes remains the only brain, OpenViking remains semantic memory, and `crypto-intelligence.db` remains the only structured application store. No second database, vector store, model service, router, or copy of source content is introduced.
- Safety boundary: the internal endpoint uses a generated file-backed bearer secret, complete transcripts never appear in model tool arguments, duplicate submissions reconcile to one canonical source, and failed work remains retryable across application restarts.

## 2026-08-11 13:22-14:10 UTC - Telegram source synchronization accepted

- Operator: Codex completing Darshan's approved pending synchronization task.
- Status: completed and promoted as Crypto Intelligence and ForkedBrain release `20260811T132229Z`.
- Recovery first: created the owner-only package `/srv/mark-v2/recovery/pre-telegram-sync-20260811T132229Z`, verified the SQLite backup checksum, preserved both previous application definitions and installed skill state, and retained `crypto-dashboard-rollback-20260807T152605Z` plus `forkedbrain-rollback-20260805T152846Z`.
- Implementation: added migration `006 telegram_source_sync`, a durable FIFO job table and worker, one private metadata-only service endpoint, and the small `sync_dashboard_source.py` helper used by Satoshi's existing Crypto skill after successful native ingestion. The worker reads complete retained content directly from the supplied OpenViking URI, then uses the existing source identity, sighting, receipt, audit, and unified FTS contracts.
- Architecture boundary: Hermes remains the only brain, OpenViking remains the only semantic memory, and the existing `crypto-intelligence.db` remains the only structured store. No second database, vector service, memory provider, scraper, model provider, or Hermes/OpenViking source patch was added. ForkedBrain reads the same live database directory in query-only mode.
- Security: generated a dedicated service credential, mounted it read only into only the dashboard and Hermes containers, and kept it out of model prompts, tool arguments, transcripts, container environments, images, Git, and documentation. Missing and invalid endpoint credentials both returned HTTP `401`.
- Local acceptance: dashboard server and web builds passed; all 84 dashboard tests passed; ForkedBrain build and all four tests passed; deployment-script syntax, Python compilation, and `git diff --check` passed. A 144,000-character source test proved that a distinctive term near the end of retained content is indexed and retrieved without truncation.
- Production proof: two existing Satoshi/OpenViking Crypto sources entered the live queue, both reached `ready` on attempt one, and both became searchable in the dashboard and ForkedBrain graph. Replaying one external identity returned the same canonical source, left the job count at two, left the source count at 49, and did not increment attempts.
- Persistence and integrity: after restarting both production applications, both were healthy and the same two jobs, dashboard results, and graph results remained available. SQLite quick check returned `ok`, foreign-key violations were zero, and migration `006` existed once.
- Public regression: protected Crypto and ForkedBrain endpoints continued redirecting unauthenticated users to Cloudflare Access, Crypto HTTP continued redirecting to HTTPS, and legacy `intel.forkedbrain.fyi` remained HTTP `200` and unchanged.
- Cost: synchronization acceptance used direct OpenViking reads and deterministic registration only; it made no paid model call.

## 2026-08-11 14:15 UTC - Telegram sync release checkpoint archived

- Operator: Codex closing the approved Satoshi synchronization task.
- Repository: committed the implementation, tests, deployment definitions, and client-safe documentation to the private `main` branch with no credentials or private content.
- Recovery mirror: replaced `/root/mark-v2-docs/` with a clean archive of the tracked repository, compared all 216 file hashes against the local checkpoint, found no AppleDouble or `.DS_Store` artifacts, and retained the prior generated mirror as a dated recovery copy.
- Runtime: no production container, database, memory record, provider, Cloudflare configuration, or legacy service changed during this archival step.

## 2026-09-02 07:32-08:43 UTC - Mark Lovable frontend release accepted

- Operator: Codex implementing Darshan's approved replacement of the Crypto Intelligence frontend with Mark's Lovable design direction.
- Status: completed and promoted as Crypto Intelligence release `20260902T073200Z`.
- Release source: branch `feature/lovable-frontend-integration`, initial implementation commit `781573b`.
- Product scope: make Topics the evidence-first home, add topic detail, rebuild Timeline around all stored years and real reference counts, rebuild Sources and source-scoped Ask, add searchable Ask history, add selected-source Prep and Studio workflows, add a generic Creator Reference workspace, and add revealable Quiz model answers.
- Data boundary: Lovable sample records, demo bots, generated counts, and seeded timeline content are excluded. The existing production database, source identities, OpenViking memory, Hermes brain, Telegram synchronization, and retained client content remain authoritative.
- Automated verification: web and server type checks passed, both production builds passed, all 86 server tests passed, production dependency audits reported zero vulnerabilities, `git diff --check` passed, and both deployment scripts passed shell syntax validation.
- Canary: isolated release `20260902T073200Z` passed identity rejection and acceptance, SQLite integrity, migrations `006` and `007`, Hermes, OpenViking, Studio, Quiz, media range serving, and internal sync authentication. It used the live 54-source database copy and made zero paid model calls.
- Browser acceptance: the exact production image passed desktop and mobile checks for 65 real Topics, Aave topic detail with 39 extracted claims, 12 historical years, 112 visible 2026 timeline rows, 42 unique events, 564 dated references, Timeline evidence links, 54 Sources, exact Transcript, Tweet, Blog post and Your notes filters, retained source text, source-scoped Ask, searchable Ask history, 30 Studio source choices, Creator Reference without demo creators, eight model-answer reveals, responsive navigation, no horizontal overflow, and zero page or console errors.
- Promotion: the live container is `mark-crypto-dashboard:20260902T073200Z` on `127.0.0.1:9330`. SQLite quick check returned `ok`, foreign-key violations were zero, all seven Telegram synchronization jobs were `ready` with a maximum of one attempt, and the production container was healthy with zero restarts.
- Security: production runs as non-root user `dashboard` with a read-only root filesystem, all capabilities dropped, `no-new-privileges`, and loopback-only publication. Missing identity returned HTTP `401` and an approved identity returned HTTP `200` at the origin.
- Recovery: copied the prior deployment definition to `/srv/mark-v2/crypto-dashboard/deploy.pre-20260902T073200Z`, created `/srv/mark-v2/crypto-dashboard/backups/pre-20260902T073200Z/crypto-intelligence.db` with mode `0640`, and retained the stopped predecessor as `crypto-dashboard-rollback-20260811T132229Z` with restart disabled.
- Public regression: unauthenticated `https://crypto.forkedbrain.fyi/` redirects to Cloudflare Access, plain HTTP redirects to HTTPS, `https://intel.forkedbrain.fyi/` remains HTTP `200`, and the protected root site remains unchanged.
- Unchanged scope: no DNS, Cloudflare Access, tunnel, provider, model, Hermes source, OpenViking source, ForkedBrain, legacy VPS, or `intel.forkedbrain.fyi` change occurred.

## 2026-09-02 08:49-09:08 UTC - Evidence and dark-mode completion accepted

- Operator: Codex completing Darshan's approved product-quality pass while preserving Mark's Lovable frontend structure.
- Status: completed and promoted as Crypto Intelligence release `20260902T084905Z`.
- Product scope: added bounded source briefs, clear event explanations, plain-language Ask and inline evidence contracts, clickable citations, real-topic Studio filtering, publishable-format validation, and persistent light and dark themes.
- Architecture boundary: retained the existing React application, Fastify backend, single SQLite database, Hermes brain, OpenViking memory, Telegram synchronization, Cloudflare boundary, and identity model. Added no second database, vector store, agent, provider, scraper, or reasoning layer.
- Automated verification: server and web type checks and production builds passed, all 87 server tests passed, production dependency audits reported zero known vulnerabilities, deployment scripts passed syntax validation, application source contained no Lovable sample data, and `git diff --check` passed.
- Canary: image `mark-crypto-dashboard:20260902T084905Z` passed an isolated canary on `127.0.0.1:9331` against a live database copy. Identity, data counts, SQLite, migrations, Hermes, OpenViking, intelligence, ingestion, Studio, Quiz, synchronization, source briefs, event presentation, timeline takeaways, theme assets, and container hardening passed with zero paid model calls.
- Promotion: production moved to image `mark-crypto-dashboard:20260902T084905Z` on `127.0.0.1:9330`. Mark and Mari identity checks passed. Production contained 66 events, 54 sources, 89 media assets, and seven ready synchronization jobs. SQLite quick and integrity checks returned `ok`, foreign-key violations were zero, and the container was healthy with zero restarts.
- Security: production runs as non-root user `dashboard`, with a read-only root filesystem, all capabilities dropped, `no-new-privileges`, and loopback-only publication. Missing identity returned HTTP `401`.
- Recovery: retained stopped predecessor `crypto-dashboard-rollback-20260902T073200Z`, copied the previous deployment definition to `/srv/mark-v2/crypto-dashboard/deploy.pre-20260902T084905Z`, and created `/srv/mark-v2/crypto-dashboard/backups/pre-20260902T084905Z/crypto-intelligence.db`.
- Public regression: unauthenticated Crypto HTTPS redirects to Cloudflare Access, HTTP redirects to HTTPS, and `intel.forkedbrain.fyi` remains HTTP `200` and unchanged.
- Cost: release acceptance made zero paid model calls.

## 2026-09-02 09:08-09:16 UTC - Release source and recovery mirror archived

- Operator: Codex closing the evidence and dark-mode release.
- Repository: fast-forwarded the tested feature branch into the private `main` branch and pushed the application, tests, deployment definition, runbook, acceptance matrix, handbook, and redacted release snapshot. The implementation commit contains no AI co-author trailer.
- Verification: the pushed `main` branch matched the tested local checkpoint, the worktree was clean, and the committed diff passed whitespace and credential-pattern checks.
- Recovery mirror: streamed a clean `git archive` into a new owner-only server directory, compared all 231 tracked file hashes with the local checkpoint, found an exact match, found no `.DS_Store` or AppleDouble artifacts, and promoted it to `/root/mark-v2-docs/`.
- Recovery: retained the previous documentation mirror as `/root/mark-v2-docs.pre-20260902T084905Z`. No application container, database, memory record, provider, Cloudflare setting, or legacy service changed during this archival step.

## 2026-09-03 13:17 UTC: Literal Lovable component release accepted

- Operator: Codex implementing Mark's explicit requirement that the production frontend match his Lovable build exactly.
- Status: completed and promoted as Crypto Intelligence release `20260903T131714Z`.
- Frontend contract: Topics, Timeline, Prep, Haseeb bot, and Tarun bot use the preserved Lovable component structure, navigation order, labels, typography, layout, controls, charts, generated states, feedback controls, citations, and responsive behavior. Dark mode is the only intentional visual addition.
- Data boundary: all Lovable sample records and mock actions remain excluded. The five screens use the existing production database and API boundaries. Hermes, OpenViking, Telegram synchronization, Cloudflare, ForkedBrain, and the legacy Intel service were not changed.
- Verification: the web production build and dependency audit passed with zero vulnerabilities. `git diff --check` passed, the active frontend scope contains no em dash or en dash characters, all five authenticated production routes returned HTTP 200, and the public Crypto route returned the expected Cloudflare Access redirect.
- Runtime: image `mark-crypto-dashboard:20260903T131714Z` is healthy with zero restarts, runs as user `dashboard`, uses a read-only root filesystem, drops all Linux capabilities, and uses `no-new-privileges`.
- Recovery: retained stopped predecessor `crypto-dashboard-rollback-20260903T131101Z` and verified pre-promotion database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260903T131714Z/crypto-intelligence.db`.
- Cost: release acceptance made zero paid model calls.

## 2026-09-03 16:36 UTC: Exact Lovable final release accepted

- Operator: Codex completing Mark's exact Lovable frontend correction.
- Status: completed and promoted as Crypto Intelligence release `20260903T163620Z`.
- Frontend contract: the production UI exposes only Topics, Timeline, Prep, Haseeb bot, and Tarun bot in Mark's exact order and visible structure. The Lovable shell, typography, spacing, controls, charts, output states, feedback controls, citations, and responsive rules are retained. Dark mode is the only intentional visual addition and light remains the default.
- Data boundary: every seeded record, fake total, mock action, and sample creator response remains excluded. Topics, claims, speakers, dates, sources, counts, and generated outputs use the existing production database and APIs.
- API correction: Topics now returns real claim counts and related tags. Topic detail uses real claims, speakers, source types, date windows, related tags, and stance values.
- Candidate handling: browser interaction exposed a React effect cleanup fault in candidate `20260903T162235Z`. That candidate was superseded immediately and is not an accepted rollback target. Final release `20260903T163620Z` passed the same complete click-through sequence without errors.
- Verification: web production build, server type check, server production build, all 87 server tests, both dependency audits, API contracts, desktop and 390-pixel mobile browser checks, dark-mode switching, horizontal-overflow checks, and credential-pattern checks passed. Browser acceptance produced zero exceptions and zero failed requests.
- Runtime: image `mark-crypto-dashboard:20260903T163620Z` is healthy with zero restarts, runs as user `dashboard`, uses a read-only root filesystem, drops all Linux capabilities, enables `no-new-privileges`, and publishes only on `127.0.0.1:9330`.
- Public boundary: unauthenticated Crypto HTTPS redirects to Cloudflare Access, HTTP redirects to HTTPS, and `intel.forkedbrain.fyi` remains HTTP `200` and unchanged.
- Recovery: verified database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260903T163620Z/crypto-intelligence.db` and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260903T163620Z`. The preferred known-good application rollback is retained as `crypto-dashboard-rollback-20260903T131714Z`.
- Recovery mirror: refreshed `/root/mark-v2-docs/` from the final tracked Git checkpoint, verified every tracked file hash, and retained the previous mirror as `/root/mark-v2-docs.pre-20260903T163620Z`.
- Scope safety: Cloudflare, Hermes, OpenViking, Satoshi, ForkedBrain, and the legacy Intel service were not changed.
- Cost: release acceptance made zero paid model calls.

## 2026-09-04 14:19-14:34 UTC: Response-quality completion accepted

- Operator: Codex completing the behavior, evidence, and response requirements behind Mark's exact five-screen Lovable interface.
- Status: completed and promoted as Crypto Intelligence release `20260904T141918Z`.
- Product scope: added structured Prep and creator workflows, readable evidence presentation, original source links, concise Timeline source context, distinct supporting-source counts, exact source resolution, requested creator output counts and lengths, citation separation, and append-only creator revisions.
- Frontend boundary: Topics, Timeline, Prep, Haseeb bot, and Tarun bot remain the only visible screens. Dark mode remains the only intentional visual addition. No seeded record, mock response, fake count, old dashboard tab, or dummy action was added.
- Canary defects: real Hermes acceptance exposed an internal evidence ID inside one Haseeb draft and a Tarun lookup path that ignored retained Tarun corpus records. Both were corrected before production. Publishable copy now rejects internal IDs, and creator generation explicitly retrieves retained Haseeb or Tarun records alongside topical evidence.
- Automated verification: server and web production builds passed, all 91 server tests passed across 10 files, production dependency audits reported zero known vulnerabilities, deployment scripts passed shell syntax validation, and `git diff --check` passed.
- Browser verification: local, canary, and production builds each passed all 53 Chrome checks across desktop and 390-pixel mobile. Topics, topic detail, Timeline, event evidence, source reading, Prep, Haseeb generation and revision, Tarun blog output, citations, requested lengths, dark mode, overflow, requests, and console behavior passed.
- Real Hermes acceptance: a disposable copied database produced a five-point sourced Prep brief, a Haseeb post and revision, and a 314-word Tarun article with three resolved sources. Test drafts were discarded before promotion. These bounded canary checks used paid model calls; static browser and deployment checks did not.
- Production: image `mark-crypto-dashboard:20260904T141918Z` is healthy with zero restarts on `127.0.0.1:9330`. SQLite quick and integrity checks returned `ok`, foreign-key violations were zero, and production retained 66 events, 54 sources, and 89 media assets.
- Access and edge: Mark and Marimar origin identities returned HTTP `200`; missing identity returned HTTP `401`; public HTTPS redirected to Cloudflare Access; HTTP redirected to HTTPS; `intel.forkedbrain.fyi` remained HTTP `200`.
- Security: the container runs as non-root user `dashboard`, uses a read-only root filesystem, drops all capabilities, enables `no-new-privileges`, and publishes only on loopback.
- Recovery: retained rollback container `crypto-dashboard-rollback-20260903T163620Z`, previous image `mark-crypto-dashboard:20260903T163620Z`, database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260904T141918Z/crypto-intelligence.db`, and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260904T141918Z`.
- Scope safety: Cloudflare configuration, Hermes provider configuration, OpenViking, Satoshi, ForkedBrain, and the legacy Intel service were unchanged.

## 2026-09-04 15:03-15:09 UTC: Creator format state boundary accepted

- Operator: Codex completing the final browser interaction edge found during source review.
- Status: completed and promoted as Crypto Intelligence release `20260904T150300Z`.
- Change: switching Haseeb bot or Tarun bot between tweet and blog now clears incompatible prior output, and completed output renders according to its saved format.
- Verification: server and web builds passed; all 91 server tests passed against a disposable database and live built server; all 54 Chrome checks passed locally, in the isolated production canary, and in production; no first-party request or browser console error occurred.
- Cost: no additional paid model call was made because the accepted Hermes workflows were unchanged.
- Production: image `mark-crypto-dashboard:20260904T150300Z` is healthy with zero restarts, 66 events, 54 sources, and 89 media assets.
- Recovery: retained rollback container `crypto-dashboard-rollback-20260904T141918Z`, previous image `mark-crypto-dashboard:20260904T141918Z`, database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260904T150300Z/crypto-intelligence.db`, and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260904T150300Z`.
- Scope safety: Cloudflare, Hermes, OpenViking, Satoshi, ForkedBrain, and the legacy Intel service were unchanged.

## 2026-09-04 17:41-17:48 UTC: Final Lovable parity and Timeline dossier accepted

- Operator: Codex completing Darshan's instruction to port every visible design element from Mark's freshest Lovable build while retaining the working production backend.
- Status: completed and promoted as Crypto Intelligence release `20260904T174126Z`.
- Frontend scope: retained exactly five visible screens in Mark's order, preserved the approved shell, typography, layout, controls, Timeline density bands, expanded event dossier, Prep experience, Haseeb bot, Tarun bot, creator feedback, citations, and responsive structure. Dark mode remains the only intentional visual addition.
- Evidence behavior: Timeline dossiers now assemble only stored evidence into readable significance, a distinct takeaway, sourced reactions, original source cards, forward-looking points, and next-signal navigation. Duplicate significance text and raw Markdown artifacts are removed. Prep and creator outputs retain the accepted clarity, quotation, counterargument, citation, length, and revision contracts.
- Verification: web and server production builds passed; all 92 server tests passed; all 72 Chrome checks passed locally, in an isolated canary, and after production promotion. Desktop and mobile layouts, every visible route, Timeline color-band filtering, expanded dossiers, readable Prep points, creator outputs, dark-mode contrast, request integrity, console behavior, and overflow passed.
- Production: image `mark-crypto-dashboard:20260904T174126Z` is healthy with zero restarts, 66 canonical events, 54 canonical sources, and 89 media assets. Mark and Marimar origin identities return HTTP `200`; missing identity returns HTTP `401`.
- Security and edge: the container is non-root, read-only, capability-dropped, protected by `no-new-privileges`, and bound only to `127.0.0.1:9330`. Public HTTPS redirects to Cloudflare Access, HTTP redirects to HTTPS, and `intel.forkedbrain.fyi` remains HTTP `200`.
- Recovery: retained rollback container `crypto-dashboard-rollback-20260904T150300Z`, database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260904T174126Z/crypto-intelligence.db`, and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260904T174126Z`.
- Cost and scope: no paid model call was made. Cloudflare configuration, Hermes, OpenViking, Satoshi, ForkedBrain, and the legacy Intel service were unchanged.

## 2026-09-04 18:18-18:24 UTC: Prep generation action restored

- Operator: Codex following Darshan's instruction to restore the missing Prep action while retaining Mark's exact interface.
- Status: completed and promoted as Crypto Intelligence release `20260904T181850Z`.
- Change: restored the visible `Generate with Hermes` button at the bottom right of the Prep input card. The existing endpoint, Enter-key shortcut, result structure, and evidence contracts are unchanged.
- Verification: web and server production builds passed; all 92 server tests passed; both production dependency audits found zero vulnerabilities; all 73 Chrome checks passed locally, in the isolated canary, and after promotion. The browser clicked the restored action and verified five source-backed points, direct quotes, limitations, exact sources, clean formatting, dark mode, and desktop and mobile overflow.
- Production: image `mark-crypto-dashboard:20260904T181850Z` is healthy with zero restarts, 66 canonical events, 54 canonical sources, and 89 media assets. Mark and Marimar origin identities return HTTP `200`; missing identity returns HTTP `401`.
- Security and edge: the container remains non-root, read-only, capability-dropped, protected by `no-new-privileges`, and bound only to `127.0.0.1:9330`. Public HTTPS redirects to Cloudflare Access, HTTP redirects to HTTPS, and `intel.forkedbrain.fyi` remains HTTP `200`.
- Recovery: retained rollback container `crypto-dashboard-rollback-20260904T174126Z`, database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260904T181850Z/crypto-intelligence.db`, and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260904T181850Z`.
- Cost and scope: no paid model call was made. Cloudflare, Hermes, OpenViking, Satoshi, ForkedBrain, and the legacy Intel service were unchanged.

## 2026-09-05 05:14-05:32 UTC: Separate prompt Control Center accepted

- Operator: Codex implementing Mark's request for a place to inspect and fine-tune page-specific generation instructions.
- Status: completed and promoted as Crypto Intelligence release `20260905T051408Z`.
- Frontend boundary: Topics, Timeline, Prep, Haseeb bot, and Tarun bot remain the only numbered navigation entries and retain Mark's approved Lovable layouts. `Control center` is a separate unnumbered utility link near the bottom of the rail.
- Prompt controls: Topics, Prep, Haseeb bot, and Tarun bot expose editable instructions with append-only revisions and restore support. Timeline is visibly evidence-only because it is assembled from stored facts rather than a page generation prompt.
- Safety contract: page instructions can tune organization, emphasis, tone, and output structure. They cannot disable source grounding, citation checks, output validation, or the prohibition on invented claims.
- Topic organization: `Rebuild Topics` is manual, uses one bounded low-reasoning Hermes request, validates proposed groups against exact event IDs, and stores only an organization layer. No source record is changed, and no rebuild occurs during release or in the background.
- Live Satoshi status: production reports 7 received, 7 synced, 0 processing, and 0 failed. The sidebar reads these values from the backend and refreshes them while the page is visible.
- Automated verification: server and web type checks passed, both production builds passed, all 97 server tests passed, deployment scripts passed their own checks, and `git diff --check` passed.
- Browser verification: all 89 Chrome checks passed locally, against the disposable canary, and after production promotion. Every Mark-designed screen, the Timeline dossier, Prep, creator generation, the Control Center, dark mode, desktop and mobile layouts, live status refresh, Markdown rendering, network requests, and console behavior passed.
- Production: image `mark-crypto-dashboard:20260905T051408Z` is healthy on loopback port `9330` with 66 events, 54 sources, and 89 media assets. Migration `008 prompt_controls` is present and all five controls report revision 0 at acceptance.
- Recovery: retained rollback container `crypto-dashboard-rollback-20260904T184636Z`, database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260905T051408Z/crypto-intelligence.db`, and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260905T051408Z`.
- Cost and scope: release acceptance used zero paid model calls. Cloudflare, Hermes provider configuration, OpenViking, Satoshi, ForkedBrain, and the legacy Intel service were unchanged.

## 2026-09-05 06:15-06:23 UTC: Sidebar utility polish accepted

- Operator: Codex refining the visual balance of the separate sidebar utility area.
- Status: completed and promoted as Crypto Intelligence release `20260905T061516Z`.
- Change: Control Center now has a clear interactive row and purpose label, Telegram synchronization uses a compact aligned status card, and Dark mode uses a labeled switch with visible on and off states.
- Scope boundary: Topics, Timeline, Prep, Haseeb bot, and Tarun bot remain the exact five numbered screens. Their design, routes, data, prompts, and behavior were not changed.
- Verification: web type check and production build passed. All 89 Chrome checks passed locally, in canary, and in production across light mode, dark mode, desktop, mobile, navigation, synchronization values, overflow, requests, and console behavior.
- Production: image `mark-crypto-dashboard:20260905T061516Z` is healthy with zero restarts and live status of 7 received, 7 synced, 0 processing, and 0 failed.
- Recovery: retained rollback `crypto-dashboard-rollback-20260905T051408Z`, database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260905T061516Z/crypto-intelligence.db`, and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260905T061516Z`.
- Cost and scope: no paid model call was made. Cloudflare, Hermes, OpenViking, Satoshi, ForkedBrain, and the legacy Intel service were unchanged.

## 2026-09-05 07:21 UTC: Full real-Hermes Control Center QA and guarded release pending

- Operator: Codex completing Darshan's instruction to test the isolated copy comprehensively with paid Hermes requests and finish any defects found.
- Status: pending guarded production promotion after final canary acceptance.
- Planned change: reject incomplete generated topic titles instead of truncating them, add one bounded correction pass for invalid topic organizations, and fix bodyless Control Center actions by sending a JSON content type only when a request body exists.
- Canary boundary: all prompt edits, topic rebuilds, paid Prep and creator generations, revisions, and restart checks use only the disposable copied database on loopback port `9331`.
- Production boundary: the live database, prompt organization, Hermes, OpenViking, Satoshi, Cloudflare, ForkedBrain, and the legacy Intel service remain unchanged until the tested application image is promoted.
- Recovery plan: retain the current production image and container as `crypto-dashboard-rollback-20260905T061516Z`, create a consistent pre-release database backup, and snapshot the deployment definition before promotion.
- Status update: completed and promoted as Crypto Intelligence release `20260905T072131Z`.
- Defects corrected: incomplete topic titles are rejected instead of truncated, invalid topic output receives one bounded correction pass, and bodyless Restore Default and Rebuild Topics actions no longer send a JSON content type.
- Real Hermes proof: 13 user-level paid workflow exercises covered Topics organization, Prep, Haseeb generation and revision, Tarun generation, and page-specific prompt effects. The generated prose was clear, evidence-backed, format-valid, and free of raw Markdown and internal evidence IDs in publishable copy.
- Prompt effect proof: temporary instructions for Prep, Haseeb, and Tarun changed the next real output exactly as requested. All four generated-page controls were restored to their defaults in the disposable canary, and revision history persisted after restart.
- Retrieval proof: the 16-topic organization resolved a selected topic to four exact events, four source records, 20 claims, original URLs, dates, channels, and related tags.
- Failure proof: unknown pages, evidence-only edits, short and oversized instructions, invalid Prep inputs, invalid creator inputs, and revisions without prior output returned the intended HTTP `400`, `404`, or `409` errors without partial writes.
- Automated verification: 98 of 98 server tests, server and web type checks, the web production build, and `git diff --check` passed.
- Browser verification: all 89 checks passed against the final canary and all 89 passed again after production promotion. There were zero first-party request failures and zero browser console errors.
- Production: image `mark-crypto-dashboard:20260905T072131Z` is healthy with 66 events, 54 sources, 89 media assets, default revision-0 controls, and live Telegram status of 7 received, 7 synced, 0 processing, and 0 failed.
- Persistence and security: the production database checksum and counts survived restart. The container remains non-root, read-only, capability-dropped, protected by `no-new-privileges`, and published only on `127.0.0.1:9330`.
- Recovery: retained rollback `crypto-dashboard-rollback-20260905T061516Z`, backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260905T072131Z/crypto-intelligence.db`, and deployment snapshot `/srv/mark-v2/crypto-dashboard/deploy.pre-20260905T072131Z`.
- Scope safety: Hermes configuration, OpenViking, Satoshi, Cloudflare, ForkedBrain, and the legacy Intel service were unchanged. Public Crypto remained Access-protected, and the legacy Intel endpoint remained available.
- Recovery mirror: refreshed `/root/mark-v2-docs/` from the final tracked repository checkpoint, verified all 249 tracked file hashes, and retained the prior generated mirror as `/root/mark-v2-docs.pre-20260905T072131Z`.

## 2026-09-05 08:40-09:05 UTC: Custom Crypto login and Turnstile staged safely

- Operator: Codex implementing Darshan's request for the simplest custom password protection, a design-matched login and transition, and CAPTCHA protection without changing Mark's dashboard.
- Status: application release `20260905T084059Z` is promoted and fully accepted. Public Cloudflare Access removal is intentionally pending real Turnstile credentials and a fresh least-privilege Access token.
- Interface: added a responsive editorial login matching Crypto Intelligence and a restrained workspace-opening transition. Mark's five numbered screens, Control Center, all dashboard styles, data, prompts, and workflows remain unchanged.
- Authentication: added salted scrypt password verification, signed 12-hour sessions, HttpOnly Secure SameSite Lax cookies, anonymous API rejection, generic credential failures, bounded inputs, and 15-minute blocking after repeated failures.
- CAPTCHA: added explicit Cloudflare Turnstile rendering and server-side Siteverify validation with optional hostname and action enforcement. Official Cloudflare test credentials remain installed only while Access is still the public outer layer.
- Verification: 104 of 104 server tests passed; both type checks and production builds passed; both production dependency audits reported zero vulnerabilities; login acceptance passed 22 of 22 in canary and production, including after restart; full browser acceptance passed 89 of 89 in canary and production with zero first-party failures and zero console errors.
- Persistence: the production database checksum survived restart and retained 54 sources, 66 events, and 89 media assets. SQLite quick check returned `ok` and foreign-key check returned no rows.
- Production: active image `mark-crypto-dashboard:20260905T084059Z`, application origin `127.0.0.1:9330`, authentication gateway `127.0.0.1:9331`, and zero dashboard restarts.
- Recovery: retained `crypto-dashboard-rollback-20260905T072131Z`, database backup `/srv/mark-v2/crypto-dashboard/backups/pre-20260905T084059Z/crypto-intelligence.db`, and operator backup `/srv/mark-v2/operator-backups/20260905T084059Z-crypto-custom-login-pre`.
- Cutover guard: do not remove Cloudflare Access while the test widget is installed. First create a real Turnstile widget for `crypto.forkedbrain.fyi`, enable hostname and action checks, verify public HTTPS login, then run the guarded script that removes only Crypto from the existing Access application and automatically restores it on any failed regression check.

## 2026-09-05 09:10 UTC: Custom login repository checkpoint

- Repository: committed and pushed the custom login, Turnstile integration, acceptance suites, guarded deployment scripts, and redacted operations documentation to private `main`.
- Safety: the checkpoint contains no plaintext login password, Turnstile secret, API token, signed session, provider credential, or private client content.
- Recovery mirror: refreshed `/root/mark-v2-docs/` from the final tracked checkpoint, compared all tracked file hashes, and retained the previous generated mirror as `/root/mark-v2-docs.pre-20260905T084059Z`.

## 2026-09-05 09:32-09:55 UTC: Real Turnstile and Crypto Access cutover accepted

- Operator: Codex completing Darshan's approved custom-login cutover with a temporary least-privilege Cloudflare token.
- Turnstile: created a real managed widget restricted to `crypto.forkedbrain.fyi`, installed its site key and owner-only secret, and enabled exact hostname plus `workspace_login` action validation. The temporary API response and process credential were removed locally after final Cloudflare readback.
- Access boundary: removed only `crypto.forkedbrain.fyi` from the existing shared Access application. `forkedbrain.fyi`, `manage.forkedbrain.fyi`, and `manage-realtime.forkedbrain.fyi` remain Access-protected. The current Access policy and all approved members were preserved byte-for-byte at the policy-contract level.
- Public authentication: the custom Crypto login returns HTTP `200`, anonymous private APIs return HTTP `401`, anonymous session state is empty, invalid Turnstile tokens fail closed, and the real widget is not one of Cloudflare's always-pass test widgets.
- Production correction: allowed Cloudflare's injected first-party analytics beacon in the strict Content Security Policy after it became visible outside Access. No dashboard component, workflow, prompt, data record, or visual style changed.
- Verification: all 104 server tests passed; server and web type checks and production builds passed; the isolated canary passed with zero paid model calls; public browser acceptance passed all 89 checks with zero first-party request failures and zero console errors.
- Production: active image `mark-crypto-dashboard:20260905T095230Z`; healthy application origin `127.0.0.1:9330`; authentication gateway `127.0.0.1:9331`; 66 events, 54 sources, 89 media assets, and live Telegram status of 7 received, 7 synced, 0 processing, and 0 failed.
- Persistence and recovery: the production database was unchanged by credential installation and retained SQLite health. Immediate rollback is `crypto-dashboard-rollback-20260905T084059Z`; database backup is `/srv/mark-v2/crypto-dashboard/backups/pre-20260905T095230Z/crypto-intelligence.db`; pre-Turnstile runtime backup is `/srv/mark-v2/operator-backups/20260905T093346Z-real-turnstile-pre`; Access mutation backup is stored in the ignored client secret area.
- Recovery mirror: refreshed `/root/mark-v2-docs/` from the accepted tracked repository, verified all 257 file hashes, and retained the previous mirror as `/root/mark-v2-docs.pre-20260905T095230Z`.
- Remaining operator action: revoke the temporary Cloudflare API token. The production runtime does not use it.

## 2026-10-28 to 2026-11-11 UTC: GPT-6 Astra for Crypto Topics

- Operator: Mark, with Claude preparing the commands and the diagnosis.
- Request: Mark asked for a strong model for Topics and the planned analysis pages.
- Dashboard: operator release `6556d9a` (`ux/topics-tidy-reading@622a8bd`, 28 Oct 20:16 UTC) makes Topics calls name the Hermes task `crypto_topics` and claim extraction `crypto_claims`. With no task settings these use the main model, as before.
- 28 Oct, about 20:17 UTC: backed up `/opt/data/config.yaml` (`config.yaml.pre-crypto-task-models-*`) and set `auxiliary.crypto_topics` and `auxiliary.crypto_analysis` to `openai-api`, `gpt-6-astra`, reasoning `high`. The read-only model check showed both tasks routed to `gpt-6-astra` and the main model unchanged.
- Failure: Hermes sent the reasoning setting as a `reasoning` field on OpenAI's chat completions interface, which rejected every call (`400 Unknown parameter: 'reasoning'`) before the model ran, so these failures cost nothing. From 28 Oct to 11 Nov, Topics actions failed with "Hermes returned an error", and the filing worker paused and retried every 15 minutes. New claims waited unfiled; none were lost.
- 11 Nov, about 20:45 UTC: backed up the config again (`config.yaml.pre-crypto-responses-*`) and set `api_mode: codex_responses` for both tasks. Sorting then worked, but 60-claim grouping at `high` stalled past Hermes's 60-second no-progress window, once after 135 seconds of streaming. Each cut-off also failed a concurrent filing call through Hermes's shared connection, and Hermes's fallback to the main model was rejected for the same `reasoning` field. The stalled attempts spent a few minutes of Astra output.
- 11 Nov, between 21:06 and 21:26 UTC: set `auxiliary.crypto_topics.reasoning_effort` to `medium`. Preview passed with 14 topics from 70 claims and 6 left waiting (the 27 Oct preview on Sol: 11 topics, 9 waiting). Hermes logged the route as `Auxiliary crypto_topics: using openai-api (gpt-6-astra)`.
- Scope: Hermes source, the main provider (`gpt-5.6-sol`, high reasoning), OpenViking, Satoshi, ForkedBrain, Cloudflare and the dashboard database schema were unchanged. Hermes picked up each config change without a restart.
- Rollback: see "Per-task models for the Crypto dashboard" in the runbook. Either backup restores the configuration from before that step.

## 2026-11-11, about 21:30-22:20 UTC: Regrouping waiting claims on Astra cut off

- Operator: Mark.
- After the tidy, Group waiting claims sent 674 claims to GPT-6 Astra at medium reasoning in 60-claim grouping batches. Hermes cut off about half of the calls after 60 seconds without output (`stream stalled`, `produced no output within 60.0s`), its fallback to the main model was rejected for the task's `reasoning` field, and 322 claims went ungrouped. Because that was more than a quarter, the run saved nothing.
- Fix: dashboard branch `ux/topics-astra-batches` (`d2cdbe7`), published through the operator release path. Grouping batches hold up to 30 claims and sorting batches up to 60; a batch Hermes cuts off is split in halves instead of being sent again whole; a regrouping keeps what it grouped and reports the claims Hermes never answered; the filing worker sends up to 20 new claims and 10 waiting ones per call.
- Scope: Hermes configuration, Hermes source and the database schema were unchanged.

## 2026-11-17, about 21:00-21:30 UTC: Direct OpenAI route for long Crypto jobs released

- Operator: Mark, with Claude preparing the release and the commands.
- Approval: on 12 November Mark approved a direct OpenAI route for the site's two long batch jobs, topic sorting (`crypto_topics`) and analysis pages (`crypto_analysis`). Measured gap: Hermes ends any one-off answer that shows no progress for 60 seconds, which no Hermes release changes. Everything else stays on Hermes.
- Key: Mark created a new OpenAI API key for the site and installed it, without displaying it, as the owner-only file `/srv/mark-v2/secrets/crypto-dashboard-openai-key`, with owner and mode copied from the session secret. Its value is not recorded anywhere.
- Definition: backed up the live Crypto compose file (`docker-compose.production.yml.pre-openai-*`), added `OPENAI_API_KEY_FILE` and the read-only mount of the key at `/run/secrets/openai-api-key`, and validated it with `docker compose config -q`.
- First attempt: the release gate's checks (started 21:14 UTC) failed 3 of 210 tests for `ux/openai-direct@854e70f`, all in `topic-analysis.test.ts`. The tests assumed stored evidence passages, and the release-check corpus has none. The gate stopped before any production change. An earlier attempt closed its terminal window before its output could be read, and no release was recorded. Fix: `6a16db6`. The tests now give the claims they use their own wording and passages, and pass on corpora with passages, with none, and with long passages.
- Release: operator release `7d3ddc2` (`ux/openai-direct@6a16db6`, 21:25 UTC) brings analysis pages, cross-category placement for filing and Group waiting claims, and the direct route, which defaults to `gpt-6-astra` at high reasoning for both jobs.
- Verification: Control Center → AI connection showed the key connected, and Test passed for both jobs through OpenAI (`gpt-6-astra`) in 5.5 and 4.8 seconds.
- After release: the first real Topics calls failed at once with `OpenAI 400 invalid_request_error`. OpenAI's JSON mode refuses an input that never says "JSON", and it does not count the instructions. The Test request's input says it; Topics and analysis inputs are data and do not. Nothing was billed or changed, and the filing worker retried every 15 minutes. Fix: branch `ux/openai-json-input`. Every input that does not say JSON ends with a line asking for the JSON answer. OpenAI's refused parameter is now named in the usage record, and the tests' and preview's stand-in OpenAI enforce the rule.
- Scope: Hermes configuration and source, OpenViking, Satoshi and Telegram, ForkedBrain, Cloudflare and the database schema were unchanged. The Hermes task settings for `crypto_topics` and `crypto_analysis` remain and apply only to a job switched back to Hermes.
- Rollback: switch a job back to Hermes in Control Center, or remove the route as in the runbook ("Direct OpenAI route for long Crypto jobs"); `mark-dashboard-release operator revert` (in tmux) restores the previous release, `e969856`.

## 2026-11-17 to 2026-11-18 UTC: JSON fix, plain analysis voice and asking from topic pages released

- Operator: Mark, with Claude preparing the releases and the commands.
- `248d557` (`ux/openai-json-input@1628881`, 17 Nov 21:40 UTC): every OpenAI input that does not say JSON ends with a line asking for the JSON answer (see the entry above). Verification: Group waiting claims ran through OpenAI and placed 31 of 106 waiting claims, 22 of them in topics filed under another category; 75 kept waiting.
- `be67337` (`ux/analysis-plain-voice@17f464e`, 18 Nov 00:32 UTC): a new default Topic analysis instruction and fixed rules for a plain, direct voice. Pages write about the topic, never about the material behind it; a check asks for a rewrite when the thesis or a point does.
- `cc488c5` (`ux/topic-ask@0e5dcbd`, 18 Nov 14:55 UTC): highlighting a passage on a topic page offers Ask, which opens a side panel (a bottom sheet on phones). Hermes answers through its agent session from the topic's claims and evidence, as the Ask page does, and each answer is saved to Ask history. The release also sharpens the analysis rules: figures that change over time are dated, a word with two meanings gives way to the specific one, and pushback must be a real objection from the claims.
- 18 Nov: Mark saved revision 4 of the Topics instruction in Control Center (titles carry the number, date or tension that makes a topic matter, worded the way it would be said out loud). Its text is in Control Center's change history.
- Verification: each release passed the release gate's checks before it went live.
- Scope: Hermes configuration and source, OpenViking, the AI connection settings, Cloudflare and the database schema were unchanged.
- Rollback: `mark-dashboard-release operator revert` (in tmux) restores the previous release.

## 2026-11-18 UTC: Duplicate topics released and first run

- Operator: Mark, with Claude preparing the release and reviewing the result.
- `10c8eed` (`ux/topic-merge@2050186`, 18 Nov 16:33 UTC): Duplicate topics in Control center. One request reads every topic and proposes merges, related groups and likely mistranscribed names; each proposed merge is checked against all of its claims; Mark applies the merges he ticks, and the last apply can be undone. Claim matching also joins a claim about the same specific event, proposal, product, deal or argument when it comes from a different angle.
- Data: new `generation_meta` keys `topics.merge.proposal` (the preview) and `topics.merge.previous` (what undo restores), the `app_settings` job key `topics.merge.job`, and two optional fields in the Topics organization, `forward` (old topic links) and `related`. No schema change.
- Verification: the first search ran from 17:08 to 17:21 UTC on 341 topics through the direct OpenAI route, with 10 calls and no failures. It proposed 9 merges, all confirmed by the check, plus 80 related groups and 4 likely mistranscribed names. Claude reviewed it against about 25 duplicate sets found by hand: the 9 merges were right, but the first pass linked most of the other sets as related instead of proposing them, so its rules were loosened in the next release.
- Rollback: Undo the last merge in Control center restores the topics of the latest apply; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `cc488c5`; topics already merged stay merged, and old links stop forwarding.

## 2026-11-18 UTC: Wider duplicate search released and second run

- Operator: Mark, with Claude preparing the release and reviewing the result.
- `74ae4d5` (`ux/topic-merge-wider@2425d13`, 18 Nov 17:50 UTC): the duplicate finder proposes a merge for different angles or findings of one event, proposal, report or argument and leaves doubtful ones to the check; related groups are for different stories about one subject. No data or schema change.
- Verification: the second search ran from 18:05 to 18:25 UTC on the same 341 topics, with 59 calls on the direct OpenAI route and no failures. It proposed 47 merges confirmed by the check, turned down 13 after reading every claim, linked 63 related groups and listed 5 likely mistranscribed names. Claude reviewed it against the hand-found duplicate sets: 17 of 23 now merge, the check's three refusals (quantum, the yen pair, Friend.tech) hold up, and 4 merges were marked to untick because their new title described only one or two claims of a mixed topic. The preview waits for Mark to apply it.
- Rollback: `mark-dashboard-release operator revert` (in tmux) restores `10c8eed`.

## 2026-11-18 UTC: Topic titles released, merges and new titles applied

- Operator: Mark, with Claude preparing the release, reviewing the previews and applying what Mark approved.
- `46185e6` (`ux/topic-titles@0976b47`, 18 Nov 21:36 UTC): titles and context lines name a person by full name, or by name and firm, never by a bare first name, and a check refuses a name that the claims and their source titles never give (`title_names`, `dek_names`). Refresh titles in Control center proposes new wording for existing topics; Mark applies the titles he ticks, and the last apply can be undone.
- Data: `generation_meta` keys `topics.titles.proposal` (the preview) and `topics.titles.previous` (what undo restores), and the `app_settings` job key `topics.titles.job`. No schema change.
- Verification: the first title refresh ran from 21:51 to 22:33 UTC on 341 topics through the direct OpenAI route, with 61 calls: 277 new titles, 61 kept and 3 without a usable answer.
- 22:41:12 UTC: Mark applied 43 of the 47 merges from the second duplicate search, taking Topics from 341 to 284; the 4 marked to untick were left out.
- 22:41:39 UTC: Mark applied 186 of the 277 new titles. 78 belonged to topics that the merges had just changed and were skipped; 13 were unticked after review.
- 22:49:51 to 22:58:16 UTC: Group waiting claims read 75 waiting claims with 4 calls. 6 joined existing topics, 4 formed 2 new topics, and 65 still wait for another claim that shares their story. Topics: 286.
- Rollback: Undo the last title refresh and Undo the last merge in Control center; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `74ae4d5`.

## 2026-12-09 UTC: Second title refresh and two analysis pages rewritten

- Operator: Mark, with Claude running the preview, reviewing it and applying what Mark approved.
- 19:18 to 19:33 UTC: Refresh titles read 286 topics with 46 calls on the direct OpenAI route: 55 new titles, 229 kept and 2 without a usable answer.
- Review: 20 new titles were left unticked. 13 narrowed a whole topic to one of its claims (the 42-claim Kelp exploit topic to one Aave pool's utilization, for example), 4 replaced a name Mark knows by one name with "a guest", and 3 read worse. Branch `ux/topic-title-scope` changes the rules behind the first two kinds.
- 19:53:09 UTC: Mark applied the other 35, mostly bare first names removed and surnames given in full.
- Analysis pages: the two pages left out of date by the merges were rewritten one topic at a time, the Kelp exploit topic from all 42 claims (19:38 to 19:44 UTC) and the USD0++ topic from all 19 (19:48 to 19:51 UTC). 8 topics have pages, and none is out of date.
- Scope: no release, configuration or schema change.

## 2026-12-09 UTC: Whole-topic titles released and third title refresh

- Operator: Mark, with Claude preparing the release, reviewing the preview and applying what Mark approved.
- `728442d` (`ux/topic-title-scope@36d0075`, 9 Dec 20:22 UTC): titles cover their topic as a whole rather than one side point, merged titles cover each merged part, and Refresh titles keeps a title that already does. The refresh now reads each topic's claims in turn from every source, with each source's claim count. Haseeb, Tarun, Hasu and Vitalik may be named by one name. No data or schema change. The helper reported health passed; the published `dashboard/` and `docs/` trees match the reviewed branch.
- Verification: Refresh titles ran from 20:24 to 20:49 UTC on 286 topics with 40 calls on the direct OpenAI route: 93 new titles, 193 kept, none without a usable answer. Most of the new titles replaced a side point with the topic's main story, and the Ethena and TEE topics lost their last bare first names.
- Review: 24 were left unticked. 5 misstated something (a figure credited to the wrong source, a speaker's line credited to someone else, a proposal's mechanism called an opinion), 9 dropped something the current wording had (Stani Kulechov's "$500B–$1T", Mantle's "$38 billion"), 5 joined two unrelated claims, and 5 reworded without gaining anything.
- 21:07:38 UTC: Mark applied the other 69. Topics: 286, with no duplicate titles; analysis pages unchanged (8 written, none out of date).
- Next: Mark found titles that name a project a reader may not know ("Metric cuts arbitrage losses…"). Branch `ux/topic-title-explain` adds a rule to say what such a name is.
- Rollback: Undo the last title refresh in Control center; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `46185e6`.

## 2026-12-09 UTC: Name descriptions released and fourth title refresh

- Operator: Mark, with Claude preparing the release, reviewing the preview and applying what Mark approved.
- `c28d7d8` (`ux/topic-title-explain@ce210da`, 9 Dec 21:12 UTC): a title says what a name is when a well-read crypto investor may not know it, in a few words from the claims or source titles ("oracle-based DEX Metric"), and may run to 16 words and 100 characters for it; when even that is not enough, the context line says it. No data or schema change. The helper reported health passed; the published `dashboard/` and `docs/` trees match the reviewed branch.
- Verification: Refresh titles ran from 21:18 to 21:43 UTC on 286 topics with 41 calls on the direct OpenAI route: 133 new titles, 153 kept, none without a usable answer. Descriptions for projects and firms for people read well ("Solana DEX Drift's $285M exploit…", "Bridge's Zach Abrams…").
- Review: 52 were left unticked. 18 replaced a named person whose firm the research does not give with "a guest" (Felipe Montealegre and Juan Leon three times each), 9 dropped the figure or fact the title was built on to make room, 3 misstated what a claim is, 13 got vaguer and 9 read awkwardly. Branch `ux/topic-title-people` changes the rule so a person keeps their full name and room comes from tighter wording, and adds a check for dropped names.
- 10 Dec 01:23:39 UTC: Mark applied the other 81. Topics: 286, with no duplicate titles; analysis pages unchanged (8 written, none out of date).
- Rollback: Undo the last title refresh in Control center; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `728442d`.

## 2026-12-10 to 2026-12-16 UTC: Full names for people released and fifth title refresh

- Operator: Mark, with Claude preparing the release, reviewing the preview and applying what Mark approved.
- `740569a` (`ux/topic-title-people@7428a76`, 10 Dec 17:44 UTC): a person keeps their full name in a title, with a firm or role only when the claims or source titles give it, and is never replaced with "a guest"; room for saying what a name is comes from tighter wording, never from dropping the figure, name or fact the title is built on. Refresh titles refuses a rewrite that drops a full name the current wording gives and the claims confirm, and asks again once. No data or schema change. The helper reported health passed; the published `dashboard/` and `docs/` trees match the reviewed branch (checked again on 16 Dec).
- Verification: Refresh titles ran on 16 Dec from 01:23 to 01:34 UTC on 286 topics with 40 calls on the direct OpenAI route: 43 new titles, 243 kept, none without a usable answer.
- Review: 9 were left unticked. 2 dropped something the current wording had (the Kelp context line lost how the exploit was resolved; the Moonwell title lost Youngblood), 2 paired unrelated items (DePIN, Web3), 2 read vaguer or clunkier (Citrini, Stripe), 1 called USD0++ a bond and credited the view to guests, 1 called Friend Tech a "Group platform", and 1 put back a transcript's misspelling, "Michael Nado" for Michael Nadeau.
- 03:33:32 UTC: Mark applied the other 34.
- Next: the "Michael Nado" title led to a check of names in the claims. 17 claims carry a transcript's misspelling, 12 of them "Nado" from one cleaned Bankless transcript, because claims copy names exactly as a source writes them. Branch `ux/name-corrections` adds Name spellings: a list of corrections, a reviewed preview and an undoable apply that never changes quotes or sources.
- Rollback: Undo the last title refresh in Control center; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `c28d7d8`.

## 2026-12-16 UTC: Name spellings released and first correction

- Operator: Mark, with Claude preparing the release, reviewing the preview and applying what Mark approved.
- First attempt (`ux/name-corrections@ca9a711`): the release checks failed in the new name test, which borrowed a fixture source that the checks database does not have. Nothing was published; the site stayed on `740569a`. The test now adds its own source and uses invented names (`381f164`).
- `d67da38` (`ux/name-corrections@381f164`, 16 Dec 04:42 UTC): Name spellings in Control center, a list of wrong → right spellings with a names list to copy into ElevenLabs keyterms and the transcript cleanup script, a preview of every whole-word match in what the site wrote from its sources, an apply of the ticked matches that never changes quotes or sources, undo, and a note beside the quotes of corrected claims on topic pages and the timeline. No schema change; the list is in `app_settings` and the preview, undo record and notes in `generation_meta`. The helper reported health passed; the published `dashboard/` and `docs/` trees match the reviewed branch.
- Verification: Find wrong spellings on the live site found 76 places in 25 claims and 4 topics, and no analysis page with a wrong spelling.
- Review: 27 of the 29 "Layer" matches are real uses (Layer 1, Layer 2, X Layer, Spark Liquidity Layer, Bank Connectivity Layer) and were left unticked.
- 04:51:08 UTC: Mark applied the other 49: Nado → Nadeau 30 (12 claims from one cleaned Bankless Hyperliquid transcript with their explanations, a headline, a named entity and the wording of 4 topics), Layer → Lighter 2 (a Chopping Block claim and its explanation), Metadau → MetaDAO 4, Athena → Ethena 4, Salana → Solana 7, Polymarkets → Polymarket 2. A second search found only the 27 real uses of "Layer" and was discarded. Topics: 286. Searching "Nadeau" finds his claims, and corrected claims carry the note beside their quotes.
- Found while reviewing: 93 claims from sources added 6 August to 9 September still keep the explanation copy the source processor stored before 21 September (the claim, "Source evidence:" and the raw quote) in `detailed_content`. All 93 have reviewed explanations, which topic pages and the timeline show (checked for all 93), but Studio still reads the old copy. One quote, from the Toe (Theia) Galaxy episode, runs past the transcript into the source's details; it is the only one of the 1,354 research claims. 43 quotes from two early auto-transcripts carry timestamps and were left as they are. Branch `ux/text-repairs` adds the repair and stops new quotes from reaching a source's details.
- Rollback: Undo the last correction in Control center; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `740569a`.

## 2026-12-16 UTC: Stored text repairs released and run

- Operator: Mark, with Claude preparing the release, reviewing the repairs and applying what Mark approved.
- `ce31fe3` (`ux/text-repairs@671048a`, 16 Dec 05:35 UTC): Stored text repairs in Control center, which lists claims whose stored explanation is still the copy the source processor made before 21 September (the claim, "Source evidence:" and the raw quote) and replaces it with the claim's reviewed explanation, and quotes that run past a transcript into the source's details and cuts them at the details heading, keeping the evidence fingerprint. A repair is blocked when there is no reviewed explanation or under 25 characters of quote would remain; the last repair can be undone. The source processor no longer offers a source's metadata, chapters, links or evidence status as passages and refuses a quote that holds a details heading or field. No schema change; the undo record is `text.repairs.previous` in `generation_meta`. The helper reported health passed; the published `dashboard/` and `docs/` trees match the reviewed branch (checked again 16 Dec 06:42 UTC).
- 05:36:47 UTC: Mark applied all 94 repairs: the 93 old explanation copies and the Toe (Theia) Galaxy quote, which now ends at the transcript's last line ("…41:06 2029.") on its topic page and the timeline. The 43 timestamped quotes were left as they are.
- Rollback: Undo the last repair in Control center; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `d67da38`.

## 2026-12-16 UTC: Podcast transcript script, names check and model replacement (outside the repository)

- Operator: Mark, with Claude editing the script in Mark's browser after Mark approved each change. The script is the Apps Script project "Podcast Transcription" bound to Mark's Podcast sheet; it transcribes playlist videos with ElevenLabs, cleans them with OpenAI and writes the Doc and PDF that Mark sends to Satoshi. It is not in this repository and holds its keys in its own script properties.
- 16 Dec, about 01:00 UTC: a names check before cleaning. It reads the video's title, channel and description, an optional NAMES tab and the whole transcript, fixes misspelled speaker labels, gives every cleaning part the settled spellings, and writes what it fixed and what to check in column H (Names).
- Found 06:27 UTC from Mark's screenshot of column H: OpenAI shut down `gpt-5-mini`, the script's only model, on 11 December, so every OpenAI step had failed since: speaker names (quietly), the names check and cleaning. Nothing after row 239 had been cleaned; rows 240–242 and 245–247 had turned red on the error and rows 243–244 on a separate ElevenLabs download failure.
- 16 Dec, about 06:41 UTC: the script moved to `gpt-6.1-terra`, OpenAI's listed replacement, at the same low reasoning. OpenAI errors are now one line. A request OpenAI turns away (401, 403, 404, 429) holds the episode rather than skipping its names check; a names check skipped that way is done again, and an episode with no speaker names looks for them once more. Rows 240–247 were set back to Not Started at 06:42 UTC to resume from their saved transcripts.
- Verification: the 06:45 UTC run finished row 248 on the new model (Doc and PDF written, column H "No name fixes needed", clean text) and ran the names check on row 249 (eight fixes, among them Project 11 → Project Eleven, Fossil → FOCIL, secp256k1). The other rows go through three at a time.
- Rollback: reverse the edits in the script editor (the names check is the `checkNames_` step at the top of `cleanJob_` and the functions after it; the outage handling is the last block of the file). Saved edits create no versions, so there is no earlier copy to restore, and no reason to return to a model OpenAI no longer serves.

## 2026-12-16 UTC: Try extraction released

- Operator: Mark, with Claude preparing the release.
- First attempt (`ux/extraction-trial@75af0b0`): the release checks failed in the server API test, which still expected two AI jobs. Claude had not run it: it needs a running server, so the local suite skips it. Nothing was published; the site stayed on `ce31fe3`. The test now expects claim extraction as the third job and checks Try extraction's routes (`2b71bca`); both tests were run against a local test server before the second attempt.
- `a61b510` (`ux/extraction-trial@2b71bca`, 16 Dec 07:06 UTC): Try extraction in Control center, which runs claim extraction again on a source already on the site through OpenAI direct and lists the claims beside the stored ones, saving nothing to the research; and claim extraction as a third AI connection job, on Hermes by default as before. No schema change; trial runs are kept as `claims.trial` in `app_settings`. The published `dashboard/` and `docs/` trees match the reviewed branch.
- Verification, 07:10 UTC: the AI connection reports the key present and three jobs, claim extraction on Hermes (`gpt-5.6-sol`, unchanged) and topics and analysis pages on OpenAI direct (`gpt-6-astra`); Try extraction is idle with no runs; 178 sources have claims to try.
- Next: Mark approved adding OpenAI's current models (`gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6.1-terra`) so the comparison can include them. Deploying that change from `ux/extraction-trial@aed9080` was refused by the helper because the branch predated `a61b510`, so it was rebuilt on `ux/current-models`.
- Rollback: `mark-dashboard-release operator revert` (in tmux) restores the previous release, `ce31fe3`; nothing in this release needs undoing in the data.

## 2026-12-16 UTC: OpenAI's current models released, claim extraction compared and switched

- Operator: Mark, with Claude preparing the release, running the comparison and switching the route Mark approved.
- `58028f3` (`ux/current-models@32262be`, 16 Dec about 07:17 UTC): `gpt-6.2-astra`, `gpt-6.2-sol` and `gpt-6.1-terra` join `gpt-6-astra` and `gpt-5.6-sol` as models any AI connection job and Try extraction can use. No default changed. The published `dashboard/` and `docs/` trees match the reviewed branch.
- Comparison, 07:19 to 08:09 UTC: Try extraction ran five episodes already on the site (Rollup-Boost with Hasu and Robert Miller; Bridge's acquisition by Stripe; The Chopping Block on USD0; Bits + Bips on AI jobs; the Aave and Sky founders; 37,000 to 70,000 characters, 23 parts in all) on each of the three new models at high reasoning: 69 calls, no failed part, about $3.16 at standard prices. Claims: 88 on `gpt-6.2-astra`, 88 on `gpt-6.2-sol`, 87 on `gpt-6.1-terra`, against 89 stored (Hermes, `gpt-5.6-sol`). Claims whose subject is "a speaker", "the interview" or similar: 0, 2, 37 and 22 (19 of 24 stored claims on the Aave and Sky episode). Cost per episode: 44, 13 and 7 cents; time per episode: 2.3, 2.5 and 3.7 minutes. Two attributions were checked against the transcripts (Guy and Robert on USD0's bond value; "Tom Dunleavy", named once in the Bits + Bips introduction), both correct. The panel keeps the last 12 runs.
- About 08:14 UTC: Mark chose `gpt-6.2-astra`. Claim extraction now runs through OpenAI direct with `gpt-6.2-astra` at high reasoning (saved and audited as `ai.routes`); the connection test passed through OpenAI in 9.6 seconds. Topics and analysis pages are unchanged (`gpt-6-astra`, high). Claims already on the site are unchanged.
- Rollback: switch Claim extraction back to Hermes in AI connection; `mark-dashboard-release operator revert` (in tmux) restores the previous release, `a61b510`.

## 2026-12-16 UTC: Transcript feed released and connected

- Operator: Mark, with Claude preparing the release and the setup steps. Mark created the Google service account and its key and shared the sheet and folders himself; Claude never handled the key.
- `097793d` (`ux/transcript-feed@b2c6901`, 16 Dec 14:45 UTC): the Transcript feed in Control center (dashboard README, "Transcript feed"). The published `dashboard/` and `docs/` trees match the reviewed branch.
- About 18:30 UTC: Mark created the service account `transcript-feed` in an existing Google Cloud project of his, shared the Podcast sheet with it as an editor and the transcript folders as a viewer, copied the JSON key to `/srv/mark-v2/secrets/crypto-dashboard-google-sa.json` with `scp`, and ran the RUNBOOK block: the key file took the session secret's owner and mode, the check printed only `service_account` and the account's address, the definition gained `GOOGLE_SERVICE_ACCOUNT_FILE` and its read-only mount (previous copy kept as `.pre-google-*`), was valid, and the site was recreated. Claude asked Mark to delete the downloaded copy on his computer; that is not confirmed here.
- About 18:40 UTC: Mark connected the sheet in the panel. First reading: 256 rows, 148 ready to send, 6 with names to check, 3 already on the site, 68 marked YES, 31 not finished. The transcript files checked (the oldest Word files and the newer Google Docs) are in the shared DOCS FILES folder. About ten of the ready episodes are not about crypto, so Mark asked for a way to keep them off the site (a Skip button, released next).
- Rollback: `mark-dashboard-release operator revert` restores `58028f3`; removing the key follows the RUNBOOK ("Transcript feed: Google service account").

## 2026-12-16 UTC: Skip released, the backlog sent from the sheet

- Operator: Mark, with Claude preparing the release and, at Mark's request, skipping and sending episodes in Mark's signed-in browser.
- `ccb5398` (`ux/feed-skip@f72d2bf`, 16 Dec 18:55 UTC): Skip and Undo beside each ready or held episode in the Transcript feed, so an episode stays off the site without changing the sheet (dashboard README, "Transcript feed"). No schema change; skips are `feed.skipped` in `app_settings`. The first deploy attempt was refused because it was not run inside tmux; the second, in the existing `release` session, reported health passed. The published `dashboard/` and `docs/` trees match the reviewed branch.
- About 19:00 UTC: 11 episodes that are not about crypto were skipped (sheet rows 133, 137, 142, 151, 154, 157, 161, 203, 204, 208 and 242), leaving 137 ready.
- From about 19:00 UTC: Mark sent the first 25 and row 241 (Vitalik's TED talk). The five held rows (240, 245, 249, 255, 257) were sent by their keys after Mark approved; in row 240's Doc the names check's "Wi-Fi → YFI" was checked against the transcript and is right (Yearn's YFI). From 19:19 to 19:30 UTC Mark sent the rest.
- State at 19:45 UTC: 142 episodes sent in all, 25 of them already sources and marked YES (93 YES rows), 117 on their way through the import queue; 1 ready, 11 skipped, 3 already on the site, 31 not finished. Processing: 160 sources, 149 ready and 11 waiting; 14 sources and 213 claims have been extracted on `gpt-6.2-astra` since the 08:14 switch.
- Rollback: `mark-dashboard-release operator revert` restores `097793d`; a skip is undone in the panel.

## 2026-12-16 UTC: Re-extract claims prepared (not yet released)

- Operator: Mark, with Claude preparing the branch. Mark approved re-extracting the claims made before the switch to `gpt-6.2-astra`, so the research comes from one model and one set of instructions, and giving claim extraction the names list.
- Branch `ux/reextract-claims`: Re-extract claims in Control center (dashboard README, "Re-extract claims"); the names list in claim extraction (README, "Name spellings"); funding rounds that follow a replaced claim to the claim still reporting them; replaced claims left out of the graph, facets and brief counts. Schema migration 011 widens `event_editorial.kind` to allow `replaced`; compatibility review and the backup before switching: RUNBOOK, "Re-extract claims and schema migration 011". The deploy needs `--allow-schema-change`.
- Scope on the live site at 19:20 UTC: 135 sources processed before the switch (9 September to 10 November), 1,288 claims from 352 parts. None of their claims carry notes; all 53 notes are on the migrated archive, which is never touched. Estimate at the Try extraction rate on `gpt-6.2-astra` (about 10 cents and half a minute a part): about $35 and 3 hours.
- Isolated verification: the server suite passes except the 14 tests in 9 files that need the release-check database or a running server, as before; the new tests cover scope, reading, failure and pause, preview, switch, undo, a source changed after it was read, and the names list. On a disposable copy of the local test database with a stand-in for OpenAI, a run read three seeded sources, and the switch and the undo were made through the panel: the source page, search and brief counts followed the switch, the replaced claims still opened, undo put every kind, date, fingerprint and count back, and `PRAGMA integrity_check` and `foreign_key_check` were clean. No live claim was changed.
- First deploy attempt (`ux/reextract-claims@2c03b1f`, 19:50 UTC): the release checks failed in the two tests that count the database's migrations (dashboard and API), which still expected ten. Claude had not run them: they need the release-check database. Nothing was published; the site stayed on `ccb5398`. Both now expect migration 011; a local test server reports the eleven migrations and no foreign key errors.
- Rollback once released: Undo the switch in the panel; `mark-dashboard-release operator revert` restores `ccb5398` and leaves migration 011 in place, which the older code reads correctly.

## 2026-12-16 UTC: Re-extract claims released and started; names list grown

- Operator: Mark, with Claude preparing the release and, after Mark approved each step, starting the run and saving the names in Mark's signed-in browser.
- `e58b7e6` (`ux/reextract-claims@80a38a7`, 16 Dec about 20:04 UTC): Re-extract claims and the names list in claim extraction, deployed with `--allow-schema-change` after the compatibility review in the RUNBOOK. The helper reported health passed; the backup is under the release's operator folder on the host. The published `dashboard/` and `docs/` trees match the reviewed branch.
- Verification on the live site after the release: the site reports migrations 001 to 011 and no foreign key errors; `replaced_claims` 0 and `archived_source_records` 7 in the brief counts. The panel's scope: 135 sources, 1,288 claims and 352 parts, estimated at $33.60 and 176 minutes from the four Try extraction trials.
- 20:07:22 UTC: the run started.
- 20:34:59 UTC: 18 entries added to the names list (now 26 corrections and 23 names): Kobe → Cobie, DeFi Llama → DefiLlama, PumpFun and Pump Fund → Pump.fun, Jano → Yano, Bits and Bips → Bits + Bips, Sailor → Saylor, Chris Berkins → Chris Perkins, Mobassian and Mobassien → Mauboussin, Kopelman → Köppelmann, Radium → Raydium, Santhi → Santi, Starquare → StarkWare, CCCDP → CCTP, Divya Siddharth → Divya Siddarth, credit sweeps → Credit Suisse, hymns and hers → Hims & Hers. Parts read after that time use them.
- Progress at 22:39 UTC: 80 of 135 sources and 263 of 352 parts done, 988 new claims, no failed source, $25.65 spent of a projected $34.33. The old claims stay live until Mark switches.
- Rollback: before the switch, Discard in the panel drops the run's claims; after it, Undo puts the old claims back. `mark-dashboard-release operator revert` restores `ccb5398` and leaves migration 011 in place, which the older code reads correctly.

## 2026-12-16 UTC: Topics Today, Browse and topic page prepared (not yet released)

- Operator: Mark, with Claude preparing the branch. Mark approved the Library as the way to browse, Today as the landing view and the reworked topic page, from the design review on the same day.
- Branch `ux/topics-library`: Topics opens on Today and has a Browse view with shelves, sections and, on wide screens, a preview with keyboard moves; topic pages lead with the argument, collapse the evidence by source on long topics and link to Prep (dashboard README, "Today, Browse and the topic page"). Website only: no server, setting or schema change. The browser acceptance script follows the new Browse rail.
- Isolated verification: the website typechecks and builds. On a disposable copy of the local test database seeded with 26 topics, five analyses and today's dates, the three pages were looked at in light mode at 390, 1024 and 1440 pixels and in dark mode at 1440, and checked at 390, 768, 1024, 1280 and 1440 pixels for sideways overflow (none) and console errors (none); a cited claim opened its closed source, was outlined and scrolled into view; j moved the selection and Enter opened the selected topic; a bookmark set from the preview and cleared with the b key was saved both times. No live data was used.
- Rollback once released: `mark-dashboard-release operator revert` restores the release before it; nothing in the data changes.

## 2026-12-16 UTC: Topics revised before release: Today view removed (not yet released)

- Operator: Mark, with Claude preparing the branch. Mark dropped the Today view and the biggest-stories list: new sources arrive in batches, not daily, so a day-based landing would usually be empty and the biggest-stories list would rarely change.
- Branch `ux/topics-library`, a second commit on top of `e91ef3c`: Topics opens on Browse with the newest additions first; the Today view and the New today, New this week and Big stories shelves are gone (Most claims stays as a sort); the header gives the date claims were last added and how many topics gained claims that day; a topic page's position and Next follow the same newest-first order. Links that carry `view` or a removed shelf open the full list. Website only: no server, setting or schema change. The browser acceptance script opens on Browse and finds the first section after the four shelves.
- Isolated verification: the website typechecks and builds. On the same disposable seeded test database, with its newest sources moved back four days, the header read "Claims last added Dec 13, 2026, to 6 topics." and matched the topics data; the first row was the most recently added topic; Most claims was kept in the address and the default sort left it clean; five older link forms opened all 26 topics; the Topics steps the browser acceptance script takes (first section, All sections, first topic link) were repeated and passed; j moved the selection and Enter opened it; a topic's position and Next matched newest-first order and its back link opened its section; a bookmark set from the preview saved and the b key cleared it; no sideways overflow at 390, 768, 1024, 1280 and 1440 pixels in light and dark mode, and no console errors. Browse was looked at in light mode at 390 and 1440 pixels and in dark mode at 1440. No live data was used.
- Rollback once released: unchanged, `mark-dashboard-release operator revert`.

## 2026-12-16 UTC: Topics Browse and topic page released

- Operator: Mark. `ee90e49` (`ux/topics-library@1c3ec53`, 23:01:09 UTC, "Topics: Browse and topic page"): the website, its README, the browser acceptance script and this log; no server, setting or schema change.
- The release restarted the site while the re-extraction was still reading sources. The run continued after the restart and finished at 23:25:07 UTC with no failed source.
- Verification on the live site: `satoshi-dashboard` is `ee90e49`, its `dashboard/` and `docs/` trees match `1c3ec53`, and no other path changed since `e58b7e6`; `/api/health` reports ok; Topics opens on Browse with the newest additions first, the header read "Claims last added Dec 16, 2026, to 279 topics." and the shelves are All, Bookmarked, Not yet read and Read; a topic page showed "1 of 43 in AI & agents" with Next, a back link to its section, its 6 claims and Prep from this topic, with no sideways overflow at 1342 pixels.
- Rollback: `mark-dashboard-release operator revert` restores `e58b7e6`.

## 2026-12-16 UTC: Re-extract claims finished and switched

- Operator: Mark, with Claude checking the run and, after Mark approved it, pressing Switch in Mark's signed-in browser.
- 23:25:07 UTC: the run finished. 135 of 135 sources ready, none failed, 352 parts in 359 calls, $33.41 by the panel's estimate ($33.60 estimated at the start). Preview: 1,288 claims became 1,303; claims that open with an unnamed speaker went from 107 to 42; 109 sources kept the same number of claims, 17 gained 26 and 9 lost 11, and none went to zero. By category, before and after: DeFi 227 and 249, Markets & trading 153 and 227, Chains & infrastructure 196 and 192, AI & agents 133 and 106, Tokens & governance 91 and 96, Venture 60 and 73, Stablecoins 85 and 65, Payments 72 and 65, Regulation & policy 45 and 65, Institutions & TradFi 64 and 52, Macro 64 and 46, Tokenization & RWAs 52 and 44, Security & exploits 46 and 23. Spot checks: most of the Stablecoins drop is the USD0 Chopping Block episode, whose claims the old run had all filed under Stablecoins and the new run spreads, mostly to DeFi; the Bitget hack stays under Security & exploits while the reopening of redemptions moved to Markets & trading. That episode is stored as two sources (a .txt and a .docx).
- Pre-switch copy: the RUNBOOK's `sqlite3` commands failed because the host has no `sqlite3` command, leaving the empty folder `pre-reextract-switch-20261216T233802Z` in the dashboard's backups folder. Mark then took the copy with Python's SQLite backup, the release helper's own method and now the RUNBOOK's, at 23:41:18 UTC (`pre-reextract-switch-20261216T234118Z`, eight minutes before the switch); its quick check printed `ok`.
- 23:49:59 UTC: Switch, 135 sources, 1,288 claims replaced by 1,303. For about seven minutes before that it answered "Wait a minute" while Topics filed claims from newly processed sources, and it went through between filing runs. Verification: the brief counts 1,288 replaced claims; the reconciliation report lists migrations 001 to 011 and no foreign key errors; a switched source (the newsletter on the Bitget hack) lists its 25 new claims. `PRAGMA integrity_check` on the live database, run read-only by Mark after the switch, printed `ok`. Filing into Topics is held until Topics are rebuilt; until then Topics showed 356 topics and 1,819 claims waiting.
- Rollback: Undo in the Re-extract panel puts the old claims back once no Topics job, filing or analysis page is running. The pre-release copy from the 23:01 release predates the end of the run.

## 2026-12-17 UTC: Spellings corrected and Topics rebuild started

- Operator: Mark, with Claude acting in Mark's signed-in browser after Mark approved each step.
- 00:04 UTC: Find wrong spellings listed 55 places. The 9 correct ones were applied (Kobe to Cobie in 4 places, PumpFun to Pump.fun in 5), all in claims read before the 18 names were added. The 46 matches for "Layer → Lighter" were the ordinary word (Layer 2, X Layer, Spark Liquidity Layer, BVNK's Layer One) and were left; that line of the names list is now "Lighter" (25 corrections, 23 names).
- 00:04:48 UTC: Topics rebuild queued: 3,227 claims, about 164 AI calls.
- Rollback: Undo last correction puts back the 9 spellings; Undo last rebuild restores the Topics from before it.

## 2026-12-17 UTC: Topics rebuild finished

- 09:13:01 UTC: the rebuild queued at 00:04:48 finished without a failed group: 54 sorting calls (about a minute each) and 108 grouping calls (about 3 to 6 minutes each) for 3,227 claims. Result: 542 topics (480 just before the switch, 356 while filing was held) holding 2,987 claims, 240 claims waiting, none uncategorized. Five topics were retitled after failing only the title or context-line checks; two topics that still failed (one naming problem in a context line, one title format) sent their 3 claims to the waiting list. No topic has a single claim, 26 have two and 60 have ten or more (the largest 26).
- By category (topics, claims, waiting): Stablecoins 41, 250, 19; Payments 26, 141, 7; Tokenization & RWAs 31, 176, 5; DeFi 98, 591, 34; Markets & trading 84, 539, 53; Venture 46, 277, 43; Institutions & TradFi 24, 128, 3; Chains & infrastructure 68, 431, 39; Security & exploits 13, 107, 5; Regulation & policy 25, 119, 6; Macro 17, 81, 4; AI & agents 45, 259, 13; Tokens & governance 24, 128, 9.
- Filing resumed: the Re-extract panel reports filing no longer held and Topics rebuilt since the switch.
- Checked on the live site at 18:59 UTC, after Mark signed in again (the session had passed its 12 hours): the largest Stablecoins topics are specific and named (for example "Sebastien Derivaux: Stablecoin growth needs utility, while RWA reserves need buffers", 15 claims from 6 sources); Lighter and Pump.fun are spelled right in topic titles; search finds the corrected claim "Santi argued that bringing Cobie into Coinbase…", and "Kobe" remains only inside verbatim transcript quotes, which corrections never change. About 120 titles credit "guests", "a guest" or "a speaker" rather than a name.
- Analysis pages: the six pages written before the rebuild belong to topics that no longer exist; all 542 topics now show no analysis page until one is written.
- Rollback: Undo last rebuild restores the Topics from before it.

## 2026-12-18 UTC: Server rebooted for pending updates

- Operator: Mark, with Claude preparing the steps. Done after the re-extraction, the Topics rebuild and the docs release had finished.
- Before: the pending restart was for `libc6`, `linux-image-6.8.0-155-generic`, `linux-base` and `dbus`, on kernel 6.8.0-147. Running containers: `coolify`, `coolify-db`, `coolify-proxy`, `coolify-redis`, `coolify-sentinel`, `crypto-auth`, `crypto-dashboard`, `forkedbrain`, Hermes and OpenViking. `coolify-realtime`, which the quick health check expects, was already not running.
- 23:08:55 UTC: `reboot`. The public health endpoint of the Crypto dashboard answered ok about a minute later.
- Verification at 23:12 UTC: kernel 6.8.0-155-generic; no failed systemd units; the 8 GiB swap file active; `cloudflared` active; the same ten containers running as before; the dashboard's loopback health check ok with media available; no restart pending.
- Not done: the 97 package updates the login message lists (8 of them security updates) and the offered 26.04 release upgrade are left for a separate, planned change. `coolify-realtime` is still to be looked into.
- Rollback: none needed. If the new kernel misbehaves, 6.8.0-147 can be chosen from the boot menu in the netcup console.

## 2026-12-18 UTC: Package updates installed; coolify-realtime found absent

- Operator: Mark, with Claude preparing the steps. Done after the reboot and after the five sample analysis pages had finished, with no job running.
- Before: a database copy, `pre-updates-20261218T232004Z` in the dashboard's backups folder, taken at 23:20:04 UTC with the RUNBOOK's Python method (its check output was not captured).
- `coolify-realtime`: `docker start` and `docker inspect` both reported no such container, so it does not exist on the host rather than being stopped. It only drives live updates in Coolify's own pages; Intel Desk, Hermes and OpenViking do not use it. It is left absent for now, and the RUNBOOK's checks expect five Coolify containers until it is recreated.
- Updates: `apt-get upgrade`, keeping existing configuration files and with needrestart only listing services, installed the pending updates except one package that it held back. Docker Engine went from 29.7.0 to 29.10.2 (with the Compose plugin and systemd updates among the rest); restarting Docker restarted every container.
- Verification: Docker 29.10.2; the same containers running as before; the dashboard's loopback health check ok with media available; no failed units; no restart pending. needrestart deferred restarts of dbus, systemd-logind, ModemManager, upower and unattended-upgrades, which pick up the new libraries at the next reboot.
- Rollback: none needed; the database copy above is the recovery point taken just before.

## 2026-12-18 UTC: Bots and Ask moved to OpenAI direct; Quiz and the old screens removed (prepared, not yet released)

- Operator: Mark, with Claude preparing the branch. Mark asked for as much of the site as possible to move from Hermes to OpenAI directly, for the Haseeb and Tarun bots to use every Chopping Block episode as material, and for housekeeping: the bots first, then Ask and quizzes. He does not use the Telegram bot.
- Branch `ux/openai-direct-housekeeping`, on top of the package-update notes (`ux/updates-notes`): the bots and Ask are two more jobs in Control center's AI connection panel (`crypto_creators`, `crypto_ask`), both defaulting to OpenAI direct with `gpt-6.2-astra` (medium reasoning for the bots, low for Ask); the bots write from every Chopping Block episode on the site (16 sources, one stored twice, on the live site today) instead of Studio's Creator Reference lens; Ask adds up to six related records from the rest of the research after the topic's own; the Quiz routes and module are removed, and the quiz tables keep their 15 past sessions; 36 web files that no page reached (the old site's Ask, Brief, Quiz, Studio, Capture, Library, Connections, Archive, Settings, theme, event and source screens, the command surface, their styles and 3D scenes) are deleted, none of them part of the built website; the old canary and promote scripts no longer check the quiz route. Dashboard README ("Asking from a topic page", "Haseeb and Tarun bots", "AI connection") and the RUNBOOK ("Direct OpenAI route for long Crypto jobs", "Authenticated acceptance") describe the change. No schema, setting or infrastructure change; the deploy needs no `--allow-schema-change`.
- Added after Mark's review (19 Dec, about 00:20 UTC): Ask checks for a finished answer every second instead of every four, so an answer shows up to three seconds sooner; after a failed check it waits the usual four, so a short network drop is still ridden out.
- Found while checking: the links under a topic page's answers, and the citations in them, pointed at `/event/` and `/source/` pages that went with the old site, so they led back to Topics. Both now open the page of the source the record came from.
- Isolated verification: server and website typecheck and the website builds. The server suite passes except the 14 tests in 9 files that need the release-check database, a running server or the document tools, the same ones that fail on the live code here (16 in 10 files before; the two removed tests were the quiz tests). The new tests cover the episode parsing, passage choice and a draft through an OpenAI stand-in for the bots, and Ask's answer contract. The API test, run against a local server on a disposable copy of the local test database, gives the same 24 passes and 9 count-dependent failures as the live code on the same copy. On another disposable copy with a local stand-in for OpenAI and one fictional Chopping Block episode: a topic question and a general question were answered on `gpt-6.2-astra` at low reasoning in background JSON mode and saved to Ask history, with related research after the topic evidence; a Haseeb tweet was drafted on `gpt-6.2-astra` at medium reasoning with the episode's words in the request and its citation resolved; a failed stand-in answer gave 503 `ai_unavailable` with the fixed text for both; the panel counted each job's calls; `/api/quiz/*` answered 404; in headless Chrome a record under an answer opened its source's page and a `/source/` link opened the source. No live data and no real OpenAI call were used.
- Rollback once released: `mark-dashboard-release operator revert` restores the release before it; nothing in the data changes. Either job can also go back to Hermes in the panel.

## 2026-12-19 UTC: Bots and Ask on OpenAI direct released; Ask compared before and after

- Operator: Mark, with Claude preparing the release and, as Mark asked, asking the comparison questions in Mark's signed-in browser.
- `af36910` (`ux/openai-direct-housekeeping@4f45224`, 19 Dec 00:28:12 UTC, "Bots and Ask on OpenAI direct; Quiz and old screens removed"): the bots and Ask on OpenAI direct, Ask's one-second check, the Quiz and old-screen removal, the record links, the dashboard README and these documents; no schema change. The helper reported health passed; the backup is under the release's operator folder on the host.
- Verification on the live site: `satoshi-dashboard` is `af36910`, its `dashboard/` and `docs/` trees match `4f45224`, and no other path changed since `80443fd`; `/api/health` reports ok with media available; AI connection reports the key connected, the bots on `gpt-6.2-astra` at medium reasoning and Ask on `gpt-6.2-astra` at low reasoning, both through OpenAI direct; `/api/quiz/status` answers 404; the Haseeb and Tarun pages each write from 13 Chopping Block episodes; a record link (`/event/2026-12-16-1248`) opened its source's page.
- Ask before and after: the same three questions, sent from Mark's browser to the topic Ask route with the body the panel sends, at about 00:15 UTC on the old version (Hermes's agent) and about 00:31 UTC on the new one; all six answers are in Ask history, and each was one paid call. The questions: who disagrees about how the rsETH crisis was handled (rsETH topic); what would have to happen for a highlighted passage, Zhao's six-or-twelve-month deadline for Satoshi's coins, to go ahead (BIP-361 topic); and whether anything elsewhere in the research cuts against Coinbase and Robinhood challenging banks. Times were 18.0, 6.0 and 8.1 seconds before and 11.5, 9.1 and 9.9 after. None of the old answers cited anything beyond the records the site supplied. The new rsETH answer no longer credits views to named guests where the claims say "a guest"; the new BIP-361 answer was under half as long and kept to the highlighted proposal, leaving out the alternatives and objections the old answer listed; the new banks answer cited two related records from outside the topic (banks settling net amounts in stablecoins and keeping their deposits; the issuer-yield debate). No setting was changed.
- Medium reasoning tried, 19 Dec 17:25 UTC, at Mark's request: Ask was set to medium reasoning in Control center's AI connection panel and saved there, and the BIP-361 question was asked again the same way. The answer took 6.4 seconds, was 726 characters and kept to the highlighted proposal like the answer at low reasoning; OpenAI reported no reasoning tokens for the call. The narrow scope comes from the topic Ask instructions ("Answer about that passage specifically", "add only the supporting detail the question needs"), not the reasoning level. Ask was left on medium reasoning, the setting Mark chose.
- Rollback: either job can go back to Hermes in the panel (one answer from Hermes's model, without the agent's memory search); `mark-dashboard-release operator revert` restores `80443fd`; nothing in the data changes. Ask's reasoning goes back to low in the same panel.

## 2026-12-19 UTC: Ask back on low reasoning; answers about a highlighted passage widened (prepared, not yet released)

- Operator: Mark, with Claude preparing the branch and, as Mark asked, changing the panel setting in his signed-in browser.
- 17:35 UTC: Ask was set back to low reasoning in Control center's AI connection panel and saved there; medium had given the same narrow answer with no reasoning tokens.
- Branch `ux/ask-passage-context`, on top of the release notes (`ux/openai-direct-notes`): the topic Ask instructions now ask for an answer about the passage first, or about the whole topic when nothing is highlighted, then for what the rest of the topic and the related research say about it: competing proposals, objections and what is still open. Before, they asked for an answer "about that passage specifically", which on `gpt-6.2-astra` kept the BIP-361 answer on the passage alone. The general Ask (`POST /api/ask`) is unchanged; the dashboard README describes the change. No schema, setting or infrastructure change in the release.
- Isolated verification: the server typecheck passes, and the server suite passes except the same 14 tests in 9 files that need the release-check database, a running server or the document tools; the topic Ask test now checks for the new instruction. How the model answers can only be checked on the live site after the release, with the three comparison questions.
- Rollback once released: `mark-dashboard-release operator revert` restores `af36910`; nothing in the data changes.

## 2026-12-19 UTC: Ask's wider answers released and tested on the live site

- Operator: Mark, with Claude asking the test questions in Mark's signed-in browser, as Mark asked.
- `b1c6114` (`ux/ask-passage-context@b5dea7c`, 19 Dec 17:40:31 UTC): the wider topic Ask instructions, with the release notes for `af36910` and the medium-reasoning trial that had not been released on their own; the separate notes branch (`ux/openai-direct-notes`) was not released. No schema change. The helper reported health passed.
- Verification: `satoshi-dashboard` is `b1c6114`, its `dashboard/` and `docs/` trees match `b5dea7c`, and only the expected five files changed since `af36910`; `/api/health` reports ok with media available; Ask runs through OpenAI direct on `gpt-6.2-astra` at low reasoning.
- The three comparison questions were asked again at about 17:42 UTC, the same way as before. Times were 10.7, 9.6 and 9.9 seconds, and every citation was among the records the site supplied. The BIP-361 answer went from 745 to 1,432 characters: after Zhao's proposal it now covers what is still undecided (no activation date or adoption threshold), BIP-361's five-year phaseout, PACTs as a voluntary alternative, an objection to freezing coins, and, from related research, how long adoption and moving coins could take. The rsETH answer (1,748 characters) added, from related research, that Spark had delisted rsETH and had no exposure when the exploit hit, and still says no record names a critic of the rescue or the freeze. The banks answer (1,677 characters) kept the same two points from outside the topic and ended with what is still open. All three answers are in Ask history. No setting was changed.
- Rollback: `mark-dashboard-release operator revert` restores `af36910`; nothing in the data changes.

## 2026-12-19 UTC: Haseeb and Tarun bots compared on OpenAI direct and on Hermes

- Operator: Mark, with Claude drafting in Mark's signed-in browser and switching the panel, as Mark asked.
- Four requests, each sent twice to `POST /api/creator` with the body the bot page sends: three Haseeb tweets (contrarian, medium) and a short Haseeb blog post (contrarian) on whether Bitcoin should freeze Satoshi's coins to get ahead of quantum computers, and the same two for Tarun (analytical) on whether Hyperliquid's auto-deleveraging was fair to traders. The bots have no thread format, so the short blog post stood in for one.
- 18:02 to 18:04 UTC on OpenAI direct (`gpt-6.2-astra`, medium reasoning): 14.0, 17.5, 13.4 and 17.4 seconds, with no reasoning tokens reported. 18:04:10 UTC: the bots were switched to Hermes in Control center's AI connection panel and saved; the same four took 8.1, 13.6, 10.9 and 10.6 seconds, one Hermes answer each, none near the 60-second cut-off. 18:05:24 UTC: switched back to OpenAI direct with `gpt-6.2-astra` at medium reasoning and saved; every other job was unchanged. Both routes used the same material, every Chopping Block episode, so only the model differed.
- All eight drafts passed the bots' checks and are in Saved work. Hermes's drafts took firmer positions; its three Haseeb tweets all opened with "The lazy take is that", and its blog post with "The lazy consensus is", following the contrarian tone's instruction to open by correcting the lazy consensus view. OpenAI's drafts varied their openings and leaned toward explaining; its Haseeb blog post ended on the dilemma rather than a position. Both Tarun blog posts treated the ADL paper as someone else's research, seen through Haseeb's reading of it, although the claims say Tarun wrote it.
- Found: the AI connection panel's introduction still said Ask always uses Hermes. Corrected on `ux/bots-provenance`, not yet released.

## 2026-12-19 UTC: Bots rebuilt to fold the hosts' lines into Mark's posts (prepared, not yet released)

- Operator: Mark, with Claude preparing the branch. After the comparison, Mark set out what the bots are for: to weave Haseeb's and Tarun's phrases, quirks, expertise (Tarun's quantitative, technical focus) and opinions into the premise of a post, so he can adopt a quippy remark or a solid opinion. The drafts are his own posts, the borrowed lines are folded in as his phrasing without credit, and he does not publish them.
- Branch `ux/bots-provenance`, after the notes and the panel text fix above: the bots keep the creator's short turns from quick exchanges (50 to 159 characters, at least eight words) as remarks, each with the end of what was said just before it; until now any turn under 160 characters was dropped, which is where quips usually are. Remarks that match the premise, or come from the episodes that discussed it most, join the passages (about 3,500 characters, at most eight per episode). The instructions now ask for Mark's post on his premise with the creator's lines (word for word or lightly adapted), his actual opinions as the post's position, and his expertise; his own work, such as Tarun's ADL paper, counts as his opinion; the tone presets shape the sound without replacing his phrasing, and the contrarian preset no longer tells the model to "open by correcting the lazy consensus view". Each output lists its borrowed lines, which the checks accept only as his exact words (at least one per tweet; two, three or four per short, medium or long blog post), and the bot page shows them as "Lines from Haseeb" or "Lines from Tarun". Mark's saved page instructions for the two bots are unchanged; the request explains that their "creator reference material" means the creator's records. After reading samples from all 15 episodes with Mark, the show's own script is also left out of the material, sentence by sentence (the sign-on, the round of introductions, the disclaimer, thanks to guests), along with remarks that only ask someone else for their take, so Haseeb's hosting lines no longer count as his material. No schema, setting or infrastructure change.
- Isolated verification: server and website typecheck, and the website builds; the server suite passes except the same 14 tests in 9 files that need the release-check database, a running server or the document tools. New tests cover the remarks, their choice, the script filter, the borrowed-line checks and a draft through an OpenAI stand-in. On a disposable copy with a local stand-in for OpenAI and one fictional Chopping Block episode, the Haseeb page in headless Chrome drafted three tweets, each showing its borrowed line and episode under "Lines from Haseeb", and the request carried the short remark with what was said before it. How well the drafts fold in the hosts' lines can only be judged on the live site, with the same four requests as the comparison.
- Rollback once released: `mark-dashboard-release operator revert` restores `9d77584`; nothing in the data changes, and drafts saved before the change still open.

## 2026-12-19 UTC: Haseeb and Tarun page instructions rewritten from the transcripts

- Operator: Mark, with Claude writing the text and saving it in Mark's signed-in browser, as Mark asked ("you will always write these").
- 20:20 UTC: the page instructions for both bots were replaced in Control center (revision 2 of each; 3,902 characters for Haseeb and 3,921 for Tarun, under the 4,000 limit). Claude read samples from all 15 Chopping Block episodes (about 50,000 words of Haseeb across 12 episodes, part of it hosting, and about 25,000 of Tarun across 12) and counted the phrases each uses far more than the other speakers. Each text keeps Mark's earlier points (Haseeb's varied tones and correcting the consensus when the evidence supports it; Tarun's calm first-principles lens and explicit incentives, power, legitimacy, constraints and value capture; native to the format; no invented opinions or personal details) and adds how he argues, positions he has argued on the show, how it should sound in writing, guidance by format and by tone preset, and how to fold his lines into Mark's sentences. They describe habits rather than quote the show, and forbid stock openers and repeated phrasing across outputs. The saved text was checked against the drafted text by SHA-256.
- The live site still has the bots' earlier framing until the pending release (`ux/bots-provenance`) is out, so the bots are best used after it. Rollback: revision 1 of each stays in the history and can be restored from Control center.
- 20:37 UTC, at Mark's request: both page instructions rewritten again (revision 3; 3,950 characters for Haseeb and 3,955 for Tarun) without the lists of positions each had argued, which would go stale as shows are added and would pull every draft toward the same few topics. In their place: the principles that work as a lens on any topic, how to reason to a view where his records do not cover the premise, and how to answer someone else's position. Checked by SHA-256 against the drafted text; revisions 1 and 2 stay in the history.

## 2026-12-19 UTC: Bots reason beyond their recorded positions and read any show where the host speaks (prepared, not yet released)

- Operator: Mark, with Claude preparing the branch. Mark wants the bots to speak to positions beyond the ones in the material and plans to add more shows to the site.
- Branch `ux/bots-provenance`: the bots' instructions no longer forbid a position the host has not taken in the material. Where his material speaks to the premise the draft uses his actual opinion; where it does not, or the premise is someone else's position, it reasons to a view the way he would and makes it the post's own argument; only his exact words go in the borrowed lines. The material is now every episode on the site where the host speaks: all Chopping Block episodes, and any other show whose transcript labels him by his full name, or by his first name where the show names him (his full or last name in its title, label, channel or first 3,000 characters), so another Tarun on someone else's show is not mixed in. On the live site that adds one more show for Haseeb and two for Tarun. The bot page now counts "episodes he speaks on". No schema, setting or infrastructure change.
- Also checked for Mark: of the 16 Chopping Block sources the title search finds, 13 transcripts name every speaker; "What the Altruists Got Wrong" (4 unnamed speakers, 9% of turns) and "Crypto Funeral, CZ vs. Star" (3 unnamed, 38% of turns) are partly labelled "Speaker N", and Haseeb is not named in either; the migrated "Chopping Block episode with Erik Voorhees" is a 181-character summary with no transcript, and the full episode is on the site separately with names.
- Isolated verification: server and website typecheck; the server suite passes except the same 14 tests in 9 files that need the release-check database, a running server or the document tools. New tests cover the full-name rule, shows included and left out, and the loosened instruction.
- Rollback once released: `mark-dashboard-release operator revert` restores `9d77584`; nothing in the data changes.

## 2026-12-19 UTC: Bot drafts show where each part comes from (prepared, not yet released)

- Operator: Mark, with Claude preparing the branch. Mark asked to see, on the bot pages, what is the host's stated opinion and what is only his tone.
- Branch `ux/bots-provenance`: each draft now returns marks instead of a separate list of borrowed lines. A mark is a stretch of the post copied exactly from its text, labelled as his stated view, his words or a fact from a claim or research record, with the record it came from; a view or words mark also carries his exact words, checked against his passages and remarks as before. Unmarked text is reasoned in his style. The checks also refuse a span that is not in the post, a fact pointing at his own words, and overlapping marks; a tweet needs at least one view or words mark and a short, medium or long blog post two, three or four. The bot pages underline each kind in its own style (solid, dotted, dashed), show his words and the episode on hover, list the marks under each draft as "Where this came from", and have a switch to hide the underlines; Copy still copies the plain text. The borrowed lines are derived from the marks, so Saved work keeps them, and older drafts still show "Lines from". No schema, setting or infrastructure change.
- Isolated verification: server and website typecheck, and the website builds; the server suite passes except the same 14 tests in 9 files that need the release-check database, a running server or the document tools. New tests cover each mark check. On a disposable copy with a local stand-in for OpenAI and one fictional Chopping Block episode, the Haseeb page in headless Chrome drew three tweets and a short blog post with their marks underlined in the right styles, the hover text and the "Where this came from" lists, and the switch removed the underlines.
- Rollback once released: `mark-dashboard-release operator revert` restores `9d77584`; nothing in the data changes.

## 2026-12-19 UTC: Notes released on their own; the rest moved onto them

- Operator: Mark. 21:04:34 UTC: `9d77584`, a documentation release of `ux/ask-passage-notes@c81f50c` (the log of the Ask instruction release and its live test; website unchanged), went out from an earlier command before the rest of that branch. The release helper then refused `ux/ask-passage-notes@62830fd` because it was no longer based on the published dashboard. Claude moved the six later commits onto `9d77584` unchanged as `ux/bots-provenance` (the same files as `62830fd`) and updated the branch name and rollback target in the entries above.

## 2026-12-19 UTC: Bots release out; the four drafts rerun on Astra and on Sol

- Operator: Mark. 21:08:20 UTC: `b3243d6`, an operator release of `ux/bots-provenance@1612c44`; the health check passed. Claude checked that the released tree matches `1612c44` and that only the nine expected files changed since `9d77584`; the bots were still on OpenAI direct with `gpt-6.2-astra` at medium reasoning, and both page instructions at revision 3. Rollback: `mark-dashboard-release operator revert` restores `9d77584`; nothing in the data changes.
- Live test, with Claude drafting in Mark's signed-in browser and switching the panel, as Mark asked: the four requests of the earlier comparison (three Haseeb tweets, contrarian, medium, and a short contrarian Haseeb blog post on freezing Satoshi's coins ahead of quantum computers; the same two for Tarun, analytical, on whether Hyperliquid's ADL was fair to traders), first on `gpt-6.2-astra`, then on `gpt-5.6-sol`, both on OpenAI direct at medium reasoning. 21:13:39 UTC: the bots were switched to `gpt-5.6-sol` in Control center's AI connection panel and saved. 21:16:41 UTC: switched back to `gpt-6.2-astra` at medium reasoning and saved; every other job was unchanged throughout. Every draft that passed is in Saved work with its marks.
- Astra: Haseeb tweets 22.6 s, 49% of the text his (2 view, 3 words and 1 fact mark); Haseeb blog post 21.6 s, 1,705 characters, 12% (1, 2, 4); Tarun tweets 43 s, 45% (2, 3, 5); Tarun blog post refused once by the checks after its correction round (`format_validation_failed`), then 21.6 s, 1,958 characters, 18% (2, 2, 3). "His" counts the text under view and words marks.
- Sol: Haseeb tweets refused once after the correction round, then 21.6 s, 43% (1, 3, 2); Haseeb blog post 21.8 s, 2,082 characters, 18% (4, 1, 2); Tarun tweets 26.1 s, 42% (4, 2, 3); Tarun blog post 55.3 s, 2,140 characters, 38% (4, 3, 2). Sol's seven calls for five attempts confirm two correction rounds, one passed (the Tarun blog post) and one still refused; Astra's times suggest the same pattern (its Tarun tweets at 43 s). Sol's seven calls used 8,230 reasoning tokens; the bots' 15 earlier calls this week reported 139 in total.
- Findings: the tweets carried about the same share of the hosts on both models (42 to 49%). Sol's blog posts carried more (18 against 12% for Haseeb, 38 against 18% for Tarun), mostly as his stated views, and Sol took Tarun's ADL paper as his view, as the instructions ask; Astra weighed the paper's estimate as a fact. On the Satoshi premise the two models argued opposite positions from the same material, each built on Haseeb's own lines: Astra's drafts would leave it to buyers to refuse the coins, close to his remark on the show that crypto might informally shun Satoshi's coins rather than formally block them; Sol's argued for a freeze, from his views that chains will wake up to quantum in the end and that being able to freeze transactions does not by itself make a chain centralized. He never answers the freeze question directly in the material, so each thesis is the model's reasoning and is left unmarked, as designed.
- Found, not changed: marks that cite Tarun's own claims through the shows' claim list (such as the claim that he warned about exchanges that cannot fix ADL) show as facts rather than his view, which understates his share (Astra's Tarun tweets would be 68% rather than 45%). Why a refused draft failed is neither returned nor logged. One run per request and model, so the differences are indicative only. No code, schema or infrastructure change; the bots stay on `gpt-6.2-astra` at medium reasoning.

## 2026-12-19 UTC: Bot drafts from two models side by side, with Your post (prepared, not yet released)

- Operator: Mark, with Claude preparing the branch. After the comparison, Mark asked to see the Sol and Astra versions on the same page so he can take the best bits of each.
- Branch `ux/bots-side-by-side`, after the notes above: the bots get a second model, set next to their route in Control center's AI connection panel ("Side by side with", `gpt-5.6-sol` at medium reasoning by default, always OpenAI direct, or Off) and stored as the new `ai.second` key in `app_settings` (audited like `ai.routes`; both are checked before either is saved). The bot page asks both models at once and shows the two versions in columns, each filling as its model finishes; each side is its own request and saved draft, credited to its model, and the two carry the same pair key, so they count once against the draft limit of four a minute and Saved work lists and opens them together. Revise sends the same notes to both; a failed side shows its own error and Try again. Your post, under the columns, collects selected words or whole drafts from either side, can be edited and copied, and is kept in the browser for each bot, not on the server. Generating both doubles the calls per draft. At the site's listed prices, today's calls came to about 13 cents each on Astra and about 9 on Sol (half Astra's token prices outweigh its reasoning tokens), so a side-by-side draft costs about 22 cents. No schema or infrastructure change.
- Isolated verification: server and website typecheck, and the website builds; the server suite passes except the same 14 tests in 9 files that need the release-check database, a running server or the document tools. New tests cover the second model's default, saving and refusals, a draft on the second side with its pair key, and the pair counting once. On a disposable copy with a local stand-in for OpenAI that answers Sol later and differently, the Haseeb page in headless Chrome filled Astra's column after 4 seconds and Sol's after 12; a mouse selection and a whole tweet went into Your post and copied; a refresh and Saved work reopened both versions; Revise both, a failed side with Try again, Clear with Undo, turning the second model off and on, blog posts, dark mode and a phone-width screen all behaved.
- Rollback once released: `mark-dashboard-release operator revert` restores the release before it; the `ai.second` setting stays but is ignored by the older code, and drafts saved in pairs still open one at a time.

## 2026-12-19 UTC: Side-by-side bots released

- Operator: Mark. 22:52:54 UTC: `e816199`, an operator release of `ux/bots-side-by-side@b0184e7` (with the notes of `ux/bots-model-notes` before it). Its `dashboard/` and `docs/` trees match the branch commit. Claude checked the live site afterwards: the health check passed, both bot pages report Astra and Sol as their two models (Haseeb's material now 18 episodes, Tarun's 17), and the bots' second model is `gpt-5.6-sol` at medium reasoning by default. No live side-by-side draft was run in this check.
- Rollback: `mark-dashboard-release operator revert` restores `b3243d6`; the `ai.second` setting stays but is ignored by the older code.

## 2026-12-19 UTC: Database backups checked; nightly copy installed

- Operator: Mark, running the read-only checks and the install as root on the server; Claude preparing the commands and the job.
- Check, about 23:00 UTC, read-only: the disk was 6.7% used of 502.6 GB. The release helper copies the database before every release into `/root/mark-v2-upgrades/dashboard-*/` and never deletes them (36 folders; 1.8 GB for the whole upgrades folder; the newest copy 80 MB); release source folders take 594 MB; Docker held 12.5 GB of images (1.7 GB reclaimable) and 4.0 GB of build cache (2.0 GB reclaimable). Hand-made copies are in `backups/`, the oldest from 3 August. Nothing copied the database on a schedule: the only backup timer was Ubuntu's own `dpkg-db-backup.timer`, and root's crontab had no backup line. Every copy is on this server; Mark chose not to add an off-server copy for now. The empty folder `backups/pre-reextract-switch-20261216T233802Z` was the leftover of the failed `sqlite3` attempt on 16 December, not a missing backup; Mark removed it with `rmdir`.
- Installed `mark-dashboard-backup.timer` and `mark-dashboard-backup.service`, running `/usr/local/lib/mark-dashboard-backup/backup.py`, from branch `ops/dashboard-backup` (host tools are not part of a website release). Every night at 10:17 UTC it copies the live database read-only with SQLite's backup API into `backups/nightly/<UTC time>/`, makes the copy one self-contained file, checks it with `quick_check`, and keeps the newest 14 copies; it deletes nothing else. Each file was checked against its SHA-256 before installing.
- First install, commit `d89c2b3`, about 23:10 UTC: that version switched from root to the database's owner (UID 1001) before reading and stopped with `[Errno 13] Permission denied` on `backups/nightly`, because `/srv/mark-v2/crypto-dashboard` is `root:root 700`. Nothing was copied, the timer was not enabled, and the site's health check and Saved work answered normally.
- Second install, commit `b39a53a`, which runs as root like the release helper (SQLite gives any `-wal` or `-shm` file it creates the database's owner): the first copy, `nightly/20261219T231419Z/crypto-intelligence.db`, is 86,536,192 bytes, passed `quick_check` and holds 324 sources and 4,528 events. The folders are `root:root 700` and the copy `root:root 600`; the live database and its `-wal` and `-shm` files stayed `1001:1001 600`. The site answered normally afterwards. The timer is enabled; its first scheduled run is 20 December at 10:17 UTC.
- Isolated verification: six unit tests on disposable databases, on Python 3.11 and 3.13 (a copy that includes rows still in the write-ahead log, retention that leaves everything else alone, an interrupted run, a failed check, no disk room or no database, and a root run that leaves no root-owned file beside the database); `systemd-analyze verify` accepts both units.
- Rollback: `systemctl disable --now mark-dashboard-backup.timer` stops the nightly copies; existing copies stay until deleted by hand. To remove the job, also delete the two unit files and `/usr/local/lib/mark-dashboard-backup/`, then `systemctl daemon-reload`. Restoring a copy is in the RUNBOOK, "Nightly database copy", and only for an explicitly required data rollback.

## 2026-12-19 to 2026-12-21 UTC: Waiting claims grouped; analysis pages for the 60 largest topics

- Operator: Mark, who asked for both; Claude starting the runs from Mark's signed-in browser and following them. Both are the site's own Control center jobs; no code, schema or infrastructure change.
- Group waiting claims, 19 December 23:40:40 to 20 December 00:20:53 UTC: 343 claims were waiting, last grouped on 9 December. 159 found a topic, 36 by joining existing topics and 123 by forming 49 new topics (61 placed claims took another category); 184 stay waiting because they neither match a topic nor tell a story with another waiting claim. No failed groups or claims; 3 titles reworded. 21 OpenAI calls on `gpt-6-astra` at high reasoning, none failed: 276,377 tokens in and 170,711 out (138,886 reasoning), about $11 at the site's listed prices. Topics went from 579 to 628.
- Analysis pages, largest topics first, 20 December 00:23 UTC to 21 December 20:04 UTC: "Write 5 sample pages" runs back to back, started by a small loop in Mark's browser tab that queued the next run when the last finished. It kept running after the extension lost its connection at about 00:30 UTC and stopped itself, as designed, at 02:38 UTC on 20 December, when one topic failed its checks; on 21 December Claude ran one more sample and two single pages to finish. 65 topics now have a page (the 5 earlier samples and 60 new), 563 have none, none are out of date. Analysis calls on `gpt-6-astra` at high reasoning since the start: 67, none failed, 522,622 tokens in and 389,985 out, about $25 at the site's listed prices.
- Not written: "a16z reports 40-70M on-chain users despite active addresses falling to 181M" failed twice ("uses figures that are not in the evidence (40)"), most likely because the figure check does not read the range in its evidence as containing 40; the page stays missing and is retried by the next sample run. Spot check of a new page (tokenized stocks as collateral): it uses all 19 of its claims, with a thesis, five points tied to claims, two counterpoints, three quotes, what is contested, what to watch and three connections.
- Undo: grouping has no undo of its own; only Undo last rebuild in Control center removes what it added, together with the rebuild itself. An analysis page can be written again from its topic page at any time.

## 2026-12-22 UTC: Sign-in check bypass found and closed

- Found by Claude while preparing the site for public guests: the sign-in check looked at the raw address, but the server decodes an address before matching it, so `/%61pi/...` reached every `/api/...` route without a session, changes included. Confirmed on the live site with one signed-out read of `/%61pi/facets` (200; `/api/facets` gave 401). The hole predates this week's work; when it was introduced was not established.
- Operator: Mark. 22:32:36 UTC: `1765f86`, an operator release of `ux/auth-address-fix@c8101aa`. The check now goes by the route the server matched, with each open route named. Afterwards Claude repeated the signed-out read on the live site: 401.
- The site logs no plain reads, so whether anyone used it to read cannot be told from the site. Changes made that way would carry the actor `unauthenticated` in `audit_log`; Mark ran a read-only query for them at about 22:35 UTC: none. Reading the code confirmed that changes to notes, research, page instructions, settings, imports and drafts, and answered Ask questions, are all logged with their actor. Not logged: reading marks, retrying a failed import or source, the AI connection test, and AI runs that failed before saving. No API answer includes a password or key, so none was replaced.
- Test: `test/auth-addresses.test.ts` (with the guest branch below) requests every API without a session in four spellings; it fails on the code before the fix.

## 2026-12-22 UTC: Public guest access released

- Operator: Mark, with Claude preparing the branch. Mark first asked for a guest login with a one-time password; that version (`ux/guest-passes`, never released, superseded) needed him to hand out each password. He then asked for a public version that needs nothing from him, with access for 24 hours at a time, and chose: one click with the human check and no password, no Ask for guests, and links to originals instead of full text.
- Branch `ux/public-guests`, on `1765f86`. What guests can reach and read is in `dashboard/README.md`, "Public guest access". No schema, secret, Cloudflare or infrastructure change; three new `app_settings` keys. Guest access is on as soon as this is released.
- Read-only look at the live data from Mark's signed-in browser, 22 December: 328 sources and 634 topics. By these rules 534 topics are public, 73 mix public and private sources and 27 are private only. 43 of the 73 are held back by audio recordings with no public link stored. 220 transcripts have no link, so guests get a YouTube search for the title there.
- First attempt (`45b448d`, checks started 22:35:38 UTC): the release checks failed in `guest-access.test.ts` with `FOREIGN KEY constraint failed`. The test borrowed sources and topics from Claude's local database that the checks database does not have, as in two earlier releases. Nothing was published; the site stayed on `1765f86`. The test now empties its copy of the database and adds its own records. The old test gives the same error on an empty database; the new one passes on six different databases, one of them empty, in a local copy of the check's setup. The guest feature itself is unchanged. `dashboard/README.md` now says how to try a new test before a release.
- Isolated verification: typecheck and build; the server suite passes except the same 14 tests in 9 files that need the release-check database, a running server or the document tools; 22 new tests, with 14 protections removed one at a time to confirm a test fails for each. On a disposable database, headless Chrome went through entry, topics, a source, the Timeline, the closed addresses, hiding a source, turning access off and on, an expired visit and leaving, with no console errors. The human check was a stand-in there; the real Turnstile widget with the guest button is to be checked on the live site.
- Rollback once released: Turn off in Control center closes the site to guests at once. `mark-dashboard-release operator revert` restores `1765f86`, which knows nothing of guests: guest sessions carry version 2, which every earlier release refuses, so a guest's cookie cannot pass as Mark's there (checked against the released code).
- Released: 22:46:32 UTC, `19cb795`, an operator release of `ux/public-guests@e27502a`; its checks and the health check passed, and its `dashboard/` and `docs/` trees match the branch commit. The site is open to public guests from this point.
- Checked on the live site afterwards by Claude. Signed out: guest access and the human check are on; `/api/topics`, `/api/timeline`, `/api/brief`, `/api/guest-access` and `/%61pi/facets` answer 401, and asking for a guest visit without the human check answers 400. From Mark's signed-in browser: Control center reports 534 of 634 topics and 284 sources open to guests, 44 kept private, and one guest visit counted, so the real Turnstile check lets a visitor in. Claude does not complete human checks, so no guest page was opened by Claude on the live site.
- Wording check, read-only: the text guests see on all 534 public topics (2,602 claims' events, 40 analyses), the 191 public points waiting for a topic and 201 sampled Timeline entries was searched for Mark's name and other personal details. The only matches were other people called Mark. Whether to hide one conference talk was left to Mark.

## 2026-12-22 UTC: Automatic security updates confirmed working

- Operator: Mark, with read-only commands from Claude, after the login message listed updates again four days after the last round. The server's `unattended-upgrades` log shows both daily steps ran on 22 December: the install at 06:17 UTC, which found nothing waiting, and a download at 16:32 UTC. The download step writes nothing more to the log when it finishes, so an entry that ends at "Initial whitelist" is normal, not a stuck run.
- Security updates are installed between 06:00 and 07:00 UTC each day. Only Ubuntu's own release and security sources are allowed, so Docker is never updated this way and the containers are not restarted by it. Ordinary updates still wait for a planned round like the one on 18 December.
- No change was made.

## 2026-12-23 UTC: 60 more analysis pages; Astra and Sol compared; upload dates found in the pages

- Operator: Mark asked for more analysis pages. Claude ran them from Mark's signed-in browser, one page per request, from 00:00 to 03:50 UTC: the 60 largest public topics without a page, and one page that was out of date. 60 were written. One failed, "Felipe Montealegre: Trust and lock-in give DeFi incumbents pricing power", because the check refused a figure that is not in the evidence. The site then had 128 pages, none out of date, and 506 topics without one. 65 calls, 405,416 tokens in and 337,432 out: about $20.93 at listed prices, or 35 cents a page.
- Comparison, at Mark's request: the analysis setting was switched to `gpt-6.2-sol` for three pages, then back to `gpt-6-astra`, both at high reasoning, and each model wrote the same three topics. All six passed the checks on the first try. Sol came to 3.6 cents a page and Astra to 27.4 cents. Read against their claims, both were accurate on the facts. Astra's three pages are the ones on the site; Sol's were not kept there. The setting was confirmed back on `gpt-6-astra` and the other jobs' settings unchanged.
- Found while reading them: the analysis writer is given `captured_at`, the day a source was added to the site, whenever a claim has no stored date of its own. 120 of the 128 pages therefore state an upload date as if it were the day something was said. Examples: a September 2024 episode dated September 12, 2026, and a February 2026 episode dated December 19, 2026. It also makes finished matters read as still to come. The title and duplicate-check jobs take the same date, and Prep and Ask are shown it for a source.
- The claims themselves are not affected: extraction is told never to use the capture date.
- Not fixed yet. The next pages wait for Mark's decision on the dates and the model. No code, schema or setting was changed by this entry.

## 2026-12-23 UTC: Release dates and a choice of model per page (branch `ux/release-dates`, not released yet)

- Operator: Mark, who approved the date fix with the Timeline included and asked for a way to have a page written again by Astra when he thinks it would do better. Claude prepared the branch, on top of the notes for `19cb795`.
- What changes: dashboard README, "When a source came out" and "Analysis pages". In short: `sources` gets a release date apart from `captured_at`; the AI jobs that were given the upload date get the release date and any date the passage names, or null; invented dates and wording such as "this year" are refused in analysis pages; the Timeline lists each source on the day it came out; a page can be rewritten by Sol or Astra with the replaced version kept; a run can be given its topics and be stopped; guests do not get an analysis page from before release dates until it has been written again.
- Schema migration 012, columns only. The deploy needs `--allow-schema-change`, and `operator revert` cannot cross it: compatibility review and the way back are in the RUNBOOK, "Release dates and schema migration 012".
- After the release every existing analysis page counts as out of date, because none of them recorded a release date.
- Release dates looked up for 317 of the 328 sources, read-only: 154 in Apple's podcast directory, 47 on Galaxy's and Castle Labs' own article lists, 34 from the dates of the event a talk was given at, 33 notes on the day they were written, 33 from what is said in the source itself, and 16 from post ids, addresses and publishers' pages. 256 are known to the day, 37 to the month and 24 to the year. 11 have none. 205 of the 317 came out before June 2026. The list is kept outside Git and is loaded through the site after the release.
- Isolated verification: typecheck of server and website, and the website builds. The server suite was run on the branch and on the unchanged code, in the normal local setup and in a local copy of the release check's setup: no test fails on the branch that does not fail on the unchanged code there. 16 new tests; they and the guest and analysis tests pass on five different databases, and the new and guest tests on an empty one. 28 protections were removed one at a time: a test failed for each, except one that a second check behind it also covers. On a made-up library of 331 sources and 3,186 claims with a local stand-in for OpenAI, headless Chrome went through a rewrite by the other model and back, the three Timeline views, a source's claims, adding a date and refusing a wrong one, the list of sources without one, a stopped run, dark mode, a phone-width screen and a guest's view, with no console errors.
- Not verified yet: anything on the live site, and real answers from either model under the new date rules.

## 2026-12-23 UTC: Timeline of what happened only (branch `ux/release-dates`, not released yet)

- Operator: Mark. Shown the two-part Timeline of the entry above, he asked for one that only has things on the date they happened, because he uses it to see and look up when things happened. Claude changed the branch before its release.
- What changes from the entry above: "What was said" and the switch between views are gone, and so is the list of claims without a date. Release dates place nothing on the Timeline; they stay on source and topic pages, in what the AI is told, and in an event's window beside each source. Events now stand in date order (before, by number of mentions within a month). An event known only by its quarter or year is listed after December instead of under the first month it could fall in, and no month's bar counts it.
- `GET /api/timeline` no longer sends the claims without a date. On the live site that list was 4.7 of the 6.5 megabytes the page fetched every ten seconds; it now fetches once a minute.
- Found while checking the live data, read-only: the live Timeline holds 174 dates from 55 records, all from the original import. None of the 3,253 other claims has a date, though 152 name a year and 137 of those have one in their passage. Extraction only keeps a date spelled out in full and has never returned one. The hack of Bitget and the liquidations of October 10, for example, are in the claims but not on the Timeline. Not fixed by this branch.
- Isolated verification: typecheck of server and website, and the website builds. The whole server suite on the branch and on the unchanged code gave 252 passed, 13 failed and 33 skipped against 235, 14 and 33 in the normal local setup, and 300 passed and 31 failed against 282 and 33 with the server running in a copy of the release check's setup. No test fails on the branch that does not fail on the unchanged code. 31 protections were removed one at a time, and a test failed for each. On the made-up library with 51 made-up events, headless Chrome checked the order within each month, events without a month, five other years, an event's window and moving forward in time from it, dark mode, a phone-width screen and a guest's view, with no console errors.
- Not verified yet: anything on the live site.

## 2026-12-24 UTC: Timeline events found in the sources (branch `ux/timeline-events`, not released yet)

- Operator: Mark, who said yes to Claude's proposal of 23 December: read every source again for what happened only, and try it on five episodes before the rest. Claude prepared the branch on top of `ux/release-dates@d87ac12`, which it contains.
- What changes: dashboard README, "Timeline events". In short: a new AI job, `crypto_timeline` (OpenAI direct, `gpt-6.2-sol`, high reasoning), lists what each source says happened, with the words that say when. The site checks each date against those words and the release date, and keeps it only as precise as they are. An event told by several sources is one entry with all of them. A day the AI knows from elsewhere is stored apart, only fills in what the sources leave open, and is named as such. Mark can change an event's date or take it off.
- The Timeline keeps the imported dates until Mark switches it over in Control center, and can go back. Nothing is read until a run is started there; after the switch the site reads new sources by itself.
- No schema change of its own, no new outside connection and no new package. Reading all 328 sources is estimated at about $30 from the length of their texts and Sol's listed prices; the five episodes will show what it really costs.
- Order after the release: load the 317 release dates, because "last week" can only be placed next to the day a source came out; read five episodes as a list; Mark looks at the preview; then the rest.
- Isolated verification: typecheck of server and website, and the website builds. The whole server suite on the branch and on the live code gave 287 passed, 13 failed and 33 skipped against 235, 14 and 33 in the normal local setup, and 335 passed and 31 failed against 282 and 33 with the server running in a copy of the release check's setup. No test fails on the branch that does not fail on the live code. 35 new tests; they pass on three different databases, one of them empty. 38 protections were removed one at a time, and a test failed for each.
- On the made-up library of 331 sources, with a local stand-in for OpenAI, headless Chrome went through five sources, the preview, the rest, the switch, big events only, a wrong and a right date, taking an event off and putting it back, dark mode, a phone-width screen and a guest's view. The only console error was the wrong date being refused, as intended. The version before it (`d87ac12`), started on a copy of that database, showed the imported dates and all its pages answered.
- One real article's wording (the Bitget hack), with an answer written by hand, passed every check.
- Not verified yet: anything on the live site, and what Sol answers under these instructions. The stand-in only gives well-formed answers.

## 2026-12-24 UTC: First attempt to release `ux/timeline-events` stopped by its checks

- Operator: Mark, who ran the release of `ux/timeline-events@c649b83`; its checks started at 00:04:22 UTC. 365 of 366 tests passed and one failed: `api.test.ts` still expected 11 database migrations, and migration 012 makes it 12. Nothing was published or migrated; the site stayed on `19cb795`.
- Cause: Claude updated the list of migrations in `dashboard.test.ts` but not the count in `api.test.ts`. The local runs did not show it, because that test stops earlier on Claude's local database, at a count that only the release check's data has.
- Fix: the expected number. No code of the site changed.
- To find anything else hidden that way, the whole suite was run again with every check counted on its own, on the branch and on the live code: 49 and 53 checks fail on the local data, and none fails only on the branch. The README's section on tests now asks for this before a release command is given out.

## 2026-12-24 UTC: `ux/timeline-events` released; release dates loaded; first five episodes read

- Released: `1018b4e`, 00:40 UTC, an operator release of `ux/timeline-events@9b44be3` (which contains `ux/release-dates`), run by Mark with `--allow-schema-change`; its checks and the health check passed. Its `dashboard/` and `docs/` trees match the branch commit. Migration 012 is applied.
- Afterwards, from Mark's signed-in browser, all as agreed with him before: 317 release dates saved through `PUT /api/sources/release-dates` (317 saved, each read back and equal to the list; 11 sources stay without one). Analysis pages switched from `gpt-6-astra` to `gpt-6.2-sol`, high reasoning. Three pages rewritten first and read against their claims: dates are now those of the sources. Then a run of 344 pages was started: the 125 other existing pages, and 219 public topics with four or more claims.
- First reading for the Timeline: five episodes (2 and 24 October 2026, 1 January 2026, November 2024, August 2022). 6 minutes, 34 calls on `gpt-6.2-sol`, 187,324 tokens in and 48,004 out, 85 cents. None failed. 130 findings became 127 events; 3 are told by both October episodes. The Timeline itself still shows the imported dates.
- Each of the 127 was read against its passage. No made-up event was found. 74 have a date. The days that rest on the AI's general knowledge (29) are right as far as Claude knows them. One date is wrong because the speaker was: rates cut to zero "in 2007"; Control center lists it, since the AI knows the day as 16 December 2008.
- What was not good enough: one story became many entries (six for banks blocking AI agents, seven for one week of software flaws), background trivia was listed (the first S&P 500 fund, 1993), 53 events had no date although many were that week's news, and one passage shown beside an event was a different sentence with the word "just" in it. Read at that rate, all sources would give several thousand events.

## 2026-12-24 UTC: More selective Timeline reading (branch `ux/timeline-tuning`, not released yet)

- Operator: Mark was told the above and that both would be fixed in one more release. Claude prepared the branch, on `1018b4e`.
- What changes: dashboard README, "Timeline events". In short: what to list is now an instruction Mark can edit in Control center, with a more selective default; news a source reports without a day is placed about then and marked as an estimate; the passage beside an event is the one about it; the cost of the rest is estimated by length instead of by number of sources; sources read under an earlier instruction can be read again, and Mark's own changes to an event survive that; the Timeline has a search over every year. The page mode "evidence only" is gone from Control center, because no page uses it any more.
- No schema change, no new outside connection and no new package.
- Isolated verification: typecheck of server and website, and the website builds. The whole server suite on the branch and on the live code (`1018b4e`) gave 294 passed, 13 failed and 33 skipped against 287, 13 and 33 in the normal local setup, and 342 passed and 31 failed against 335 and 31 in a copy of the release check's setup. Compared check by check, 49 fail on each on the local data and none only on the branch. 7 new tests; the new and related tests pass on three databases, one of them empty. 53 protections were removed one at a time, and a test failed for each. On the made-up library, headless Chrome went through the earlier flow again, and through editing and restoring the instruction, the offer to read again, the search with and without matches, an estimated date and its explanation, a phone-width screen in dark mode and a guest's view; the only console error was the wrong date being refused, as intended.
- Not verified yet: what Sol answers under the new instruction.

## 2026-12-24 UTC: `ux/timeline-tuning` released; the five episodes read again

- Released: `1170b15`, 01:26 UTC, an operator release of `ux/timeline-tuning@e988354`, run by Mark; its checks and the health check passed and its trees match the branch. No schema change. The restart interrupted the run of analysis pages after 170 of 344, as Mark was told it would; no page was lost, and the other 174 were started again at 02:04 UTC.
- The same five episodes, 02:04 to 02:08 UTC: 41 findings, 40 events (127 before), 34 with a date, 28 calls, 59 cents. Banks blocking AI agents and the week of software flaws are one entry each, trivia is gone, and the day of each dated event was checked again against its passage. The site estimates $20.73 for the other 283 sources.
- What was still wrong: the hack of Flow and the dispute at Aave had thin entries. Transcripts were read in parts of 24,000 characters; the shows joke about or list their stories in the opening minutes, the first part made an entry from that, and the part that told the story left it out as listed.
- At 02:09 UTC the Timeline instruction was changed from Mark's browser (revision 1: leave out what is only hinted at in part 1; say what happened, to whom, how much and how it ended) and the five were read once more: 35 events, 53 cents. It settled the Aave entry and one date (MakerDAO's Peg Stability Module, December 2020 instead of 2021) but not Flow, so the parts themselves had to go.

## 2026-12-24 UTC: Each source read in one go for the Timeline (branch `ux/timeline-whole`, not released yet)

- Operator: Claude prepared the branch on `1170b15` for Mark to release.
- What changes: a source goes to the AI whole, up to 160,000 characters; measured on the live site, 280 sources have a text of their own, 9.5 million characters together, the longest 126,182. The number of events a request may give grows with its length (6 to 30). The default instruction says to take a story from where it is told and how it ended. "A few months ago" now gives only a year, because it had put in July what two episodes of late April already talk about. When a source says when in several places, the most exact one is asked for.
- No schema change, no new outside connection and no new package. After the release the instruction on the site is put back to the default.
- Isolated verification: typecheck of server and website, and the website builds. The whole server suite gave the same on the branch as on the live code (`1170b15`): 294 passed, 13 failed and 33 skipped in the normal local setup, 342 passed and 31 failed in a copy of the release check's setup, and check by check the same 49 failures on the local data. The changed tests pass on three databases, one of them empty. 56 protections were removed one at a time, and a test failed for each. Checking 30 entries against the longest possible text takes about half a second. The flow on the made-up library ran again in headless Chrome without a console error.
- Not verified yet: how well the AI does on a whole transcript; the five episodes will be read again before anything else.

## 2026-12-24 UTC: `ux/timeline-whole` released; five episodes read whole; full reading started

- Released: `3b3e9d1`, 02:28 UTC, an operator release of `ux/timeline-whole@ad43a31`, run by Mark; its checks and the health check passed and its trees match the branch. No schema change. The restart interrupted the run of analysis pages with 34 topics left; 33 were started again and finished without a failure. 346 of 634 topics now have a page, all from `gpt-6.2-sol` with the release dates, none out of date. One topic (Felipe Montealegre on DeFi incumbents) has none: three runs in a row used a figure that is not in its claims.
- The Timeline instruction was put back to the default (revision 2) and the same five episodes were read, each in one go: 29 entries, 25 with a date, 11 calls, 45 cents. Stories are told once and in full: the hack of Flow has the amount, the halt and the dropped rollback; the Kalshi, Aave and Bitget stories are one entry each. 15 of the 29 counted as big.
- Revision 3 of the instruction, 02:34 UTC, adds what weight 3 is for. Read once more: 26 entries, 23 with a date, 8 of them big (FTX, the Merge, US spot Bitcoin ETFs, Silicon Valley Bank, Tornado Cash, Black Thursday, Bitget, the software flaws of October 2026). Every entry was read against its passage. For 12 of the 23 the day comes from the AI's general knowledge and the event's window says so. The five tries together cost $2.87.
- Mark saw this comparison and the preview, and said yes on 24 December to reading the other 283 sources for about $16. The run was started from his browser at 17:12 UTC. His Timeline keeps the imported dates until he has seen the result.

## 2026-12-24 UTC: all sources read for the Timeline; joining copies built on `ux/timeline-followup`

- The full read ended at 18:00 UTC, 48 minutes after it started: 283 sources, none failed, 502 calls, $17.48 against an estimate of $15.84. With the five episodes and the imported items, 288 sources give 1,034 events: 865 with a date, 189 told by more than one source, 232 with the day from the AI's general knowledge. 49 entries that failed a check twice were left out; most corrections were for names (187) and figures (62).
- Checked by reading all 865 headlines with their dates, 26 random entries against their passages, every entry the sources and the AI date differently, and every event told by three sources or more. Dates I could check are right with few exceptions. The surprising ones of late 2026 (the Binance hack of 29 October, the change of CEO at Nvidia, the NSA's advice of 2 December) are each told by the sources as fact, most of them by several shows; the site can only be as right as they are.
- What was wrong: copies, because findings were compared with events but events never with each other (nine entries for the crash of 10 October 2025, three for the KelpDAO hack); dates a guest misremembered, where the AI knew the day (12 of 13 checked); famous events with only a year; 139 entries that only the original import has, mostly small and some misdated; and history from before Bitcoin. Mark was told and shown the preview. His Timeline still shows the imported dates.
- `ux/timeline-followup`, from the live `3b3e9d1`, corrects these without reading anything again: see dashboard README, "Timeline events". It also makes the panel's status quick (1.7 seconds on the live site, because every request looked through all stored texts for each imported date; about 0.1 on a made-up library of that size), and adds the sentence on weight 3 to the default instruction, so a restored default is the instruction the sources were read with.
- No schema change, no new outside connection and no new package.
- Isolated verification: typecheck of server and website, and the website builds. The whole server suite gave the same on the branch as on the live code (`3b3e9d1`), plus 16 new tests: 310 passed, 13 failed and 33 skipped in the normal local setup (294, 13 and 33 before), 358 passed and 31 failed in a copy of the release check's setup (342 and 31), and check by check the same 49 failures on the local data. The Timeline tests pass on three databases, one of them empty. 97 protections were removed one at a time, and a test failed for each. On a made-up library with 1,157 events, finding the look-alikes takes half a second, in steps of at most 50 milliseconds. The flow on the made-up library ran in headless Chrome, on a computer and a phone, without a console error.
- Not verified yet: how well the AI joins and dates the real events. That is the first run on the live site, about $1.50, and its result is read before Mark is asked to switch.

## 2026-12-25 UTC: `ux/timeline-followup` released; copies joined and dates looked up on the live site

- Mark released `ux/timeline-followup@5d37579` as `9c604a4` at 00:50 UTC. The released tree is the branch's. The panel's status now takes 0.37 seconds instead of 1.7.
- With his go-ahead Claude started the step for the 1,034 events that were there at 00:53 UTC from his signed-in browser. It ended without an error within ten minutes: 52 calls, $1.36 against an estimate of $1.62. 245 events got a date from the AI's general knowledge and 59 entries were joined into 40. The Timeline would now show 762 events (724 before), 185 of them told by more than one source; 79 have no date, 130 only the import has, 4 are older than Bitcoin. His Timeline still shows the imported dates.
- Dates: Claude read all 146 that changed on the Timeline. The ones it can check, about 120, are right.
- Joins: Claude read all 40. The crash of 10 October 2025 is one entry with 29 sources, the KelpDAO hack one with 18, the approval and start of the US spot Bitcoin ETFs one with 27. Five are wrong and are to be taken apart: Bitcoin's low of 9 November 2022 went into the collapse of FTX and moved its date by two days; SoFi's stablecoin went into Klarna's through a source that sums up both; Robinhood Chain's volume rank into a stock token's slip; the 200-week average into the options record of IBIT; Robinhood's AI trading accounts of July into those of September. Some titles name a side effect instead of the event ("Kelp DAO hack triggers a withdrawal crunch at Aave"). Three pairs of copies are left.
- The live version can only take out everything a source tells of an event, which is not enough where a source tells of both. `ux/timeline-accounts`, from the live `9c604a4`, lets Mark take out one account, name an event after another account, and find an event by every name its sources give it; asks the AI to put the best title first and not to join through an entry that sums up several events; rules out a date after another source already told of the event; lets the date most sources give win; and lets a month the AI is sure of stand against a source like a day does (all three that could be checked were right).
- The same branch gives the sidebar its own request, `/api/sidebar`, that only counts. Every open page asked for the whole overview (`/api/brief`, 100 KB) every five seconds and used two small counts of it. On the live site that took 0.25 to 0.54 seconds, in part of which nothing else is answered.
- No schema change, no new outside connection and no new package.
- Isolated verification: typecheck of server and website, and the website builds. In a copy of the release check's setup 362 tests passed and 31 failed (358 and 31 before; one new test for the sidebar, three for the Timeline), and check by check the branch and the live code (`9c604a4`) fail the same 49 on the local data. The Timeline tests ran twelve times in a row without a failure; the version released on 25 December has one that can fail by chance, which is corrected. 111 protections were removed one at a time, and a test failed for each. The accounts, titles and search ran in headless Chrome on the made-up library, on a computer and a phone, without a console error.

## 2026-12-26 UTC: the events are on the Timeline; passages that name what they are about

- Mark said yes, and Claude put the events found in the sources on the Timeline at 20:27:59 UTC from his signed-in browser. It went from 174 imported dates to 762 events, 144 of them big ones. He can go back at any time (Control center, Timeline).
- Claude then read the whole list, 764 entries after two were taken apart, against what it knows. Corrected by hand on the live site, as Mark's changes: Bitcoin's low of 9 November 2022 is out of the collapse of FTX, which is on 11 November again; Robinhood's trading accounts for AI agents of 1 July 2026 are out of the rollout of September. Six dates, looked up on the web or beyond doubt: BitMEX closed on 23 September 2026 (it stood on September 2025, because an episode of 29 July spoke of the coming September as if it were past), Dragonfly's fourth fund 17 February 2026, the first trading day of SpaceX 12 June 2026, Base's 200-millisecond blocks 5 November 2026, Flashblocks on Base July 2025 (an episode of December 2024 says otherwise), and the tariff sell-off 3 April 2025.
- For what happened after about May 2026 the AI knows no day: of the 185 events since June, 118 are dated about, from when a source came out.
- **Read the passage** often showed the wrong sentences: for 22 of the 38 sources of the collapse of FTX they did not have that name. The passage is chosen by the words it shares with the headline, and names of up to three letters did not count as words. On `ux/timeline-accounts` a name counts more than any other word, in full, by its initials or by the part that sets it apart. Tried in the browser on the texts of all 277 sources with an event: 66 of the 210 passages without a name from the headline now have one. The other 144 come from a block that has none. Most of those are right, because people say "they" or "the project". One lost its name in the trial, which could not use the words that date an event; the site does.
- The passages the site already has are chosen again once, shortly after the release starts, from the same blocks and without the AI. A record that changed in the meantime is never overwritten, and a source whose text cannot be had waits for the next start.
- One source, Castle Chronicle of 29 September 2026, was saved by the Telegram bot with the code of its web page after the text, and five passages on the Timeline showed that code. The Timeline now reads such a text without the code (126,182 characters become 21,339). No other source has any. Its claims still have it in their exact passages.
- No schema change, no new outside connection and no new package.
- Isolated verification: typecheck of server and website, and the website builds. In a copy of the release check's setup 367 tests passed and 31 failed (362 and 31 for this branch before; five new tests), and check by check the branch and the live code (`9c604a4`) fail the same 49 on the local data. 120 protections were removed one at a time, and a test failed for each. On the made-up library in headless Chrome the Timeline ran without a console error. There the site was also started on 331 records with old passages: within 27 seconds it had chosen all of them again, without a request to the AI, and 330 came out as they were before. In the other the shortened passage used for this trial stood in two blocks.

## 2026-12-26 UTC: `ux/timeline-accounts` released; the Timeline corrected by hand

- Mark released `ux/timeline-accounts@7c249d1` as `fbd65d1` at about 21:20 UTC. The released tree is the branch's.
- Live measurements from his signed-in browser: the panel's status takes 0.34 seconds, the sidebar 0.12 and the Timeline 0.43. The passages were chosen again after the start, without the AI: 1,007 of 1,200 now have a name from the headline, and of the collapse of FTX 31 of 37 sources show one that names it (about 15 before).
- The dates the new rules were expected to change did: Ethena's seed round July 2023, Morpho's standalone markets January 2024 and its optimizer June 2022, GOAT October 2024, DeepSeek's R1 20 January 2025, Base's Azul upgrade May 2026. In 23 places a date from the AI's general knowledge now stands against a source, all of them right as far as Claude can tell.
- Corrected by hand on the live site, as Mark's changes: SoFi's two accounts are out of Klarna's stablecoin and one event of their own (18 December 2025); Robinhood Chain's volume rank is out of the stock token's slip, and the 200-week average out of the options record of IBIT. Better titles for KelpDAO, Balancer, the crash of March 2020, Base and Klarna. Joined copies: Maker's Treasury bills, the lawsuits of June 2023 against Binance and Coinbase, and the opening of Base.
- Castle Chronicle was read again without its page code (4 calls, $0.05). It gave six events where it had given ten, because without the code its text is short and a short text may give six. The four that dropped off (quarterly inflows of the Bitcoin and Ether ETFs, Variational's airdrop, Paxos' yield-bearing gold, the merger of Aerodrome and Velodrome) come back when it is read again with the next release.
- The Timeline has 760 events; 79 more have no date.

## 2026-12-26 UTC: the day of recent events, from the web (branch `ux/timeline-web-dates`, not released yet)

- Mark said yes to looking up the approximate dates on the web, about 183 of them, for about $10. The AI knows no day after about May 2026, so they stood on the day a source came out.
- For one event at a time the site asks OpenAI, with its web search on the site's own key (`crypto_dates`, `gpt-6.2-sol` at medium reasoning, at most eight searches or page views). It takes a date only with a page the search returned, never a source of the event itself, and never a date from after a source had told of it. The event's window links the page, and Mark can say it is wrong. An event is looked up once. After a run the events with a new date are compared with the rest again.
- What is sent is built only from sources a guest may read. An event only Mark's own notes tell of is not looked up, and nothing from his notes ends up in a search.
- **New outside connection:** the server itself still connects only to OpenAI; the searches are made there. Requests are waited for and not stored (`store: false`). Background mode is not used, because answers from it have been reported to come without the list of pages.
- It starts when Mark starts it in Control center, Timeline, "Exact days from the web". From then on the events of new sources are looked up too, at most 30 a day, until he turns that off there.
- Newsletters and articles may give more events for their length than talk (six for every 8,000 characters instead of 24,000), because of what happened with Castle Chronicle.
- No schema change and no new package. New stored values: `timeline.web.auto` in `app_settings`, and the search with its page in the existing record of events. Earlier code ignores both.
- Isolated verification: typecheck of server and website, and the website builds. In a copy of the release check's setup 387 tests passed and 31 failed (367 and 31 for the live version; 20 new tests), and check by check the branch and the live code (`fbd65d1`) fail the same 49 on the local data. 185 protections were removed one at a time, 65 of them new, and a test failed for each; twelve of the new ones went unnoticed at first, and tests for them were added. On the made-up library in headless Chrome, with a stand-in for OpenAI, eight events were looked up and six found, one was looked up from its window and one page left out, on a computer and a phone, without a console error.
- Not tried yet: OpenAI's real web search, because the key is only on the server. After the release **Test** on "Dates from the web" in Control center makes one real search, then eight events are looked up and read before the rest.

## 2026-12-26 UTC: `ux/timeline-web-dates` released; the approximate dates looked up; one more joining rule (branch `ux/timeline-web-notes`, not released yet)

- Mark released `ux/timeline-web-dates@4a1a2c2` as `8200c98` at 22:24 UTC. The released tree is the branch's.
- With his go-ahead of the same day Claude ran the rest from his signed-in browser. **Test** on "Dates from the web" passed with a real search in 4 seconds. Then eight events: all got a day, and each was checked against other reports before the rest. One had stood at about 6 December and is 23 July 2026.
- The other 167: 149 got a date with a page, 18 stay as they were. No request failed. Claude read all of them, and checked the ones that had moved far or whose page did not obviously fit. Two were corrected as Mark's changes: the swap fees of Aave's website (the page gives June 2025, when the first fees moved; the switch the sources speak of was announced on 4 December 2025), and the AI labs' talks on a standards body (the month the page gives is for something else; back to about 14 September 2026).
- Four entries were joined with another after their new dates showed they were the same event.
- Eight newsletters and articles were read again, 21 calls and $0.48, and gave 60 events. Of the four that had dropped off Castle Chronicle, three are back; it did not name the merger of Aerodrome and Velodrome this time. The site then looked up the 11 new approximate dates by itself, as intended, for $0.77.
- The Timeline has 777 events: 535 with a day, 33 with about a day (about 183 before), 209 with a month, a quarter or a year. Of the 187 since June 2026, 19 are approximate (118 of 185 before). 78 have no date.
- **Cost:** $13.69 in all, against the $10 Claude had named. An event took about 7 cents, not the 5 to 6 assumed: 421 searches and 4.1 million tokens of pages for 188 requests.
- Found while reading: the site had joined events that one source lists separately, such as the end of Signature Bank and of Silvergate with Silicon Valley Bank's, or a manipulated price on Papertrade with its launch. Seven of the 777 entries were like that, and all seven were wrong or lost something. They were taken apart by hand.
- `ux/timeline-web-notes`, from the live `8200c98`, makes that a rule: two events that one source lists separately are never joined by the site, neither while filing nor when events are compared, also not through a third. Mark can still join them. No schema change, no new outside connection and no new package.
- Isolated verification of that branch: typecheck of the server; the Timeline tests, one new, ran four times in a row without a failure; each of the four places where the rule applies was removed once, and a test failed.

## 2026-12-27 UTC: the new Prep page, part 1 (branch `ux/prep-write`, not released yet)

- Mark said yes on 26 December to building the page he had designed with Claude on 16 December. Part 1 is posts and talking points; blog outlines and the week plan follow.
- A question and the claims that bear on it become four versions of a hook with two test drafts (X post, thread or LinkedIn), or talking points for a meeting. The claims are found by reading the titles of all topics first, because a search on the words of a question misses the best of them: on one of his real questions the word search gave poor matches. The page starts looking when he leaves the question.
- What the research lacks can be looked up on the web, only when he presses the button. Such facts need a page the search returned, are marked as coming from outside wherever they are used, and can be added as a source.
- Citations, figures, names, dates, quotes, lengths and openers are checked against the evidence. What fails is written again once; what still fails is saved with a warning above the draft.
- Prep leaves Hermes: `crypto_prep` (`gpt-6.2-astra`, medium reasoning) writes and `crypto_prep_research` (`gpt-6.2-sol`, medium reasoning) finds claims and searches the web. The server still connects only to OpenAI. Expected cost, not measured yet: about 6 cents to find claims, 10 for a web search and 20 to 30 for a piece.
- The instructions behind the page, its tones and its goals are two pages in Control center. Prep's old instruction had never been changed, so the new default applies at once. The old briefs stay readable.
- The branch starts from `ux/timeline-web-notes`, so the rule that keeps apart what one source lists as two events is released with it.
- Also fixed: Control center scrolled sideways on a phone because of the field for a source under Try extraction. The browser acceptance script knows the new page again, and passes 97 of 97 on the made-up library.
- No schema change and no new package. New stored value: `prep.presets` in `app_settings`; pieces are saved as Prep results like the briefs, with `version: 2`. Going back to an earlier release leaves them in the database, where the old page says it cannot show them.
- Isolated verification: typecheck of server and website, and the website builds. In a copy of the release check's setup 437 tests passed and 31 failed (387 and 31 for the live version; 50 more tests), and check by check the branch and the live code (`8200c98`) fail the same 49 on the local data. 98 protections of Prep were removed one at a time and a test failed for each; 16 of them went unnoticed at first, and tests for them were added. On the made-up library in headless Chrome, with a stand-in for OpenAI, every step of the page was walked through on a computer and a phone, in light and dark, without a console error.
- Not tried yet: how well OpenAI finds claims and writes from the real research, because the key is only on the server. After the release **Test** both jobs in Control center, then try real questions and read the results before relying on them.

## 2026-12-27 UTC: `ux/prep-write` released; Prep tried on the live site; better posts (branch `ux/prep-quality`, not released yet)

- Mark released `ux/prep-write@2fcb66e` as `14dbaf9` at 00:26 UTC. The released tree is the branch's.
- With his go-ahead Claude tried it from his signed-in browser. **Test** passed for both jobs (the writer in 4.8 seconds, the second with a real search in 4.1). One of his real questions was then written in every format. Finding claims took about 20 seconds, a web search 25, an X post 17, a thread or a LinkedIn post 20 to 22, and talking points 33 with their own claims.
- **Cost, measured:** about 5 cents to find claims, 10 for a web search and 8 for a piece; 20 to 30 had been estimated for a piece. All tests together cost $1.91.
- The claims it found were good, and so were the talking points. The thread and the LinkedIn post were good and dense. The X posts were too compressed and named people without saying who they are. One hook gave a wish to the wrong side (market makers, where the source says the team), which no check could see. The coverage text showed the short ids the AI chooses by, and "Bridge" counted every bridge between chains (61 claims).
- With Mark's yes two settings were changed in Control center for a comparison on the same claims. High reasoning for the writer: no better, 109 seconds and 36 cents with a correction. It is back at medium. A clearer instruction for posts: clearly better on two questions and in a LinkedIn post, at the same cost. It was kept (Prep, revision 4). Saving the route also stored the routes of the other jobs as they were.
- `ux/prep-quality`, from the live `14dbaf9`:
  - The new instruction is the default. Five angles are weighed before writing, and an opener goes to the draft it fits.
  - A second model (`crypto_prep_research`) compares each text with the evidence. What does not match is written again once, then stands above the draft as a warning.
  - The short ids are taken out of what Mark reads, and a company called like a thing is counted only where it is written as a name.
  - After the release Prep's instruction has to be set back to the default in Control center, because the saved one also asks for the angles, which the site now does itself.
- No schema change, no new outside connection and no new package. New stored values in a Prep result: `angles`, `compared` and `mismatches`. Earlier code ignores them.
- Isolated verification: typecheck of server and website, also from the commit alone, and the website builds. In a copy of the release check's setup 449 tests passed and 31 failed (437 and 31 for the live version; 12 more tests), and check by check it fails the same 49 on the local data as the version before Prep. All 121 protections of Prep were removed one at a time and a test failed for each; one of the 23 new ones went unnoticed at first, and its test was corrected. On the made-up library in headless Chrome, with a stand-in for OpenAI, every step was walked through on a computer and a phone without a console error, and the browser acceptance script passes 97 of 97.
- Not tried yet: whether the second model finds real mismatches without raising false ones, because it needs the key on the server. After the release a known mistake is put into a draft on purpose to see whether it is caught.

## 2026-12-29 UTC: `ux/prep-quality` released and tried; Prep part 2 (branch `ux/prep-plan`, not released yet)

- Mark released `ux/prep-quality@21702d6` as `4eb125e` at 00:12 UTC. The released tree is the branch's. Prep's instruction was then set back to the default in Control center (revision 5).
- Tried from his signed-in browser. A mistake planted in a draft (market makers asking for what the team had asked for) was caught and put right. Four real pieces followed: an X post in 54 seconds with one small warning, an X post in 48 seconds that was still 7 characters too long after its correction, a LinkedIn post in 61 seconds with two warnings about sentences that were right, and talking points in 24 seconds with nothing to correct. "Bridge" now counts 33 claims instead of 61.
- **Cost, measured:** about 5 cents to find claims, 9 to 10 for a piece that passes at once and 19 to 20 for one with a correction. All tests together cost about $0.87.
- With Mark's yes `ux/prep-plan`, from the live `4eb125e`, has three fixes and the second part of the page he approved on 16 December:
  - What the second model finds is looked at a second time before it counts, a post that is too long is cut instead of written again, and the text about what the research holds is asked for in everyday words.
  - Blog posts: three titles, what the post argues, an outline Mark changes himself, sections written one at a time or all at once, and a copy as Markdown or for a LinkedIn article with the sources as links.
  - Drafts and planning: a week with drafts, meetings, blog posts and ideas on their days, and what has no day yet. The site never posts anything.
  - The morning batch: five drafts in the background, each on its own day with another format, tone and opener.
- No schema change, no new outside connection and no new package. New stored values: `prep.plan.<id>` in `generation_meta`, one row for each entry of the plan, and `blog` and `fixed` in a Prep result, whose draft has the type `blog_post`. The version before opens a blog post without its text and has no page for the plan; posts and talking points open there as before (tried on the made-up library).
- Isolated verification: typecheck of server and website, also from the commit alone, and the website builds. In a copy of the release check's setup 496 tests passed and 28 failed (452 and 28 for the live version; 44 more tests), and check by check both fail the same 49 on the local data. All 269 protections of Prep were removed one at a time and a test failed for each; 31 of the 148 new ones went unnoticed at first, and tests for them were added. One of those tests found a mistake: a line starting with a number was copied with a stray backslash. On the made-up library in headless Chrome, with a stand-in for OpenAI, every step was walked through on a computer and a phone, in light and dark and as a guest, without a console error. The browser acceptance script has 13 new checks and passes 110 of 110.
- Not tried yet, because the key is only on the server: how good a real outline and its sections are, whether the second look clears sentences that are right without letting a real mistake through, and what a blog post and a batch cost. The two sentences that were flagged wrongly are tried again after the release.
- After the release Prep's instruction is set back to the default once more. **Restore default** keeps a copy of the text as it was that day, so the new part about blog posts does not show there by itself; it is used either way.

## 2026-12-29 UTC: `ux/prep-plan` released; Prep answers first, and ideas to pick from (branch `ux/prep-answers`, not released yet)

- Mark released `ux/prep-plan@ec1e9d6` as `991c32b` at 07:25 UTC. The released tree is the branch's.
- He used it right away. Two openers to pick before anything is written were too restrictive, he did not know what to put under "Make the question harder", and the hook section was confusing. A real question (who shaped the stablecoin laws, what they want and whether they still have a say) came back as an unhelpful result. On Drafts and planning he could not tell the drafts from the morning batch. He likes that topics are suggested, and wants to have new ones suggested until he has ticked five.
- **Why that result was bad:** Prep filled in a harder version of the question by itself, weighed five angles and wrote from the catchiest two. Both posts were about filing dates, and what he had asked was not answered anywhere. One warning was a false alarm as well: "Secretary" counted as an unknown name.
- With his yes the 17 pieces Claude had written as tests were taken off the list of drafts on the live site, each with the page's own "Not now" (`aside` on an entry of the plan). They are still in Saved work. The list only shows twelve at a time, so the first try left six; what is left was checked afterwards. Nothing else was changed there.
- `ux/prep-answers`, from the live `991c32b`:
  - A post starts with the answer: one or two sentences, what they rest on with the sources, and what is left open. The posts are built on it and may not leave it. The second model is told the question and says what the answer leaves out.
  - Other first lines come with every post and are swapped in without an AI; harder questions come with every result and are answered on a page of their own. Openers, hook versions and the harder setting are gone from the set-up.
  - Drafts and planning has two lists: "Written, needs a day" and "Ideas from your sources". Ticked ideas stay while the others are swapped for new ones. The ticked ones are written together, one post each.
  - A copy of an earlier default instruction that nobody changed follows today's default by itself, so "Restore default" does not have to be pressed after a release any more. Which text the live site holds could not be looked at beforehand, because Mark's browser was not reachable; it is checked after the release.
- No schema change, no new outside connection and no new package. New stored values in a Prep result: `answer`, `deeper` and `better`, and `about` and `openings` on a post; `single` on an idea of the plan. `hooks` and the settings' `openers` are still stored, empty, because the version before reads them without asking.
- Isolated verification: typecheck of server and website, also from the commit alone, and the website builds. In a copy of the release check's setup 503 tests passed and 28 failed (496 and 28 for the live version; 7 more tests), and check by check both fail the same 49 on the local data. All 337 protections of Prep were removed one at a time and a test failed for each; 7 of the 106 new ones went unnoticed at first, and got a test or were taken out where they did nothing. On the made-up library in headless Chrome, with a stand-in for OpenAI, every step was walked through on a computer and a phone, in light and dark and as a guest, without a console error. The browser acceptance script passes 113 of 113. Pieces and plans from before open in the new version, and those made with the new version open in the live one, there without the answer.
- Not tried yet, because the key is only on the server: how good the answers are, how often the second model finds something left out, and what a piece costs now that it has an answer. The question that went wrong is asked again first.

## 2026-12-29 UTC: `ux/prep-answers` released; Explore (branch `ux/explore`, not released yet)

- Mark released `ux/prep-answers@98682e5` as `9d15cd6` at 13:13 UTC. The released tree is the branch's. The new Prep has not been tried with a real question yet; that waits for his yes to use his OpenAI key.
- He asked for a page to go deep on a question: how all sources feed into it, what is related, his own follow-ups as far down as he likes, and a clever way to retrace his steps. He approved the drawn pages at 13:14 UTC.
- `ux/explore`, from the live `9d15cd6`:
  - A trail of questions. Each is answered from everything the research has on it, as parts or as a table when it is about several people or companies, with a number behind each line that shows the claim. Three to five questions lead on from every answer, and he can ask his own or highlight words to ask about just those.
  - The way back: the trail stands beside every answer, with what each stop said in short; when a path ends the page leads to the nearest stop with an open question; the whole trail is a map with the story so far; the browser's back button works. Everything is kept.
  - How all sources feed a question: every claim on it over time, sorted by what it is about, with what changed, who disagrees and what is missing.
  - Ways in from topics, sources, Timeline events and highlighted words, and a way out into Prep, which gets the claims and the steps of the trail.
  - One new job, `crypto_explore` (`gpt-6.2-sol`, medium), and one new page instruction, "Explore". `gpt-6.2-astra` answers only when he asks for an answer again from it: a first estimate put it at about 30 cents for each question, twice the price of Sol. The job runner of Prep became `page-jobs.ts`, which both pages use.
- No schema change, no new outside connection and no new package. New stored values in `generation_meta`: `explore.trail.<id>`, `explore.stop.<trail>.<stop>` and `explore.ideas`; a Prep piece can carry `settings.trail`. The page is closed to guests and not in their menu.
- Isolated verification: typecheck of server and website, also from the commit alone, and the website builds. In a copy of the release check's setup 558 tests passed and 28 failed (503 and 28 for the live version; 55 more tests), the same 28 in both, and check by check both fail the same 49 on the local data. That run also found three older tests that list every page and job by name; they would have stopped the release. 170 protections of Explore were removed one at a time and a test failed for each; 37 went unnoticed at first, and got a test or were taken out where they did nothing. The 93 of Prep in the files that changed were tried again and all noticed. On the made-up library in headless Chrome, with a stand-in for OpenAI, every step was walked through on a computer and a phone, in light and dark, by keyboard and as a guest, without a console error. The browser acceptance script passes 129 of 129 (16 more checks). The live version opens a database with trails in it, shows a piece that came from one, and leaves the trails alone.
- Not tried yet, because the key is only on the server: how good real answers are, how long they take and what they cost. The amounts on the page (about 15 cents for an answer, 15 more with the web, 10 for sorting all sources, 5 for suggestions, 35 for Astra) are estimates from the size of the requests; they are measured after the release, with his yes.

## 2026-12-29 UTC: Explore released and tried with real questions; improvements (branch `ux/explore-tuning`, not released yet)

- Mark released `ux/explore@efdc6f6` as `725e036` at 20:09 UTC, the same tree as the branch, and approved live tests of Explore and Prep on his OpenAI key for about $4.
- Live tests on the site, through his own browser, on 29 December between 20:12 and 20:25 UTC. Eight AI answers and lists, about $0.90:
  - His question on who matters in stablecoin law, as he typed it: 64 seconds, 10 cents, readable after 43 seconds. Only from his sources it named the senators and the disagreements, but not what office two of them hold, and it told plain facts as something a podcast host had said. With the web (117 seconds, 37 cents, 28 of them the search) it gave 16 people in four groups, by who gains and who loses power. Three of the web facts were checked against other pages and were right.
  - A suggested question (35 seconds, 7 cents), a follow-up of two words on a highlighted sentence, which was understood ("why them", 25 seconds, 5 cents), a question on the rsETH rescue (27 seconds, 6 cents), all sources on the first question sorted over time (43 seconds, 6 cents) and 16 suggested questions (2 cents).
  - The rsETH question again by `gpt-6.2-astra`: 60 seconds, 17 cents. It said that the liquidations did run, which the question had wrong and Sol had not noticed. One line kept a note after its repair.
- `ux/explore-tuning`, from the live `725e036`, after what these answers showed:
  - What happened and what a law or a product does is told as a fact, without who mentioned it on a show, in Explore and in Prep; the comparison with the sources no longer counts that as a mistake.
  - An answer says first when the question takes something for granted that was not so. What is missing is told and not asked. A table has at most 12 rows. A typed question is written again the way one would say it.
  - A line that does not hold up is repaired twice at most, instead of once.
  - A person counts by the last name alone as well: the page had said that one claim mentions a senator whom three name.
  - The page says what things really cost, in total, on every button. On the map open questions have room for three lines; claims of one day stand in a block; long source titles are cut; an empty cell says "Not found" once the web was searched. Twelve facts from the web go along into Prep instead of eight.
- Isolated verification of the branch: 561 tests passed and 28 failed in a copy of the release check's setup, the same 28 as in the live version; check by check both fail the same 49. 185 protections of Explore were removed one at a time, and a test failed for each. The sample site was walked through again without a console error.
- Not tried yet: Prep with real questions. The connection to Mark's browser was lost before it could start.

## 2026-12-30 UTC: Prep tried with real questions; what they led to (branch `ux/explore-tuning`, not released yet)

- The live tests Mark approved on 29 December went on through his own browser between 17:57 and 18:09 UTC, on the released version `725e036`. About $1.38; with the $0.90 of the day before about $2.28 of the $4.
  - A LinkedIn piece from the trail on stablecoin law: 99 seconds, 35 cents. The answer names eight people with their offices and nothing was flagged at the end. Of its two posts one ("Who keeps the deposit") is ready to use as it is.
  - His question of 28 December, typed into Prep as X posts: looking through the research 25 seconds and 5 cents, a web search 24 seconds and 13 cents (four facts), writing 90 seconds and 31 cents. It answers the question, with seven people. Two notes about one of them were needless, and one of the two posts was flat.
  - Talking points from the trail: about 100 seconds, 31 cents. Five points, four answers to pushback and three questions, of which one point and one answer kept a note.
  - All three were written a second time. Among the reasons each time were names that nobody had made up: "Office of the Comptroller of the Currency" where the evidence says OCC, "Christopher" in front of Waller, "September" at the start of a sentence. A second time doubles the price and adds half a minute.
  - Explore once more with both models on one suggested question: `gpt-6.2-sol` 44 seconds and 7 cents, one line repaired; `gpt-6.2-astra` 38 seconds and 16 cents, nothing to repair, and clearer about what follows. Astra was better in both comparisons so far.
- Changes on the branch:
  - A first name in front of the last name of someone in the evidence, a body spelled out or cut short, a month, a day or an office is no longer taken for an invented name. Checked against the evidence of the three pieces: all of those names pass now, and "Wyoming", which no source of that piece has, is still refused.
  - Which office a well-known official holds is no mistake in the comparison. The writer says what is and leaves out what it is not, leaves out ticked claims that do not help to answer the question, gives a step of a trail that is about something else a part of its own, and makes no post of a bare fact.
  - A question about something else leaves the trail behind on the set-up page, which says so and can take it back. Before, the claims of the trail stayed with any new question.
  - Pressing a button right after typing the question could lose the click, because the page changed under the pointer. It waits now until the button is let go. A link to another page right after typing no longer starts a search.
  - Prep's page says what looking, searching and writing cost. The prices in Explore follow the model picked for it in Control center, which writes the answers only.
- Isolated verification of the branch: 564 tests passed and 28 failed in a copy of the release check's setup, the same 28 as in the live version; check by check both fail the same 49. 21 new protections, the 185 of Explore and the 156 of Prep in the files that changed were each removed once, and a test failed for each; four of the new ones went unnoticed at first and got a test or were not needed. The set-up page was walked through on the sample site with a trail, a new question, a mouse, a finger and the keyboard, and Explore again from start to finish, without a console error. The browser acceptance script passes 129 of 129. No schema change, no new package and no new outside connection.
