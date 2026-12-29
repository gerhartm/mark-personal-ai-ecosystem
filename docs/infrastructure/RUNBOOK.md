# Infrastructure Operations Runbook

## Guardrails

- Never paste passwords, private keys, API keys, OAuth tokens, session cookies, recovery codes, or raw `.env` files into this repository or ordinary documentation. A generated login password may be delivered once in the authorized active client conversation when Darshan explicitly requests it; never disclose signing secrets, keys, cookies, or raw environment files there.
- Never change SSH authentication until a second key-based connection has succeeded.
- Never rely on UFW alone for Docker-published services; use the netcup provider firewall for production boundaries.
- Before every mutation, add a pending entry to `OPERATIONS-LOG.md`. Complete the entry with verification and rollback details afterward.
- Keep every new service private until its owner credential, listener boundary, persistence, and recovery path are documented and verified.

## Connect to the server

From the development Mac:

```bash
ssh mark-netcup-v2
```

Equivalent explicit command:

```bash
ssh -i "<CLIENT_ROOT>/.secrets/credentials/new-vps/ssh/mark_netcup_v2" root@159.195.16.212
```

Replace `<CLIENT_ROOT>` with the local `Mark Gerhart` client-folder path. The `mark-netcup-v2` alias already resolves this correctly on the configured development Mac.

Expected SSH public-key fingerprint:

```text
SHA256:/Yjy3IfjFbrGFhNxqMv6T1xX0hiQ1k+lKbIrb4R2Wrs
```

## Quick health check

```bash
timedatectl show -p Timezone --value
free -h
df -h /
swapon --show
systemctl --failed
sshd -T | grep -E '^(permitrootlogin|passwordauthentication|pubkeyauthentication) '
ufw status numbered
docker ps -a
```

Healthy current-state expectations:

- Timezone is `UTC`.
- Memory is approximately 15 GiB and swap is 8 GiB.
- No failed systemd units.
- Root SSH is key-only and password authentication is off.
- UFW is active.
- The five Coolify platform containers (`coolify`, `coolify-db`, `coolify-redis`, `coolify-proxy` and `coolify-sentinel`) are running and healthy. `coolify-realtime` was not present on 18 December 2026; it only drives live updates in Coolify's own pages, and nothing else uses it.
- Hermes is running with its dashboard bound only to `127.0.0.1:9119`.
- No Hermes listener exists on the server's public address, and TCP `8642` is closed.

## Resume Coolify

Record the action in `OPERATIONS-LOG.md` first.

```bash
cd /data/coolify/source
docker compose --env-file .env \
  -f docker-compose.yml \
  -f docker-compose.prod.yml \
  up -d

cd /data/coolify/proxy
docker compose up -d

docker start coolify-sentinel
```

Verify:

```bash
docker ps --format '{{.Names}} | {{.Status}} | {{.Ports}}'
curl -I --max-time 10 http://127.0.0.1:8000
```

Expected:

- `coolify`, `coolify-db`, `coolify-redis`, `coolify-proxy`, and `coolify-sentinel` are running (`coolify-realtime` too, once it is recreated; it was absent on 18 December 2026).
- Health-capable containers become healthy.
- Local HTTP returns a redirect to the login/setup flow.

## Pause Coolify

This retains containers, data, volumes, configuration, and generated secrets:

```bash
cd /data/coolify/source
docker compose --env-file .env \
  -f docker-compose.yml \
  -f docker-compose.prod.yml \
  stop

cd /data/coolify/proxy
docker compose stop

docker stop coolify-sentinel
```

Verify:

```bash
docker ps
ss -lntup
```

Expected: no running Docker containers and no public Coolify listeners.

## Initial Coolify administrator — completed 2026-07-31

Mark's approved owner email for Coolify and subsequent project-owned service accounts is `gerhartmark@gmail.com`. Use a different identity only after Mark explicitly approves the exception.

1. Resume Coolify.
2. Open `http://159.195.16.212:8000`.
3. Create the root administrator with `gerhartmark@gmail.com`.
4. Generate a unique strong password of at least 20 characters.
5. Immediately store the generated password in `.secrets/credentials/new-vps/ALL-CREDENTIALS.txt`, retaining owner-only `0600` permissions.
6. Confirm login in a fresh session.
7. Tell Mark that the account and temporary password were created so he can store and rotate it.
8. Record the account owner, exact email, creation timestamp, verification result, and rotation status in the credential records. Never place the password in non-secret documentation, logs, source files, or Git.

If the registration page shows an unexpected existing user, stop immediately. Do not attempt password resets until the database and audit state are inspected.

Apply this same process to every future client-owned account created for Hermes, OpenViking, storage, backups, monitoring, domains, or related services: use Mark's approved owner email, generate a unique password, store it in the V2 master credential file, tell Mark, and mark it for later rotation.

Completion state:

- Root administrator created for Mark with the approved owner email.
- Password hash validated against the private temporary credential.
- Root team membership and `owner` role validated.
- Public registration disabled and `/register` redirects to `/login`.
- Plaintext bootstrap password was not persisted to Coolify's server-side `.env`.
- Interactive login is intentionally deferred until a proper HTTPS endpoint exists; do not transmit the password over the raw public HTTP endpoint.

## Domain and HTTPS — pending

After the administrator exists:

1. Choose a Mark-controlled domain or subdomain for Coolify.
2. Point its DNS record to the server's public IPv4.
3. Configure the Coolify instance URL with `https://`.
4. Verify Let's Encrypt issuance and renewal configuration.
5. Verify access from a new browser session.
6. Add a netcup provider firewall policy.
7. Close direct public access to TCP `8000`, `6001`, and `6002` when no longer required.

Ports `80` and `443` remain required for web traffic and certificate issuance. Port `22` remains required for key-based administration.

## Provider firewall — pending

The production netcup policy should default-deny inbound traffic and allow only:

- TCP 22 for SSH, preferably restricted to approved operator source IPs where practical.
- TCP 80 for HTTP and certificate issuance.
- TCP 443 for HTTPS.
- Any temporary Coolify bootstrap ports only while actively needed.

Apply IPv4 and IPv6 policies. Keep the netcup console open during the first policy change and verify a second SSH session before closing the existing one.

## Coolify configuration backup — pending

`/data/coolify/source/.env` contains secrets. It must never be pasted into documentation.

Before application deployment:

1. Store an encrypted off-server backup of Coolify configuration.
2. Document the backup destination, timestamp, encryption method, retention, and restore test.
3. Create a netcup snapshot only after confirming any cost and retention behavior.
4. Test restoration before declaring the control plane production-ready.

## Hermes central brain — deployed internally

Hermes is managed by Coolify as the service `Hermes Central Brain` with service UUID `27am3wgv7vkohkenprml4s3p`. Its dashboard origin is bound only to VPS loopback and is published through the approved Cloudflare tunnel at `https://brain.forkedbrain.fyi/`.

From the development Mac, create the private dashboard tunnel:

```bash
ssh -L 9119:127.0.0.1:9119 mark-netcup-v2
```

Keep that terminal open and visit:

```text
http://127.0.0.1:9119
```

The username and temporary password are stored in `.secrets/credentials/new-vps/ALL-CREDENTIALS.txt`. Never paste the session-signing secret into a browser or chat.

Verify the deployment on the VPS:

```bash
docker ps --filter name=hermes-27am3wgv7vkohkenprml4s3p
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes --version
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes gateway status
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes config check
ss -lntp | grep ':9119'
curl -I --max-time 10 http://127.0.0.1:9119
```

Expected state:

- Hermes reports `0.19.1` / `2026.7.30`.
- The gateway is running under its supervisor.
- Configuration schema version `33` is valid.
- Only `127.0.0.1:9119` is listening for the dashboard.
- An unauthenticated request redirects to `/login`.
- Port `8642` is not published.

Persistent state is stored in Docker volume `27am3wgv7vkohkenprml4s3p_hermes-data`, mounted at `/opt/data`. Preserve this volume before recreating or deleting the service. Use the Coolify dashboard for ordinary stop, start, restart, and redeploy actions. Direct Docker commands are reserved for documented diagnostics or emergency recovery.

The current resource envelope is 2 vCPU and 4 GiB RAM with a 1 GiB reservation. Do not raise it without recording before/after host capacity and an operations-log entry.

The configuration backup created before schema migration is:

```text
/opt/data/config.yaml.pre-migrate-20260731T1138Z
```

### Hermes model provider

The active primary provider is Hermes' native `openai-api` provider with default model `gpt-5.6-sol` and reasoning effort `high`. This is the shared brain provider for Satoshi, ForkedBrain, and the Crypto Intelligence dashboard. No Hermes source, tool, or memory implementation was patched for this switch.

The raw provider key is stored only in the owner-only credential bundle and Hermes's native credential pool inside persistent data. The dashboard containers receive no model-provider credential.

Verify without exposing the key:

```bash
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes config get model.provider
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes config get model.default
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes config get agent.reasoning_effort
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes config check
```

Expected provider state:

```text
model.provider=openai-api
model.default=gpt-5.6-sol
agent.reasoning_effort=high
configuration valid at schema 33
```

The current pre-switch recovery point is:

```text
/root/mark-v2-backups/20260807T120931Z-mark-owner-simulation-sol/
```

The Anthropic credential is retained only for controlled rollback and is not selected. Do not silently switch providers or delete historical authentication state. Any future change requires a provider backup, one isolated minimal response, configuration validation, a Hermes restart, and real Satoshi plus application-level Ask tests.

The gateway status may briefly retain a recent-history message that the pre-restart process is gone. That message was produced by the deliberate restart acceptance test; verify the current process and dashboard before treating it as an incident.

### Per-task models for the Crypto dashboard

The Crypto dashboard's one-off Hermes calls (`llm.oneshot`) name a task, and Hermes routes each task through `auxiliary.<task>` in `/opt/data/config.yaml`. With nothing set for a task, Hermes uses the main model above. These settings do not change the main provider, so Satoshi, ForkedBrain, Ask, Studio and the dashboard editor are unaffected.

| Task | Used for | Setting |
| --- | --- | --- |
| `crypto_topics` | Topics: sorting claims into categories, grouping them into topics, new wording; also filing new claims | `openai-api`, `gpt-6-astra`, `api_mode: codex_responses`, reasoning `medium` |
| `crypto_analysis` | Topic analysis pages: one call per topic, written from Control Center | `openai-api`, `gpt-6-astra`, `api_mode: codex_responses`, reasoning `high` |
| `crypto_claims` | Extracting claims from each new source | not set: main model (used while the job's route in Control Center is Hermes, the default) |

Why `codex_responses`: Hermes v0.21.1 sends a task's `reasoning_effort` as a `reasoning` field. OpenAI's chat completions interface rejects that field (`400 Unknown parameter: 'reasoning'`); the Responses interface, which `api_mode: codex_responses` selects, accepts it and streams the model's progress. `hermes config set` warns that these keys are not recognized; that warning is expected, and Hermes reads them.

Apply with a backup, as the Hermes service user so the file keeps its owner and `0600` mode:

```bash
H=hermes-27am3wgv7vkohkenprml4s3p
docker exec -u hermes $H cp -p /opt/data/config.yaml /opt/data/config.yaml.pre-crypto-task-models-$(date -u +%Y%m%dT%H%MZ)
for task in crypto_topics crypto_analysis; do
  docker exec -u hermes $H hermes config set auxiliary.$task.provider openai-api
  docker exec -u hermes $H hermes config set auxiliary.$task.model gpt-6-astra
  docker exec -u hermes $H hermes config set auxiliary.$task.api_mode codex_responses
done
docker exec -u hermes $H hermes config set auxiliary.crypto_topics.reasoning_effort medium
docker exec -u hermes $H hermes config set auxiliary.crypto_analysis.reasoning_effort high
docker exec -u hermes $H hermes config check
```

Verify with the read-only model check, `tools/owner-access/hermes-model-check.py` (it makes no model call and prints no keys). Its last section must show `crypto_topics` and `crypto_analysis` going to `gpt-6-astra`, with the main model unchanged:

```bash
docker exec -i -u hermes $H /opt/hermes/.venv/bin/python - < hermes-model-check.py
```

Then run Preview in the Control Center's Topics section (70 sample claims; nothing is saved). Hermes logs each call's route as `Auxiliary crypto_topics: using openai-api (gpt-6-astra)`; the OpenAI usage page shows the same requests.

Time limits: Hermes v0.21.1 gives one-off calls a fixed 60-second timeout that takes precedence over `auxiliary.<task>.timeout`. On the Responses interface it is a no-progress window, not a cap on the whole answer: Hermes stops a stream that shows no new output for 60 seconds (logged as `Codex auxiliary Responses stream stalled` or `produced no output within 60.0s`). Stopping it also closes the connection Hermes shares between one-off calls, so another call in flight at that moment fails too (logged as `llm.oneshot failed: [Errno 32] Broken pipe`). Hermes then retries and falls back to the main model, which rejects the task's `reasoning` field, so a stalled task fails instead of being answered by Sol. On 11 November 2026, `high` stalled on 60-claim grouping batches and on a filing call; `medium` passed a preview but still stalled on about half of the 60-claim batches in a full regrouping. The dashboard therefore sends grouping batches of up to 30 claims and sorting batches of up to 60, and splits a batch that Hermes cuts off into halves instead of sending it again whole (see `dashboard/README.md`). If stalls still leave claims waiting, run Group waiting claims again, or lower the effort for `crypto_topics`. To see what happened to recent calls:

```bash
docker exec -u hermes $H sh -c 'grep -h -i -E "auxiliary crypto_|codex auxiliary|llm.oneshot failed" /opt/data/logs/*.log | sort -u | tail -20 | cut -c1-300'
```

Analysis pages send one larger request per topic (up to 40 claims with their passages) and the dashboard waits up to 15 minutes for each, but the same 60-second no-progress window applies. Since the release of 12 November 2026 these settings matter only for jobs routed through Hermes; see "Direct OpenAI route for long Crypto jobs" below. On the Hermes route, if pages fail with the time-limit reason ("The AI took longer than the time limit to answer" in Control Center's list), lower the effort and write them again; pages already written are kept, and nothing in the dashboard changes:

```bash
docker exec -u hermes $H cp -p /opt/data/config.yaml /opt/data/config.yaml.pre-crypto-analysis-medium-$(date -u +%Y%m%dT%H%MZ)
docker exec -u hermes $H hermes config set auxiliary.crypto_analysis.reasoning_effort medium
```

Rollback: `hermes config unset auxiliary.crypto_topics` (and the same for `crypto_analysis`), run as above, returns the tasks to the main model. So does copying the 28 October backup, `config.yaml.pre-crypto-task-models-*`, back over `/opt/data/config.yaml` with `cp -p` as the Hermes user; the 11 November backup, `config.yaml.pre-crypto-responses-*`, holds the failing pre-fix settings and is kept only as a record. Hermes rereads `config.yaml` when it changes, so no restart is needed in either direction.

### Direct OpenAI route for long Crypto jobs

Approved by Mark on 12 November 2026 as a deliberate exception to "Hermes is the single central brain": the Crypto site may call OpenAI directly for its long batch jobs, topic sorting (`crypto_topics`) and analysis pages (`crypto_analysis`). Measured reason: Hermes ends any one-off answer that shows no progress for 60 seconds (above), which forced medium reasoning, small batches and split requests, and its fallback to the main model fails these tasks; the newest Hermes release (v0.23.1) and its development branch keep the same 60-second limit for `llm.oneshot`. Hermes remains the brain for everything else: Satoshi and Telegram, memory, Ask, Studio, Prep, Quiz and claim extraction are unchanged.

Extended by Mark on 16 December 2026: claim extraction (`crypto_claims`) is a third job in the same panel, with the same route, model and reasoning choices, so the model that reads new sources can be chosen before a large batch of podcast transcripts is processed. Its default is Hermes, which runs it on the main model as before; on OpenAI direct a call may take up to 15 minutes. Control Center's Try extraction runs claim extraction again on one source already on the site, through OpenAI direct with a chosen model, and shows the result beside the stored claims; it saves nothing to the research and its calls are not counted in the job's usage. Switching claim extraction back to Hermes in the panel undoes the route; Try extraction needs nothing undone. The same day the model list gained `gpt-6.2-astra`, `gpt-6.2-sol` and `gpt-6.1-terra`, OpenAI's current models, for every job and for Try extraction, so extraction can be compared on them; no job's default changed. Removing a model from the list leaves any job already set to it unchanged until its route is saved again, so switch such a job first.

Extended by Mark on 18 December 2026, who asked for as much as possible to move to OpenAI directly: the Haseeb and Tarun bots (`crypto_creators`) and Ask on topic pages (`crypto_ask`) are two more jobs in the panel. Both default to OpenAI direct with `gpt-6.2-astra`, at medium reasoning for the bots and low for Ask, because a person waits for each answer; the site gives up on a bot draft after 5 minutes and on an answer after 3, and checks for a finished answer every second rather than every four. The bots read every Chopping Block episode on the site for each request instead of Studio's Creator Reference lens, and Ask adds the closest matches from the rest of the research in place of the Hermes agent's memory search. Without a key, or switched back to Hermes in the panel, both get one answer from Hermes's model like the other jobs, without the agent's tools. The old site's Quiz was removed from the backend in the same change; its tables and 15 past sessions stay in the database. Satoshi and Telegram, Studio, Prep, capture and YouTube transcripts stay on Hermes.

Extended by Mark on 26 December 2026: searching the web for the day of a Timeline event (`crypto_dates`) is a job of its own, on OpenAI direct only, with `gpt-6.2-sol` at medium reasoning. The request carries OpenAI's web search, is waited for up to 4 minutes and is not stored. **Test** on this job makes one real search and passes only if OpenAI says which page it found; run it after a release that touches the AI connection.

Extended by Mark on 26 December 2026: Prep moved off Hermes with its new page. Writing (`crypto_prep`) uses `gpt-6.2-astra` at medium reasoning and may take up to 8 minutes; finding claims and looking up outside facts (`crypto_prep_research`) uses `gpt-6.2-sol` at medium reasoning, up to 4 minutes, and only on OpenAI direct because it can search the web. The web is searched only when Mark presses the button. Since 27 December 2026 the second job also compares every text with its sources, one more request for each piece, and since 28 December 2026 it looks at what it found a second time and cuts posts that are too long, one small request each when there is something to do. Since 29 December 2026 it is told the question as well and says what the answer leaves out, in the same request. A blog post takes one request for its outline and one for each time sections are written; the ideas Mark ticks on Drafts and planning are written two at a time, seven at the most. **Test** both jobs in Control Center after the release; the test of `crypto_prep_research` makes one real search. Going back to an earlier release brings back the old brief page; pieces written with the new one stay in the database and do not open there. Going back only as far as `4eb125e` keeps posts and talking points as they are; blog posts and the plan stay in the database, but there a blog post opens with its question and without its text, and the plan has no page (tried on the sample library). Going back only as far as `991c32b` keeps everything open: a post made with the version after it shows there without its answer, its other first lines and its harder questions, which stay in the database (tried on the sample library). Satoshi and Telegram, Studio's draft routes, capture and YouTube transcripts stay on Hermes.

Extended by Mark on 29 December 2026: Explore answers questions from the research on a trail he can go back along. `crypto_explore` uses `gpt-6.2-sol` at medium reasoning, up to 5 minutes for one answer, and `gpt-6.2-astra` only when he asks for an answer again from the stronger model. Each question takes one request to find where to look and one or two to compare the answer with its sources (`crypto_prep_research`), one for the answer, and one more when lines have to be written again. Sorting all sources on a question and suggesting questions are one request each, only when he presses the button, and so is a web search. **Test** `crypto_explore` in Control Center after the release. Trails are rows in `generation_meta` (`explore.trail.<id>`, `explore.stop.<trail>.<stop>`), so they are in every backup of the database. Going back to an earlier release hides the page and leaves them where they are; pieces written from a trail open there as usual.

How it works: the site sends each request to OpenAI's Responses API in background mode (`background: true`, `store: true` so a long answer can still be read, answer requested as JSON, with every input saying "JSON" as OpenAI's JSON mode requires), checks back every few seconds until it finishes, then deletes the stored copy. There is no 60-second limit; the site cancels a request still queued after 5 minutes or unfinished after 25 minutes (topics) or 30 minutes (analysis). Analysis pages are written four at a time on this route and one at a time through Hermes. Control Center's AI connection panel shows whether the key is present, sets each job's route (OpenAI direct or Hermes), model and reasoning level, tests a route with a small request, and shows each job's calls, failures and tokens for the last seven days. Without a key, jobs set to OpenAI direct go through Hermes and the panel says so. A failed direct call is reported, never retried through Hermes.

Install the key (run as root on the server). Mark creates the key in the OpenAI Platform dashboard, in the project that holds the credits, and pastes it only into this prompt; it is not shown on screen and is not kept in shell history:

```bash
K=/srv/mark-v2/secrets/crypto-dashboard-openai-key
install -m 0600 /dev/null "$K"
read -rsp 'Paste the OpenAI key, then press Enter: ' KEY; echo; printf '%s' "$KEY" > "$K"; unset KEY
chown --reference=/srv/mark-v2/secrets/crypto-dashboard-session-secret "$K"
chmod --reference=/srv/mark-v2/secrets/crypto-dashboard-session-secret "$K"
wc -c < "$K"   # prints only the length; expect well over 40
```

Mount it into the site (the live definition is `/srv/mark-v2/crypto-dashboard/deploy/docker-compose.production.yml`; the release tool changes only its image line, so this edit persists):

```bash
C=/srv/mark-v2/crypto-dashboard/deploy/docker-compose.production.yml
cp -p "$C" "$C.pre-openai-$(date -u +%Y%m%dT%H%MZ)"
python3 - "$C" <<'EOF'
import sys
path = sys.argv[1]
text = open(path).read()
if 'OPENAI_API_KEY_FILE' in text:
    sys.exit('Already added; nothing changed.')
env = "      TURNSTILE_SECRET_KEY_FILE: /run/secrets/crypto-dashboard-turnstile-secret\n"
vol = "      - /srv/mark-v2/secrets/crypto-dashboard-turnstile-secret:/run/secrets/crypto-dashboard-turnstile-secret:ro\n"
if text.count(env) != 1 or text.count(vol) != 1:
    sys.exit('The file differs from the expected layout; nothing changed. Stop and ask.')
text = text.replace(env, env + "      OPENAI_API_KEY_FILE: /run/secrets/openai-api-key\n")
text = text.replace(vol, vol + "      - /srv/mark-v2/secrets/crypto-dashboard-openai-key:/run/secrets/openai-api-key:ro\n")
open(path, 'w').write(text)
print('Added the key file to the Crypto site definition.')
EOF
docker compose -p crypto-dashboard-20260905t095230z -f "$C" config -q && echo 'Definition is valid.'
```

Create the key file before adding the mount: Docker turns a missing mount source into an empty directory. The next release recreates the site with the mount; to apply it without a release, run `docker compose -p crypto-dashboard-20260905t095230z -f "$C" up -d --no-deps crypto-dashboard`. Then open Control Center → AI connection: it must say the key is connected, and **Test** on each job must pass through OpenAI.

Switch a job back to Hermes in the same panel (saved and audited as `ai.routes`; refused while a Topics or analysis job runs). To remove the route entirely, restore the `.pre-openai-*` copy of the definition, recreate the site as above, and delete the key file; every job then goes through Hermes. To rotate the key, create a new one in the OpenAI dashboard, run only the `read` line of the install block (it rewrites the file in place, so the site uses the new key on its next call), check the length, then revoke the old key. Running the whole block again replaces the file with a new one, which the running site does not see until it is recreated: the container's mount keeps the file it started with.

### Transcript feed: Google service account

Approved by Mark on 16 December 2026. The Crypto site reads Mark's Podcast sheet and the transcript files it links to with a Google service account, imports finished episodes and writes YES in the sheet's "Added to Satoshi?" column (dashboard README, "Transcript feed"). The account can open only the sheet and folders Mark shares with it. The site calls Google's APIs; nothing new is exposed, and Cloudflare, DNS and the tunnels are unchanged.

Create the account (Mark, signed in to the Google account that owns the sheet):

1. In the Google Cloud console, create a project (for example `intel-desk-feed`) and enable the Google Sheets API and the Google Drive API for it.
2. Under IAM & Admin → Service accounts, create a service account (for example `transcript-feed`). It needs no project roles.
3. On the account, Keys → Add key → Create new key → JSON. The browser downloads the key file. Copy the account's email address.
4. Share the Podcast sheet with that address as an editor, and the folders holding the transcripts (DOCS FILES and PDF FILE, or a folder above both) as a viewer. Untick "Notify people".

Install the key (from Mark's computer, then as root on the server). The key goes straight to the server's secrets folder and is never shown on screen:

```bash
scp ~/Downloads/<key file>.json forkedbrain:/srv/mark-v2/secrets/crypto-dashboard-google-sa.json
```

```bash
K=/srv/mark-v2/secrets/crypto-dashboard-google-sa.json
chown --reference=/srv/mark-v2/secrets/crypto-dashboard-session-secret "$K"
chmod --reference=/srv/mark-v2/secrets/crypto-dashboard-session-secret "$K"
python3 -c "import json,sys; k=json.load(open(sys.argv[1])); print(k['type'], k['client_email'])" "$K"   # prints only the type and address
```

Then delete the downloaded copy on the computer. Mount it into the site (the live definition is `/srv/mark-v2/crypto-dashboard/deploy/docker-compose.production.yml`; the release tool changes only its image line, so this edit persists). Create the key file first: Docker turns a missing mount source into an empty directory.

```bash
C=/srv/mark-v2/crypto-dashboard/deploy/docker-compose.production.yml
cp -p "$C" "$C.pre-google-$(date -u +%Y%m%dT%H%MZ)"
python3 - "$C" <<'EOF'
import sys
path = sys.argv[1]
text = open(path).read()
if 'GOOGLE_SERVICE_ACCOUNT_FILE' in text:
    sys.exit('Already added; nothing changed.')
env = "      OPENAI_API_KEY_FILE: /run/secrets/openai-api-key\n"
vol = "      - /srv/mark-v2/secrets/crypto-dashboard-openai-key:/run/secrets/openai-api-key:ro\n"
if text.count(env) != 1 or text.count(vol) != 1:
    sys.exit('The file differs from the expected layout; nothing changed. Stop and ask.')
text = text.replace(env, env + "      GOOGLE_SERVICE_ACCOUNT_FILE: /run/secrets/google-service-account\n")
text = text.replace(vol, vol + "      - /srv/mark-v2/secrets/crypto-dashboard-google-sa.json:/run/secrets/google-service-account:ro\n")
open(path, 'w').write(text)
print('Added the Google key file to the Crypto site definition.')
EOF
docker compose -p crypto-dashboard-20260905t095230z -f "$C" config -q && echo 'Definition is valid.'
docker compose -p crypto-dashboard-20260905t095230z -f "$C" up -d --no-deps crypto-dashboard
```

Verify in Control Center → Transcript feed: it names the service account's address; paste the Podcast sheet's link and the counts of ready, held and already-present episodes appear. A file the account cannot open is reported with its status and the address to share it with.

Rotate: create a new JSON key in the console, copy it over the same file with `scp`, recreate the site with the `up -d` line above, then delete the old key in the console. Remove: restore the `.pre-google-*` copy of the definition, recreate the site, delete the key file, delete the key (or the service account) in the console, and stop sharing the sheet and folders with it.

### Telegram owner-experience acceptance mode

Darshan's existing allowlisted implementation chat is intentionally configured as a bounded Mark owner-experience test. The native Telegram channel prompt makes Satoshi address that chat as Mark and retrieve Mark's canonical context, while the gateway's numeric-user allowlist remains the real access boundary.

Verify without printing the real chat ID or prompt:

```bash
docker exec -u hermes hermes-27am3wgv7vkohkenprml4s3p /opt/hermes/.venv/bin/python -c "import yaml; c=yaml.safe_load(open('/opt/data/config.yaml')); p=c['platforms']['telegram']['extra'].get('channel_prompts', {}); print(len(p)); print(any('owner-experience acceptance testing' in str(v) for v in p.values()))"
docker exec -u hermes hermes-27am3wgv7vkohkenprml4s3p hermes sessions list --source telegram --limit 20
```

Expected configuration result is one prompt and `True`. After a deliberate identity-behavior change, back up recent Telegram session state and remove only the tester sessions so cached conclusions do not override the new instructions. Never remove OpenViking memory for this purpose. The accepted pre-change recovery point is `/root/mark-v2-backups/20260807T120931Z-mark-owner-simulation-sol/`.

To end the simulation, restore the backed-up config or remove only the tester's channel prompt through Hermes's supported config path, restart Hermes, and send a new test message. Do not change the allowlist, token, memory provider, or Mark's canonical profile.

## OpenViking native memory — deployed privately

OpenViking runs as `openviking-27am3wgv7vkohkenprml4s3p` in the same Coolify Compose resource as Hermes. It has no host-published port, DNS record, Traefik route, Cloudflare ingress, or user-facing interface. Hermes reaches it only at `http://openviking:1933` on the isolated stack network.

Verify the runtime without printing credentials:

```bash
docker inspect -f '{{.State.Status}} {{.State.Health.Status}} {{json .HostConfig.PortBindings}}' openviking-27am3wgv7vkohkenprml4s3p
docker exec openviking-27am3wgv7vkohkenprml4s3p ov status
docker exec hermes-27am3wgv7vkohkenprml4s3p hermes memory status
docker exec openviking-27am3wgv7vkohkenprml4s3p stat -c '%n|%a|%u:%g' /app/.openviking/ov.conf /app/.openviking/master.key
```

Expected state:

- OpenViking is `running` and `healthy`, with `{}` port bindings.
- `ov status` reports connected/healthy, zero queue errors, healthy VectorDB, models, lock, retrieval, and filesystem.
- Hermes reports provider `openviking`, plugin installed, and status available.
- `ov.conf` and `master.key` remain mode `0600`.
- OpenViking 0.4.11 may return `503` from its unauthenticated `/ready` root-namespace probe while the authenticated tenant and all `ov status` components are healthy. Record the discrepancy; do not patch native code or expose the service to suppress it.

The accepted consistent backup is:

```text
/root/mark-v2-backups/20260731T175000Z-openviking-acceptance/openviking-data.tar.gz
```

Verify its checksum with `sha256sum -c SHA256SUMS` from that directory. A restore test must always use a disposable volume, the same pinned image, no host port, and a unique container name. Never mount the restored volume into the production container or run two writers against the production volume. Delete only the disposable container and volume after exact read/search verification.

For rollback, first set Hermes back to built-in memory using its supported configuration command, verify `hermes memory status`, then remove only the OpenViking service while retaining `27am3wgv7vkohkenprml4s3p_openviking-data`. No DNS or Cloudflare change is involved.

## Updating Coolify

Do not run an upgrade without:

1. Reviewing the current release notes.
2. Capturing container status and disk usage.
3. Confirming a recent recoverable backup.
4. Adding a pending operations-log entry.

The official installer and upgrade logs live under `/data/coolify/source/`.

After upgrade, verify:

```bash
docker ps
docker inspect coolify --format '{{.Config.Image}} | {{.State.Health.Status}}'
curl -I --max-time 10 http://127.0.0.1:8000
systemctl --failed
df -h /
```

## SSH recovery

If normal SSH fails:

1. Open netcup SCP.
2. Select the server.
3. Open **Screen** for console access.
4. Confirm networking and `sshd`:

```bash
ip addr
ss -lntp | grep ':22'
systemctl status ssh
sshd -t
```

5. Confirm the authorized key and permissions:

```bash
ls -ld /root /root/.ssh
ls -l /root/.ssh/authorized_keys
ssh-keygen -lf /root/.ssh/authorized_keys
```

Expected permissions:

- `/root/.ssh`: `0700`
- `/root/.ssh/authorized_keys`: `0600`

## Firewall recovery

If UFW blocks required host access, use the netcup console:

```bash
ufw status numbered
ufw disable
```

Diagnose and correct the rules before re-enabling:

```bash
ufw --force enable
```

Remember that Docker-published ports may bypass UFW. Diagnose Docker exposure with:

```bash
docker ps --format '{{.Names}} | {{.Ports}}'
iptables -S DOCKER-USER
```

## Swap recovery

Check:

```bash
swapon --show
grep '^/swapfile ' /etc/fstab
sysctl vm.swappiness vm.vfs_cache_pressure
```

If `/swapfile` is missing after a reboot, recreate it using the exact procedure in `BUILD-LOG.md`.

## Complete Crypto semantic import

Accepted state:

- OpenViking contains exactly 131 source/artifact identities and 66 event identities.
- Exact reconciliation found all 197 targets with zero locked, missing, or error results.
- The acceptance replay produced 197 skips, zero creates, and zero failures.
- The queue is idle with zero errors; Hermes reports OpenViking installed and available.
- Production Crypto Ask returned through Hermes with eight evidence records and four citations, all resolving to returned canonical evidence.
- The accepted recovery point is `/root/mark-v2-backups/20260805T112800Z-post-complete-crypto-import/`; its checksum and disposable restore test passed.

For any future replay, use the deterministic target `stat` guard in
`apply_crypto_packets.py`. Never use semantic search to decide identity, never
reuse an existing receipt filename, and never add a second memory/vector layer.
After any new ingestion, require an idle zero-error queue, exact target
reconciliation, a skip-only replay, representative deep reads, and a new
checksum/restore-tested backup.

The authoritative acceptance counts and estimated model cost are in
`docs/migration/CRYPTO-V2-MIGRATION-REVIEW.md`. The import did not alter
Cloudflare, DNS, tunnels, the legacy hostname, Telegram, or dashboard code.

## Next application sequence

The isolated V2 Cloudflare tunnel, `brain`, `manage`, and `manage-realtime` hostnames, edge HTTPS, loopback binding, and shared Cloudflare Access application are complete.

1. **Completed:** freeze the official Hermes release, image digest, persistent path, environment contract, resource limits, health checks, and rollback procedure.
2. **Completed:** deploy one internal-only Hermes profile as the central brain through Coolify.
3. **Completed for the provider-free baseline:** validate gateway supervision, authentication, configuration, hard-stop guardrails, resource limits, loopback exposure, and restart persistence.
4. **Completed for the baseline:** connect Mark's approved OpenAI Platform credential through `openai-api`; select GPT-5.6 Sol; validate model discovery, exact-response inference, permissions, and restart persistence.
5. **Completed:** deploy the official self-hosted OpenViking provider as a separate internal Coolify service with persistent encrypted storage and no public exposure.
6. **Completed:** connect Hermes through the official OpenViking provider path and verify tenancy, write/search/read, independent restarts, consistent backup, disposable restore, credential escrow, and temporary-access cleanup.
7. **Completed:** add and live-test only the thin Crypto-specific identity, visible provenance, replay guard, and receipt logic that Hermes/OpenViking do not already provide.
8. **Completed:** promoted native OpenAI API `gpt-5.6-sol` with high reasoning as the shared Hermes default after an isolated canary and Satoshi owner-context acceptance.
9. **Completed for synthetic data:** run native URL/document/transcript/event acceptance, exact retrieval, replay-skip, failure-receipt, and cleanup tests.
10. **Superseded by the complete plan:** the earlier 47-source/66-event bundle remains a historical dry-run artifact.
11. **Completed:** build and independently verify the complete 131-source/artifact plus 66-event semantic bundle, normalized dashboard database, 89-file media archive, and Claude Code handoff.
12. **Completed:** stage and verify the immutable dashboard database and media originals privately on the VPS.
13. **Completed:** imported all 197 semantic packets through native OpenViking, proved a 197-skip replay, verified exact reads and production Hermes citations, and restore-tested the post-import backup.
14. **Claude Code boundary:** Claude may begin isolated dashboard information architecture and implementation from the frozen handoff; do not cut over the legacy hostname until both semantic-memory and dashboard acceptance gates pass.

The governing architecture rule remains: **Hermes first; build only verified gaps.**

## ForkedBrain command center operations

Current accepted release: `20260811T132229Z`

Runtime contract:

- container: `forkedbrain`
- image: `mark-forkedbrain:20260811T132229Z`
- loopback origin: `http://127.0.0.1:9320`
- application network: `27am3wgv7vkohkenprml4s3p`
- release link: `/srv/mark-v2/forkedbrain/current`
- read-only database: `/srv/mark-v2/forkedbrain/data/crypto-intelligence.db`
- runtime environment: `/srv/mark-v2/secrets/forkedbrain.env`
- mounted Hermes password file: `/srv/mark-v2/secrets/forkedbrain-hermes-password`

### Routine status

```bash
docker ps --filter name=^/forkedbrain$ --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
curl -fsS http://127.0.0.1:9320/api/health
docker inspect forkedbrain --format '{{.HostConfig.ReadonlyRootfs}} {{.Config.User}} {{json .HostConfig.SecurityOpt}}'
```

Expected state is healthy, `127.0.0.1:9320->3000/tcp`, read-only root filesystem, user `nextjs`, and `no-new-privileges:true`.

### Restart

```bash
docker restart forkedbrain
docker inspect forkedbrain --format '{{.State.Health.Status}}'
curl -fsS http://127.0.0.1:9320/api/health
```

Do not treat `starting` as accepted. Wait for `healthy` and require `{"status":"ok","database":"ok"}`.

### Stop and start

```bash
docker stop forkedbrain
docker start forkedbrain
```

Stopping ForkedBrain does not stop Hermes, OpenViking, Coolify, the V2 tunnel, or the legacy Crypto service.

### Roll back the application

The latest accepted predecessor is retained as stopped container `forkedbrain-rollback-20260803T1408Z` and image `mark-forkedbrain:20260803T1408Z`.

```bash
docker stop forkedbrain
docker rename forkedbrain forkedbrain-failed-<utc-release>
docker rename forkedbrain-rollback-20260803T1408Z forkedbrain
docker update --restart=unless-stopped forkedbrain
docker start forkedbrain
```

Then wait for healthy status and run the routine status checks. Do not remove the failed container until its logs are captured and the cause is understood.

### Refresh the read-only database copy

Never mount a live WAL-mode workstation database directly into production. Create a consistent copy with SQLite's backup mechanism, switch only the copy to `journal_mode=DELETE`, and validate it before transfer:

```bash
sqlite3 <source-database> ".backup '<temporary-copy>'"
sqlite3 <temporary-copy> "PRAGMA journal_mode=DELETE; PRAGMA quick_check; PRAGMA foreign_key_check;"
```

Require `ok`, no foreign-key rows, the expected 164 indexed memories, and the expected source/event/artifact reconciliation. Stop ForkedBrain, replace only `/srv/mark-v2/forkedbrain/data/crypto-intelligence.db`, restore owner/group and mode `0440`, start ForkedBrain, and repeat API, restart, and hash checks. Never replace the authoritative local handoff while performing this refresh.

### API acceptance

The health endpoint is intentionally available only on the loopback origin. Every data or chat endpoint must reject a request without Cloudflare's authenticated identity header. With an approved identity, require:

- graph HTTP `200`, exactly 20 total visible nodes, 16 ranked memory records, at least one retained research conversation when conversation data exists, and the current total of 164 indexed memories
- detail HTTP `200` with real body, metadata, and stored insights where available
- chat reaches Hermes and returns a non-empty answer through the configured native OpenAI API provider
- unknown or unapproved identities receive HTTP `401`

### Root-domain verification

Before root DNS exists, add `forkedbrain.fyi` to the existing Cloudflare Access application with the same exact-email policy used for management. Then add the root tunnel ingress immediately before the final `http_status:404` rule:

```yaml
- hostname: forkedbrain.fyi
  service: http://127.0.0.1:9320
```

Validate the ingress file before restarting cloudflared. Externally, an unauthenticated request must redirect to the existing Cloudflare Access organization. Test Mark and Darshan separately. After authentication, verify the overview, graph, real memory detail, search/filter, and Hermes credit-state message. Recheck `brain`, `manage`, `manage-realtime`, and `intel` after the root change.

## Crypto Intelligence dashboard operations

Current accepted application release: `20260905T095230Z`

Runtime contract:

- container: `crypto-dashboard`
- image: `mark-crypto-dashboard:20260905T095230Z`
- loopback origin: `http://127.0.0.1:9330`
- authentication gateway: `http://127.0.0.1:9331`
- application network: `27am3wgv7vkohkenprml4s3p`
- database directory: `/srv/mark-v2/crypto-dashboard/data`
- private media archive: `/srv/mark-v2/crypto-legacy-media/v1`
- runtime environment: `/srv/mark-v2/secrets/crypto-dashboard.env`
- mounted Hermes password file: `/srv/mark-v2/secrets/forkedbrain-hermes-password`
- mounted OpenViking tenant key: `/srv/mark-v2/secrets/crypto-dashboard-openviking-key`
- mounted Satoshi registration secret: `/srv/mark-v2/secrets/satoshi-dashboard-sync-key`
- mounted login password verifier: `/srv/mark-v2/secrets/crypto-dashboard-login-password`
- mounted session signing secret: `/srv/mark-v2/secrets/crypto-dashboard-session-secret`
- mounted Turnstile secret: `/srv/mark-v2/secrets/crypto-dashboard-turnstile-secret`
- versioned deployment definition: `dashboard/deploy/docker-compose.production.yml`

Preferred application rollback: `mark-crypto-dashboard:20260905T084059Z` with
stopped container `crypto-dashboard-rollback-20260905T084059Z`. Candidate
`20260903T162235Z` was superseded after browser interaction exposed a navigation
cleanup defect and must not be treated as an accepted rollback target. The
pre-release database backup is
`/srv/mark-v2/crypto-dashboard/backups/pre-20260905T095230Z/crypto-intelligence.db`.
Restore a database backup only when data rollback is explicitly required.

### Routine status

```bash
docker ps --filter name=^/crypto-dashboard$ --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
curl -fsS http://127.0.0.1:9330/api/health
docker inspect crypto-dashboard --format '{{.HostConfig.ReadonlyRootfs}} {{.Config.User}} {{json .HostConfig.SecurityOpt}}'
```

Expected state is healthy, `127.0.0.1:9330->5183/tcp`, read-only root filesystem, user `dashboard`, and `no-new-privileges:true`. The database directory is the only writable application mount. Media, the Hermes password file, the tenant-scoped OpenViking key, and the Satoshi registration secret are read only. No model-provider key is mounted.

### Authenticated acceptance

The application uses its own shared-password login. The browser must receive an HttpOnly, Secure, SameSite Lax session cookie that expires after 12 hours. Every private API must reject an anonymous request with HTTP `401`. The username and actor are `mark`; never record the password in source, documentation, command history, or environment. The password verifier and session secret are mounted as owner-only files.

Cloudflare Turnstile must be visible on the login page and verified server-side. Production uses a real managed widget restricted to `crypto.forkedbrain.fyi`, with `TURNSTILE_EXPECTED_HOSTNAME=crypto.forkedbrain.fyi` and `TURNSTILE_EXPECTED_ACTION=workspace_login`. Cloudflare Access is intentionally absent only from Crypto so Mark can use the custom login directly. The shared Access application must continue to protect `forkedbrain.fyi`, `manage.forkedbrain.fyi`, and `manage-realtime.forkedbrain.fyi`.

Since 22 December 2026 anyone may also come in as a guest from the same page: one click after the Turnstile check opens a 24-hour read-only session cookie with `role: guest`. It reaches five reading APIs and gets `403 guest_not_allowed` from everything else. To close the site to guests, use Control center, Public guest access, Turn off; it signs every guest out on their next request. If the panel cannot be reached, set `auth.guest_access` in `app_settings` to `{"on":false}`. The rules are in `dashboard/README.md`, "Public guest access".

The sign-in check goes by the route the server matched, never the raw address. After any change to the hooks in `index.ts`, run `test/auth-addresses.test.ts` and confirm that a request without a cookie to `/%61pi/facets` answers `401` on the live site.

With a valid application session, require:

- brief reports 66 events, 54 sources, and 89 media files
- `GET /api/intelligence` reports `connected=true`, a 24-hour refresh interval,
  and the latest accepted briefing
- a disposable-canary `POST /api/intelligence/refresh` returns a non-empty
  briefing with at least one verified HTTP or HTTPS source
- media streaming supports byte ranges and returns HTTP `206`
- Ask returns `mode=answered`, `state=connected`, a non-empty answer, and at least one canonical evidence record (`mode=hermes` before 18 December 2026)
- `GET /api/ingestion` reports `configured=true` and `connected=true`
- Capture accepts URL and pasted-text requests only after OpenViking accepts them, skips exact duplicates, and records no local source on provider failure
- Satoshi Crypto registration reports two persistent `ready` proof jobs, rejects missing or invalid service credentials, keeps one canonical source on replay, and remains available after dashboard and ForkedBrain restarts
- `GET /api/studio/status` reports `connected=true`, exactly the six supported draft formats, and the `mark` and `creator_reference` writing lenses
- Studio generation is exercised only in the disposable release canary: require a non-empty Hermes draft, the selected writing lens in the immediate and stored responses, at least one resolvable canonical citation, revision `0`, an appended revision `1`, and an unchanged production draft count
- Quiz was removed on 18 December 2026: `/api/quiz/*` answers 404, and the quiz tables keep their rows
- database `PRAGMA integrity_check` is `ok` and `PRAGMA foreign_key_check` returns no rows

Capture uses OpenViking's native URL/text acquisition path and Hermes's native
media skill for YouTube transcripts. YouTube is accepted only after a non-empty
transcript is stored and an exact native readback succeeds. Exact duplicates may
repair a stale capture and refresh the existing FTS projection. Private or
loopback targets are rejected. X and Instagram links are not claimed as captured;
the current interface asks for pasted source text instead. Do not add a custom
scraper, queue, vector database, or memory service around it. OpenViking's
approved VLM and embedding providers are funded and available. Before a release
that changes ingestion behavior, use a disposable fixture and require native
acceptance, search/read recall, and cleanup. If a
provider failure materialises a remote target, the application removes that
exact remote-only resource or returns `memory_processing`; it must never promote
the source to the local database while memory is incomplete.

Studio uses the existing native Hermes agent path and the existing Crypto
database. The application may select and serialize bounded corpus evidence, but
must not add a second agent, model provider, vector store, or reasoning engine.
The Mark lens loads `crypto-intelligence` and `humanized-content`. The Creator
Reference lens loads `creator-reference` and `humanized-content`, affects only
expression, and must return a clear unavailable state until manually supplied
reference material is present. Both use the same OpenViking memory.
Generated content is accepted only after canonical event/source citations
resolve locally. Invalid or missing citations must fail without creating a
draft. Revision `0` is the Hermes generation and browser edits append revisions;
they never replace the original. Edits to newly generated drafts must retain at
least one resolvable canonical citation and must reject invented citations
without creating a partial revision. Migrated legacy drafts retain their
existing edit contract. Run live generation acceptance only against a disposable
canary database because a successful request intentionally creates a draft.

Daily Intelligence uses Hermes's native full-agent session and native web tool.
The configured search backend is the key-free DDGS provider. It adds no service,
scraper, provider key, database, or reasoning layer. After recreating the Hermes
container, restore the native optional dependency and verify the backend:

```bash
hermes tools post-setup ddgs
hermes config set web.backend ddgs
hermes config get web.backend
```

The dashboard requests no more than five focused searches per review, stores
only the accepted bounded JSON briefing in the existing `generation_meta`
table, and retains the previous accepted briefing if validation fails. Scheduled
work runs at most once per 24 hours. A failed scheduled attempt also backs off
for 24 hours, so a transient failure cannot create a paid retry loop. Manual
refresh is limited to once every ten minutes per authenticated user and IP.
Hermes researches and recommends only; it does not publish, message, modify
accounts, or perform an external action from this workflow.

### Restart and rollback

Before restart, record the database SHA-256 and brief counts. Restart only `crypto-dashboard`, wait for healthy, and require the same checksum and counts.

The pre-route Cloudflare tunnel configuration is retained at:

```text
/srv/mark-v2/operator-backups/20260803T154358Z-cloudflared-crypto-route/config.yml
```

To remove public routing without changing the application, restore that file to `/etc/cloudflared/config.yml`, validate it, and restart `cloudflared`. To roll back the application, first preserve the current database, point `dashboard/deploy/docker-compose.production.yml` to `mark-crypto-dashboard:20260806T052651Z`, and recreate only `crypto-dashboard`. Restore `/srv/mark-v2/crypto-dashboard/backups/pre-20260807T152605Z/crypto-intelligence.db` only if a data rollback is also required. The clean accepted-state backup is `/srv/mark-v2/crypto-dashboard/backups/post-20260807T152605Z/`. The 2026-08-07 promotion used the old default Compose project identity, which consumed the renamed predecessor, so do not expect a stopped rollback container for this one release. The corrected promotion script assigns each future release a unique Compose project and will retain its renamed predecessor. Do not alter Hermes, OpenViking, ForkedBrain, Cloudflare, or the legacy `intel.forkedbrain.fyi` service.

### Nightly database copy

Since 19 December 2026 (asked for by Mark) `mark-dashboard-backup.timer` copies
the live database every night at 10:17 UTC into
`/srv/mark-v2/crypto-dashboard/backups/nightly/<UTC time>/crypto-intelligence.db`
and keeps the newest 14 copies, about 85 MB each. Each run reads the database
read-only with SQLite's backup API, makes the copy one self-contained file,
checks it with `quick_check`, and deletes only its own older copies; the
release helper's copies and the hand-made ones in `backups/` are left alone.
It runs as root: the dashboard's user cannot enter `/srv/mark-v2/crypto-dashboard`
from the host, and SQLite gives any `-wal` or `-shm` file it creates the
database's owner. The copies stay on this server; Mark chose not to add an
off-server copy for now. The script, units, tests and full restore steps are
versioned in `deploy/dashboard-backup/` on the `ops/dashboard-backup` branch.

```bash
systemctl list-timers mark-dashboard-backup.timer --no-pager
journalctl -u mark-dashboard-backup.service --since "-3 days" --no-pager -o cat | grep '"status"'
ls -l /srv/mark-v2/crypto-dashboard/backups/nightly/
systemctl start mark-dashboard-backup.service        # an extra copy now
systemctl disable --now mark-dashboard-backup.timer  # stop the nightly copies; existing copies stay
```

Restore a copy only when a data rollback is explicitly required: stop
`crypto-dashboard`, move the live `crypto-intelligence.db*` files aside into a
new root-only folder, copy the chosen file into the data folder, give it the
owner and mode of the file it replaces (`chown --reference`, `chmod
--reference`), and start `crypto-dashboard`.

### Re-extract claims and schema migration 011

Re-extract claims (dashboard README, "Re-extract claims") reads sources again
with the current claim-extraction model and replaces their claims only when
Mark switches. Its release adds schema migration 011, so the operator deploy
needs `--allow-schema-change`.

Compatibility review (16 December 2026):

- Migration 011 runs once at startup, in one transaction: it rebuilds
  `event_editorial` with the same columns, rows, primary key and foreign key,
  and only widens the `kind` check to allow `replaced`. The table had about
  1,400 rows. It is recorded as `011 replaced_claims` in `schema_migrations`.
- Older code keeps working on the migrated table. It never writes `replaced`
  and treats every kind other than `research` as outside the research, so a
  code revert keeps replaced claims hidden and the switched claims shown. A
  revert does not undo the migration and needs no data change.
- The run, its new claims and each switched source's undo record are in
  `app_settings` (`claims.reextract` and `claims.reextract.<run>.<source>`).
  No other table is added or changed.
- A code restore does not restore a database. The helper's pre-release backup
  is from before migration 011; restore it only when a data rollback is
  explicitly required, because it also drops every claim and source added since.

Before pressing Switch, take a consistent copy of the database. Undo in the
panel is the normal way back; the copy is for a failure the panel cannot undo.
The host has no `sqlite3` command, so the copy uses Python's built-in SQLite
backup, the same method the release helper uses for its own pre-release copy:

```bash
ts=$(date -u +%Y%m%dT%H%M%SZ)
install -d -m 700 /srv/mark-v2/crypto-dashboard/backups/pre-reextract-switch-$ts
python3 - /srv/mark-v2/crypto-dashboard/backups/pre-reextract-switch-$ts/crypto-intelligence.db <<'EOF'
import sqlite3, sys
with sqlite3.connect('file:/srv/mark-v2/crypto-dashboard/data/crypto-intelligence.db?mode=ro', uri=True) as db:
    with sqlite3.connect(sys.argv[1]) as copy:
        db.backup(copy)
        print(copy.execute('PRAGMA quick_check').fetchone()[0])
EOF
```

Expected result: `ok`. Switch waits while Topics is filing new claims, which
can take a few minutes after a large import; it goes through between filing
runs. After the switch, the source page of a switched source
lists only the new claims, `GET /api/brief` reports `replaced_claims`, and
`PRAGMA integrity_check` and `PRAGMA foreign_key_check` stay clean. Then
rebuild Topics; filing new claims into the old topics waits until then.

### Release dates and schema migration 012

Release dates (dashboard README, "When a source came out") add schema migration
012, so their operator deploy needs `--allow-schema-change`.

Compatibility review (23 December 2026):

- Migration 012 runs once at startup, in one transaction: it adds three empty
  text columns to `sources` (`released_on`, `released_via`, `released_url`) and
  is recorded as `012 source_release_dates` in `schema_migrations`. No row is
  rewritten and no other table changes.
- Earlier releases keep working on the migrated table: every insert into
  `sources` names its columns, and nothing reads the table by position. The test
  suite of the release before it gives the same results on a migrated database,
  apart from the one test that lists the migrations.
- Pages written afterwards carry a `said` field, and a page Mark had rewritten by
  another model has its earlier version under `topics.analysis-kept.<key>` in
  `generation_meta`. Earlier releases ignore both.

`mark-dashboard-release operator revert` refuses to go back across a change to
`db.ts`. If this release has to be undone after its health check passed, release
a `ux/` branch on top of it that restores the other files and leaves `db.ts` as
it is. The columns can stay. A code restore does not restore a database; the
helper's pre-release backup is only for an explicitly required data rollback.

The dates themselves are data, not part of a release. They are saved through
`PUT /api/sources/release-dates`, and the audit log keeps each earlier value.

### Timeline events

The events found in the sources (dashboard README, "Timeline events") need no
schema change. They are rows in `generation_meta` (`timeline.read.<source_id>` and
`timeline.events.v1`) and two keys in `app_settings` (`timeline.events.live` and
`timeline.events.job`). Claims, sources and the imported dates are not changed.

- Back to the imported dates: Control center, Timeline, **Go back to the imported
  dates**. It takes effect at once, for guests too. What was found is kept, and the
  site stops reading new sources for events by itself.
- Going back a release: earlier code ignores these keys and shows the imported
  dates. If the release before it already has migration 012, `operator revert`
  works. If this branch is released together with migration 012, the rule in the
  section above applies.
- Load the release dates before the first reading. Without one, the site cannot
  place wording such as "last week"; a source is read again when its date is
  added later.
- A wrong day from the web: open the event and choose **That page is wrong**. The
  event goes back to what its sources say and is not looked up again by itself. To
  stop the site from looking up new events, choose **Turn off** under "Exact days
  from the web" in Control center, Timeline. Going back a release: earlier code
  ignores what was found and shows the dates from the sources again.
- A run of web searches that ends early: two events in a row without an answer, a
  refused key or an account without credits end it. What was found is kept, and the
  events without an answer stay on the list for the next run.
- Two events joined by mistake: open the event and choose **Not this event** under
  what does not belong. A source can tell of an event more than once; each account
  goes by itself. The audit log has every join
  (`timeline.events.join`, and `timeline.event.join` for Mark's own): the event
  that stayed, the one that went into it and its findings.
- A release that changes how passages are chosen goes through the sources once,
  starting 20 seconds after the start, at about 0.7 seconds a source. It uses no AI.
  The audit log then has `timeline.passages` with how many changed. A source whose
  text cannot be had, or whose passage is no longer in it, waits for the next start;
  reading that source again also settles it.

# Cloudflare domain change gate

`intel.forkedbrain.fyi` is the live legacy Crypto Intelligence endpoint on the old VPS. Treat its DNS record, `crypto-intel` tunnel, public-hostname route, and connector as protected production state.

Do not create, edit, move, or delete any Cloudflare DNS record, tunnel, route, Access policy, or zone setting until Mark has received the exact proposed plan, affected hostnames, verification steps, and rollback procedure and has explicitly approved execution.

The implemented V2 approach is isolation by hostname and tunnel: tunnel `mark-personal-ai-v2` serves `brain.forkedbrain.fyi`, `manage.forkedbrain.fyi`, and Coolify support hostname `manage-realtime.forkedbrain.fyi` while leaving `intel.forkedbrain.fyi` unchanged. OpenViking remains internal with no public DNS hostname. A later Crypto Intelligence cutover requires its own migration and acceptance plan.

## V2 Cloudflare verification

On the new VPS:

```bash
systemctl is-enabled cloudflared
systemctl is-active cloudflared
cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
ss -lnt | grep -E '127.0.0.1:(6001|6002|8000|9119|20241)'
```

From an external machine:

```bash
curl -I https://brain.forkedbrain.fyi/
curl -I https://manage.forkedbrain.fyi/
curl -I https://manage-realtime.forkedbrain.fyi/ready
curl -I https://intel.forkedbrain.fyi/
```

Expected results are: `brain` redirects to its Hermes login; unauthenticated requests to both management hostnames redirect to `misty-recipe-1c46.cloudflareaccess.com`; `intel` remains HTTP 200. After entering the one-time PIN sent to either approved email, Coolify's own login remains the second authentication layer. Direct access to `http://159.195.16.212:8000` must time out.

Cloudflare Access application `529f193c-2aad-4acf-af00-05ad556b58d0` contains the four public destinations `crypto.forkedbrain.fyi`, `forkedbrain.fyi`, `manage.forkedbrain.fyi`, and `manage-realtime.forkedbrain.fyi`. Exclusive policy `a5166e47-b9a3-4c51-82c2-977e0eacb171` allows only Mark's and Darshan's exact emails and expires Access sessions after 12 hours. Do not add `Everyone`, an email-domain wildcard, or a bypass policy. Any future policy mutation remains subject to the Cloudflare domain change gate.

For the approved Crypto Intelligence release, use `dashboard/deploy/activate-crypto-hostname.sh` only after creating a fresh short-lived token scoped to `Account > Access: Apps and Policies > Edit`. Supply the token through standard input from the owner-only credential tree, never as a command argument. The script accepts only the documented three-destination state or the already-completed four-destination state, preserves the exact two-email policy, captures both API and tunnel rollback material before mutation, adds `crypto.forkedbrain.fyi`, validates the tunnel, and requires the Cloudflare Access login redirect plus regression checks for every existing hostname. It rolls back both layers on any failed check. Revoke the temporary token and remove its local file immediately after acceptance.

The persistent Coolify loopback-binding and realtime-environment override is `/data/coolify/source/docker-compose.custom.yml`. It sets `PUSHER_HOST=manage-realtime.forkedbrain.fyi` and `PUSHER_PORT=443` without duplicating the secret `.env` file. Always validate it with the base and production Compose files before applying an upgrade. The tunnel-specific credential is recoverable from the owner-only client credential tree; never transfer the account-wide `~/.cloudflared/cert.pem` to the server.
