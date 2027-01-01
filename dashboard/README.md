# Crypto Intelligence dashboard

Production-ready V2 dashboard running on the verified crypto handoff data. It
uses the existing Hermes central brain for answers and the existing unified
crypto database for evidence. The application has its own shared-password
login, signed sessions, and Cloudflare Turnstile verification. Anyone can also
come in as a guest and read a public part of it for 24 hours (see "Public guest
access"). It does not modify Hermes, OpenViking, or the legacy platform.

The visible interface preserves Mark's approved Lovable design. Its six
primary screens are:

- **Topics:** the evidence-first home view. Individual claims are grouped into
  topics inside 13 fixed research categories; each topic has a specific title
  and a one-line context. Venture adds a funding-rounds table built only from
  names and amounts written in the stored claims.
- **Explore:** a question answered from everything the research has on it, the
  questions that lead on from there, and a trail that shows how he got where he
  is and what is still open (see "Explore").
- **Timeline:** what happened and when, in the uniform category and date view
  Mark designed: each event on the date its sources give (see "Timeline
  events").
- **Prep:** a question answered from the claims that bear on it, and what Mark
  makes of the answer: posts, talking points for a meeting or a blog post, each
  fact with its source, and a plan of what goes out when (see "Prep").
- **Haseeb bot** and **Tarun bot:** Mark's own tweets and blog posts with
  Haseeb's or Tarun's lines, quirks, expertise and opinions from every episode
  he speaks on folded in, written by two models side by side, with marks
  showing what is his, checked citations, and a Your post area for collecting
  the best lines from both (see "Haseeb and Tarun bots").

**Sources and imports** and **Saved work** are utility links alongside Control
center. Sources accepts batches of article URLs, pasted text, text/transcript
files and Telegram JSON exports. Saved work reopens Prep and creator results,
including citations, inputs and revisions; older drafts remain readable as text.
Ask works from every topic page (see "Asking from a topic page"). Studio's
draft routes remain in the backend without a page. The old site's Quiz was
removed on 18 December 2026, with the old site's screens that no page reached;
its 15 past sessions stay in the database.

Topics refresh every 30 seconds and Timeline every minute while visible, and on focus.
Successful source registration queues evidence extraction through native Hermes;
received, processing, ready and failed states are shown separately. Timeline shows
events with their actual date precision and leaves out what has no date. The time
a source was added is never used for one. The day it came out is used only to
work out wording such as "last week", and for an estimate, marked as one, when a
source reports something as news without saying the day.

## Run it

```bash
cd server
npm install
npm run build:db          # builds ../data/crypto-intelligence.db from the frozen handoff
npm start                 # http://127.0.0.1:5183
```

```bash
cd web
npm install
npm run build             # the server serves web/dist when it exists
npm run dev               # or the Vite dev server on 5184, proxying /api to 5183
```

Environment, all optional, all by name only:

| Variable | Meaning |
|---|---|
| `PORT`, `HOST` | listen address, defaults `127.0.0.1:5183` |
| `CRYPTO_DB` | path to the active database |
| `CRYPTO_MEDIA_ROOT` | private media archive root. Unset means media is unavailable, which the interface states explicitly |
| `HERMES_BASE_URL` | Hermes dashboard origin. Unset means Ask runs in its explicit degraded state |
| `HERMES_DASHBOARD_USERNAME` | Hermes dashboard service account name |
| `HERMES_DASHBOARD_PASSWORD_FILE` | mounted file containing the Hermes dashboard password |
| `OPENAI_API_KEY_FILE` | read-only mounted file containing the site's OpenAI API key, used only for topic sorting and analysis pages (see AI connection). Unset means those jobs go through Hermes |
| `OPENAI_API_KEY` | the key itself, for local runs only; the file wins when both are set |
| `OPENAI_BASE_URL` | OpenAI API origin, defaults to `https://api.openai.com/v1`; tests point it at a stand-in |
| `INTELLIGENCE_AUTO_REFRESH_HOURS` | minimum interval between scheduled live intelligence reviews, defaults to `24` |
| `SOURCE_PROCESSING_ENABLED` | set to `false` to pause source extraction and bulk workers; enabled by default, extraction also requires Hermes |
| `OPENVIKING_BASE_URL` | private OpenViking service origin. Unset leaves Capture explicitly unavailable |
| `OPENVIKING_API_KEY_FILE` | read-only mounted file containing the tenant-scoped OpenViking key |
| `OPENVIKING_ACCOUNT_ID`, `OPENVIKING_USER_ID`, `OPENVIKING_AGENT_ID` | non-secret tenant identity used by the native resource API |
| `SATOSHI_DASHBOARD_SYNC_SECRET_FILE` | read-only file containing the private service credential used by Satoshi's post-ingestion registration helper |
| `AUTH_MODE` | set to `shared-password` for the custom production login |
| `AUTH_USERNAME`, `AUTH_ACTOR` | login name and canonical audit actor, both default to `mark` |
| `AUTH_PASSWORD_HASH_FILE` | read-only file containing the salted scrypt password verifier |
| `AUTH_SESSION_SECRET_FILE` | read-only file containing the session signing secret |
| `AUTH_COOKIE_SECURE` | secure by default; set to `false` only for isolated local HTTP acceptance |
| `TURNSTILE_SITE_KEY` | public Cloudflare Turnstile site key |
| `TURNSTILE_SECRET_KEY_FILE` | read-only file containing the Turnstile secret |
| `TURNSTILE_EXPECTED_HOSTNAME` | required production hostname check, `crypto.forkedbrain.fyi` |
| `TURNSTILE_EXPECTED_ACTION` | required production action check, `workspace_login` |
| `REQUIRE_ACCESS_HEADER` | require the verified Cloudflare Access email header outside production as well |
| `ACCESS_ALLOWED_EMAILS` | comma-separated exact allowlist for authenticated users |
| `CRYPTO_ACTOR` | note author for the local single-user build |

## Production deployment

The accepted application release is `20260910-completion-r3`. Its runtime contract
is in `deploy/docker-compose.production.yml`; secrets remain in the owner-only
server environment file referenced there. The service publishes only
`127.0.0.1:9330`, joins the existing private Hermes network, runs non-root with a
read-only root filesystem, and receives no model-provider credential. Capture
receives only a tenant-scoped OpenViking key through a read-only file mount; the
credential is absent from the image, environment, logs, and repository.

The application login is live through a local Caddy gateway at
`127.0.0.1:9331`. The September 5 cutover installed a real Turnstile widget and
removed only `crypto.forkedbrain.fyi` from the shared Access application. The
public boundary is the custom login, server-side Turnstile verification, and a
Secure HttpOnly signed session. The other application hostnames retain Access.
The guarded cutover script below is retained for recovery, not a step to rerun
on an already accepted deployment.

The guarded removal script updates only the existing Access application,
verifies the exact policy and all existing hostnames, and restores Access
automatically if any check fails. Give it a fresh short-lived token through
standard input so the token never appears in the command line or repository:

```bash
dashboard/deploy/remove-crypto-from-access.sh < \
  ../.secrets/credentials/new-vps/cloudflare/access-update-token
```

The token needs only `Account > Access: Apps and Policies > Edit` for Mark's
Cloudflare account. Keep the token file mode `0600`, revoke it immediately after
acceptance, and then delete the local token file. Create and install a real
Turnstile widget before running this script.

## The active database

One SQLite file, `data/crypto-intelligence.db`, built from the immutable
verified handoff and evolved by forward migrations recorded in
`schema_migrations`. The frozen handoff is opened read only, on its own
connection, and is never written to. The build verifies its SHA-256 against
`handoff-manifest.json` and refuses to run on a mismatch.

It holds the migrated corpus, derived facets, notes and their revisions, draft
revisions, quiz and conversation history, media metadata, the canonical identity
register, receipts and audit history, and one unified FTS5 index. Every record
carries an `origin` of `migrated` or `ingested`, so migrated and post-migration
counts stay separately reportable without any structural split.

Rebuilding refuses to run against a database holding ingested records unless you
pass `--force`, because reinitialising recovers the migrated baseline only.

## Tests

```bash
cd server
npm start &               # the API tests exercise the running server
npx vitest run
```

The release check runs the same tests on a corpus of its own, so **a test must
bring every record it uses**. One that borrows an id from a local database passes
here and stops the release (17 November, 16 December and 22 December 2026). Before
giving out a release command, run a new test against an emptied copy of the
database too; `test/guest-access.test.ts` shows how to empty one.

A test stops at its first failed check. One that already fails on a local
database therefore hides any check after it, and an outdated number behind one
stopped the release of 24 December 2026. So before giving out a release command,
also compare the branch with the live code check by check: in a copy of the
tests, turn every `expect(` inside a test into `expect.soft(`, run both, and look
at the checks that fail only on the branch. A new migration changes the count in
`test/api.test.ts` and the list in `test/dashboard.test.ts`.

104 tests: reconciliation against the handoff manifest, canonical identity
preservation, facet derivation, precision spans, taxonomy verbatim, append-only
notes, the identity register, unified search determinism, media authorisation
and traversal, the Access identity boundary, bounded Hermes evidence assembly,
safe provider errors, the degraded intelligence plane, URL and text capture,
exact duplicate skipping, partial-native-write cleanup, locked-resource safety,
Studio evidence packaging, citation enforcement, atomic generation, append-only
draft editing, sourced
briefing validation and preservation, Satoshi sync authentication, durable
queue completion, long-source indexing, replay deduplication, structured Prep
and creator validation, publishable-length enforcement, evidence-ID leak
prevention, and the build's refusal of a tampered handoff.

## Screenshots

```bash
cd server
node src/screenshots.mjs
node src/screenshots.mjs --base http://127.0.0.1:9330 --identity approved@example.com
```

Captures every screen at 1440 and 390, plus reduced motion and high contrast,
using a real Chrome so WebGL renders. Output in `screenshots/`.

## Architecture

```text
Authenticated browser
   |  password + Turnstile -> signed Secure session
   v
Fastify backend  ->  crypto-intelligence.db   (one database, one FTS index)
   |             ->  private media archive     (authorised per request, range streaming)
   |
   +-> Hermes central brain -> configured model provider
   |
   +-> OpenAI Responses API   (the jobs in AI connection: claims, topics, analysis, Timeline, bots, Ask, Explore, Prep)
   |
   +-> OpenViking native resource API -> unified semantic memory
```

The backend does no reasoning and adds no second memory system. `POST /api/ask`
selects a small, bounded evidence set from the existing database and sends it to
the Ask AI job (OpenAI direct by default since 18 December 2026, or Hermes; see
"AI connection") to answer from those records with canonical-ID citations. If no
AI is available, the route reports that state plainly and returns exact corpus
matches without presenting them as an answer.

User writes reach the database only from an authenticated browser session.
Satoshi source registration reaches one private internal endpoint authenticated
by a file-mounted service secret; the request contains metadata and an
OpenViking URI, never the retained transcript or a user credential. Notes are
append only: revision 0 is the value preserved in the frozen handoff, and saving
adds a revision rather than editing it.

Studio uses the existing native Hermes agent path so the approved context skills
and unified OpenViking memory remain available. The backend selects a small,
bounded set of existing corpus records and gives Hermes the chosen format,
focus, date window, writing lens, and citation contract. The Mark lens uses the
Crypto context directly. The Creator Reference lens changes expression only and
refuses generation until manually supplied reference material exists. A draft is
saved only when every returned canonical event/source citation resolves in the
existing database. The generated body is revision 0; each browser edit appends
a new revision and leaves the original body untouched. This adds no second
agent, model provider, memory service, or reasoning layer. The Haseeb and Tarun
bots no longer go through Studio's Creator Reference lens; see "Haseeb and
Tarun bots".

Sources and imports submits URLs or retained text to the authenticated
backend. The backend computes a stable source identity, prevents exact replay,
and calls OpenViking's native acquisition path. It registers the source and a
receipt in the existing database only after native acceptance. If OpenViking
materialises a target before its embedding provider fails, the backend removes
that exact remote-only target or reports it as still processing; it never marks
the source ready. The dashboard's SQLite queues coordinate capture and evidence
extraction; acquisition and memory remain native OpenViking operations. There is
no custom scraper, vector store, memory engine or second agent.

After Satoshi completes a Crypto ingestion, its native Crypto skill calls the
small `sync_dashboard_source.py` helper. The helper acknowledges one deterministic
external identity, waits on the private queue, and reports `ready`, `failed`, or
the current processing state. The queue survives application restarts, processes
one registration at a time, retries bounded transient failures, and reads the
full retained source from OpenViking. Replaying the same external identity or
canonical source does not create another source.

After registration, a separate durable source-processing queue extracts bounded
chunks using native Hermes. Exact retained passages back each new claim: each
chunk is offered as numbered passages of up to 900 characters that never cross a
section heading, and the sections that describe the source rather than say
anything (Source metadata, Published chapters, Source links, Evidence status)
are not offered at all, so a quote cannot run from a transcript into the
source's details. A quote that still holds a details heading or field
("**Channel:**") is refused and asked for again. All
chunks validate before a source's records are published atomically; checkpoints
survive restarts and fingerprints prevent exact replay duplicates. Unsupported
dates are omitted. Three failed processing attempts stop with a visible retry
action. A five-second worker tick schedules work; it is not a promise that a
document finishes in five seconds. Provider availability and document length
determine completion time and processing consumes the existing model allowance.
Extraction calls are the Claim extraction job (`crypto_claims`) in Control
center's AI connection panel. By default they go to Hermes, which can pin their
model (`auxiliary.crypto_claims` in Hermes's config); with nothing set there
Hermes uses its main model. The job can be switched to OpenAI direct like the
other two (see "AI connection"), and Try extraction compares models on a source
already on the site before anything is switched.

Bulk requests accept up to 100 items each, with a persistent per-item queue. The
UI splits larger selections into bounded requests. Supported uploads are TXT,
MD, SRT, VTT, CSV and Telegram JSON (5 MB per file; 250,000 characters per imported
text item). Each retained source can be processed up to 1,000,000 characters;
oversize sources fail visibly rather than silently losing their ending. Audio,
video and PDFs need text/transcript conversion first. Import-ready means the
source was retained; evidence status separately reports extraction completion.

### Topics and categories

The 13 categories are fixed in `server/src/topic-organization.ts` and mirrored
for display in `web/src/lib/categories.ts`. A rebuild runs two passes through
the AI: it sorts every claim into one category, then groups claims into topics
within each category and writes their titles and context lines from the Topics
instruction in Control center. Claims from one source about the same story or
debate are asked to share a category, so a debate is not split across
categories. Every answer is validated against the stored claims, and any figure
in a title or context line must appear in that topic's claims. Names must
appear in the claims or their source titles: titles name a person by full name
or firm, never a bare first name, and may take a full name from a source title
("Yen-quake, Arthur Hayes") when the claims only say "Hayes". A surname, firm or
title the research never gives fails the check (`title_names`, `dek_names`),
since that is the model's own knowledge, not the research. A person the claims
and sources give only a first name for is left out of the title, except the
people Mark knows by one name (Haseeb, Tarun, Hasu and Vitalik, listed in
`KNOWN_BY_ONE_NAME` in `server/src/topic-organization.ts` and in the Refresh
titles panel's help text). A title covers its topic as a whole: it is built on
the story most of the topic's claims tell, and on a striking figure only when
that figure belongs to the story, never on a side point one or two claims make.
Merged titles cover the part each merged topic tells. A title also says what a
name is when a well-read crypto investor may not know it, in a few words from
the claims or source titles: "oracle-based DEX Metric", "Definitive's Jai
Prasad". Well-known names (Coinbase, Aave, Hyperliquid, BlackRock, Arthur Hayes)
stand alone. A person always keeps their full name: a firm or role is added only
when the claims or source titles give one, and a named person is never replaced
by "a guest" (the first version of the rule let that happen 18 times in one
refresh). Room for the description comes from tightening the wording, never
from dropping the figure, name or fact the title is built on. Whether a name is well known is left to the AI's general knowledge:
counting how many of Mark's sources mention a name was tried and rejected,
because with under 200 sources even Uniswap appears in only 12. Titles aim for
14 words and 90 characters and may run to 16 words and 100 characters (the hard
limit) to make room for those words; when even that is not enough, the context
line says what the name is. The final answer
for a batch is salvaged rather than discarded: wrong claim IDs, repeats and
claims from another category leave their topic instead of sinking it (a topic
that loses more than half of what it listed is dropped). A new topic whose only
problem is its title or context line gets one request for new wording, checked
the same way. When an existing topic gains claims but its proposed new wording
fails, it keeps the new claims and its current title and context line. A topic
that still fails (for example, a new topic left with one claim) is dropped and
its claims wait under their category; the rest of the batch is kept.

A new topic needs at least three claims, or claims from at least two sources.
Two claims from one source are one point, not a topic: the checks drop such a
pair (`same_source_pair`) and its claims wait. Existing topics can still gain a
single claim. The same rule applies to rebuilds, previews, regrouping and
filing.

When most claims behind a topic report someone's view ("A speaker argues…",
"Dana asserts…") and the title neither names the speaker nor says that someone
argues, warns or expects it, a rebuild or preview asks for a corrected title
(the filing worker does not). This is a correction request only: if the second
answer still states the view as fact, the topic is kept rather than dropped.
Claims that only cite a document ("the source asserts…") count as facts. Only
broken topics, views stated as fact and forgotten claims are worth a whole new
answer; length and style notes alone do not trigger one.

Sorting requests hold up to 60 claims. Grouping requests in a rebuild or
preview hold up to 30 claims and list up to 80 existing topics from the same
categories by title. Matching requests (filing and regrouping) hold up to 25
claims and list every topic, in every category, by short alias, category and
title (up to 400, the ones sharing the most words with the batch when there are
more). A cross-category grouping request holds up to 120 claims as short lines.
Every Topics call goes along the route set for task `crypto_topics` in the AI
connection (below): by default straight to OpenAI, where a call may take up to
25 minutes. Through Hermes, Hermes can pin the task's model and reasoning effort
(`auxiliary.crypto_topics` in Hermes's config; with nothing set there Hermes
uses its main model), and the time and token limits are twelve minutes and
24,000 output tokens per grouping call, ten minutes and 16,000 tokens per
matching call, eight minutes and 16,000 tokens for sorting, six minutes and
8,000 tokens for new wording.

Hermes ends a streamed answer that shows no progress for 60 seconds, which is
why batches are this small; the direct route uses the same sizes. A sorting or grouping batch that gets no answer because of a time
limit, an empty answer or an error is split in halves, down to 8 claims, and the
halves are sent in its place rather than the whole batch again; a rate limit or
an unreachable AI service gets one retry of the same batch after a 30-second pause
instead. A batch that still gets no answer waits: its claims stay uncategorized
or ungrouped. Two such batches in a row, or no answer to any batch, stop the
rebuild. Failure messages say why in fixed wording (time limit, empty answer,
out of credits, rate limit, unreachable); provider messages are never shown.
Hermes's cut-off messages (a stalled stream, a broken pipe, and the main
model's rejection of the task's reasoning setting when Hermes falls back to it)
count as the time limit.

A rebuild saves nothing when the AI stops responding, when more than a tenth of
the claims cannot be categorized, or when grouping fails for more than a quarter
of the claims. Of two usable answers, one that states fewer views as fact wins
unless it puts under 90% as many claims into topics; otherwise the answer that
puts more claims into topics is kept. Figures are compared at their written size, so
$285B never stands in for $285 million. The result is stored as `topics.organization.v2` in
`generation_meta`, and each event's `primary_category` becomes the main category
of its claims. Before that, the categories and organization from before the
rebuild are saved (`topics.categories.previous`) so Control center can undo the
last rebuild, each event's first-ever label is kept once
(`topics.categories.original`), and earlier labels are added as tags. Until the
first rebuild, Topics shows the earlier organization unchanged.

Preview runs the same two passes on about 70 claims from the largest earlier
topics and changes nothing. Rebuilds and previews run as persistent background
jobs with saved progress; repeated clicks reuse the active job, and an
interrupted job is marked failed at startup for an explicit retry, avoiding an
unnoticed repeat of paid generation. Each finished rebuild, preview and
regrouping records what happened to the claims in grouping, as counts only
(`grouping` in the job status; for a preview, in its result): placed, listed as
unsorted by the answer, dropped by the checks (with reasons), missing (never
mentioned, or mentioned only with a wrong ID, category or as a repeat), and kept
after new wording.

Filing and Group waiting claims (Control center) place claims across
categories, in two passes:

1. Matching: batches of claims are checked against the titles of every topic,
   in every category. A claim about the same specific event, proposal, product,
   deal or argument as a topic joins it when it adds to that story, even from a
   different angle; a claim that only shares a company, person, sector or theme
   with a topic does not. The AI also writes a one-line story for each claim,
   with names spelled the usual way (a story line that adds a figure is not
   used; the claim's own text stands in).
2. Grouping: the claims that joined no topic are read together, across
   categories, as story lines with their text and source. Claims that tell one
   story start a new topic, under the one category the AI chooses for it. The
   rules for new topics above still apply.

A topic keeps one category, so the Topics page filters still work; a claim
placed in a topic takes that topic's category, and a claim that stays waiting
keeps its own. Before this, a claim could only join a topic in its own category,
so two claims about one story filed under different categories never met. When
a grouping request is cut off, the claims are split into halves ordered by
shared words, so related claims stay in one request.

Group waiting claims runs both passes over every waiting claim, usually five or
six AI calls for about a hundred claims. Existing topics keep their claims. What
it placed is saved even when the AI gave no answer for some requests: those
claims keep waiting, the result line says how many (and how many placed claims
moved to another category), and grouping again retries them. When the AI stays
silent twice in a row it stops and keeps what it has. It runs
as a background job (`topics.waiting.job`); new filing runs and rebuilds wait
while it runs, nothing is saved if Topics changed meanwhile, and a filing run
that was already under way skips claims that are in a topic by the time it
saves. Claims a rebuild could not
categorize are not included; the next rebuild retries them. Undo last rebuild
also removes what this added.

Tidy (Control center) returns topics that would not be started today (one
claim, or two claims from the same source) to the waiting list. It uses no AI
calls, changes no categories, and saves the removed topics
(`topics.tidy.previous`) so Undo tidy can put them back with the claims that are
still waiting; a claim that has since joined another topic stays there, and a
topic left with fewer than two of its claims still in the research is not
restored. A second tidy before the next rebuild adds to the saved topics, so one
undo puts back both. Undo tidy is offered until Topics are rebuilt. Tidy and its
undo wait while a rebuild or regrouping runs.

Duplicate topics (Control center, below the Topics instruction) finds one story
split into several topics, usually across categories from when Topics were
built one category at a time. It runs two passes:

1. Finding: one request reads every topic together (up to 400, largest first),
   one line each: alias, category, title, context line, claim and source
   counts, the months its claims cover and its three strongest claims (fewer
   when the list would pass 360,000 characters). Topics that share wording sit
   next to each other in the list. The AI proposes merges (two to six topics
   that tell the same story, including different angles or findings of one
   event, proposal, report or argument), related groups (two to eight topics
   that are different stories about one subject, kept as separate pages) and
   names that look mistranscribed. It proposes a merge whenever the topics are
   likely one story and leaves doubtful ones to the check. A proposed merge over
   60 claims is linked as related instead.
2. Checking: each proposed merge is read again with every claim of its topics
   and the Topics instruction. The check keeps the topics that belong together
   and writes the merged title, context line and category under the same rules
   as any topic (figures and names must appear in the claims or their sources). A wrong answer gets one
   corrected retry; a merge that still fails is left out of the preview. A merge
   the check turns down is linked as related topics, under the subject the check
   names. Through the direct route four checks run at a time; through Hermes,
   one.

The result is a preview (`topics.merge.proposal` in `generation_meta`) listing
each merge with its topics and the check's reason, the merges turned down, the
related groups and the names (shown for checking only; nothing renames them).
Nothing changes until Mark ticks merges and applies them. A merged topic keeps
the key of its topic with the most claims, so its link, reading marks and
analysis page carry on; the page is then out of date until it is rewritten. The
other topics' links open the merged topic (`forward` in the organization), a
merged topic with no reading marks of its own takes the most recent marks of a
topic merged into it, and its claims take the merged category. Related groups
are saved with the organization (`related`), and analysis pages list linked
topics first among related topics. Claims filed since the search are kept; a
merge whose topics have gone since cannot be applied, and a preview stops
applying once Topics are rebuilt. Undo the last merge puts that apply's topics
back as they were (`topics.merge.previous`); claims filed into a merged topic
since stay with the topic whose key it kept. Only the latest apply can be
undone, and only until Topics are rebuilt. A filing run already under way when a
merge is applied puts a claim matched to a merged-away topic into the merged
topic.

The search runs as a background job (`topics.merge.job`), usually a few minutes:
one finding request and one check per proposed merge, along the `crypto_topics`
route like every Topics call (through Hermes, up to 24,000 output tokens and 20
minutes for the finding request, 8,000 tokens and 10 minutes per check).
Filing, rebuilds, Group waiting claims, tidy and analysis pages wait while it
runs, and it does not start while a rebuild, preview, regrouping or analysis run
is going. Two checks in a row with no answer stop the checks and
keep what was checked. A reason or subject that mentions a topic's alias names
the topic instead.

Refresh titles (Control center, below Duplicate topics) rewrites the titles and
context lines of existing topics under the current Topics instruction and title
rules, for example after the naming rule above, which earlier titles predate.
It reads every topic in requests of 8, each topic with its current wording, its
size, 12 of its strongest claims (260 characters each, with their dates) and the
titles of their sources with how many of the topic's claims each holds. The 12
claims are taken in turn from each source, strongest first, so a source with
many strong claims cannot fill the sample and pull the title toward its part of
a large topic. The AI answers keep for wording that already follows the rules
and covers the whole topic, even when one claim is more striking, or gives a
new title and context line. Each new one is checked like
any title: length, plain text, figures and names found in the topic's claims,
their sources or its current wording, a view said to be someone's, no
duplicate of another title, and no full name dropped: a name such as "Felipe
Montealegre" or "Galaxy Research" that the current title or context line gives
and the claims confirm must still appear in the new title or context line. A
topic whose answer fails is asked again once in a
second request with its issues listed; one that still fails keeps its wording.
Through the direct route four requests run at a time; through Hermes, one, with
up to 10,000 output tokens and 15 minutes each. Two requests in a row with no
answer stop the refresh and keep what was answered.

The result is a preview (`topics.titles.proposal` in `generation_meta`) listing
each new title and context line with the one it replaces. Nothing changes until
Mark ticks titles and applies them. Applying changes only titles and context
lines: keys, links, claims, reading marks and analysis pages stay as they are.
A topic whose wording changed since the preview (merged, regrouped or retitled)
is skipped. Undo the last title refresh puts back the previous wording
(`topics.titles.previous`) of each topic not changed again since; only the
latest apply can be undone, and only until Topics are rebuilt. The refresh runs
as a background job (`topics.titles.job`); rebuilds, Group waiting claims,
tidy, duplicate searches and analysis pages wait while it runs, and it does not
start while one of them or a preview is going.

On the Topics page, claims that are not in a topic are listed under their
source ("Points not in a topic yet"), largest groups first.

### Name spellings

Claims copy names exactly as a source writes them, so a transcript that spells
a name the way it sounds ("Michael Nado" for Michael Nadeau) carries the
misspelling into claims, explanations and topic titles. Name spellings (Control
center, below Refresh titles) corrects them from a list Mark keeps, one line
each: `wrong → right` (`->` and `=>` also work) is a correction, and a name on
its own is a name to keep. The list starts with the misspellings found in the
research and the newest cleaned transcripts in December 2026 and is saved as
`names.corrections` in `app_settings`. Saving refuses a line that gives the
same spelling on both sides, a right spelling that contains the wrong one, a
wrong spelling given twice, a correction whose right spelling the list corrects
again, and a name listed both to keep and as a wrong spelling. The right
spellings and the names to keep, each once ("Nadeau" goes when "Michael
Nadeau" is listed), form the names list shown below it, to copy into
ElevenLabs keyterms and the transcript cleanup script.

Find wrong spellings searches what the site wrote from its sources for each
wrong spelling as a whole word, case-sensitive ("Nado" and "Nado's", not
"Nadot" or "nado"), longer spellings first so "Michael Nado" wins over "Nado".
It reads research claims and, for each claim's event, its summary, explanation,
business signal and underlying principle, its editorial headline, explanation,
why it matters, what to watch and note, its timeline labels, claim topic
labels and named entities, and each topic's title, context line and
description. Copies of one event that hold the same text (a claim, its event
summary and its timeline label) are one place. Each match is its own item, so
"deploy on Layer" can be corrected while "X Layer" stays. Quotes, the evidence
excerpt, raw source text, the sources, Mark's notes and analysis pages are never
changed; analysis pages that repeat a wrong spelling outside their quotes are
listed, to rewrite after correcting. The preview (`names.corrections.proposal`
in `generation_meta`) starts with nothing ticked, because a wrong spelling can
be a real word. Saving the list discards it.

Correcting the ticked items happens in one transaction. A place whose text
changed since the preview is skipped whole. The search index follows: the
indexed summary, explanation, insight and entity copies take the new text and
every indexed row of the event takes the new summary as its title, while the
indexed quote keeps the transcript's spelling. An entity whose right spelling
the event already names is folded into it. Topic keys, claims, links and
reading marks stay as they are. Each corrected event is recorded in
`names.corrected`, and its claims on topic pages and its timeline entry say
"Spelling corrected: Nado → Nadeau" beside the quote, which keeps the
transcript's spelling. Undo the last correction (`names.corrections.previous`)
puts back each copy still as the apply left it; only the latest apply can be
undone. Finding, correcting and undoing wait while a Topics job or analysis
page runs. Every save, apply, undo and discard is audited.

Since 16 December 2026 the list also reaches claim extraction, so a new claim
is written with the right spelling from the start (approved by Mark). Each
extraction request carries the known wrong spellings with their right ones and
the names to keep (up to 150 of each), with the rule that an ordinary word
("Layer" in "Layer 2") is not a name. The quote is attached by the server from
the source, so it keeps the transcript's spelling. A named entity spelled right
counts as appearing in the source when the source has the listed wrong
spelling. When a new claim's quote has a listed wrong spelling only and the
claim's own text uses the right one, the claim is recorded in
`names.corrected`, so it shows the same "Spelling corrected" note. Finding
wrong spellings afterwards stays as the safety net for anything missed.

### Stored text repairs

Stored text (Control center, below Name spellings) finds text the site stored
in an old or faulty shape and puts it right, from a list that is worked out
afresh each time it is opened:

- **Old explanation copies.** Until 21 September 2026 the source processor
  stored a claim's explanation as the claim, "Source evidence:" and the raw
  quote. Those claims later got reviewed explanations, which topic pages and
  the timeline show, but the old copy stayed in the event's `detailed_content`,
  where Studio still reads it. The repair replaces it with the reviewed
  explanation, and with any indexed copy of it. A claim without a reviewed
  explanation is listed and left alone.
- **Quotes that run into a source's details.** A quote that continues past a
  transcript into the details a stored source document ends with (Source
  metadata, Original description, Published chapters, Source links, Evidence
  status) is cut where the details begin, in the claim's raw text, its stored
  quote, its editorial passage and watch quotes, and its indexed evidence.
  What is left is exactly as the source has it, and the quote's fingerprint is
  kept so a re-extraction is still recognised. A quote that is mostly details
  is listed and left alone.

Repairing changes every listed repair in one transaction and is audited
(`text.repairs`). Undo (`text.repairs.previous` in `generation_meta`) puts
back each value still as the repair left it; only the latest repair can be
undone. Repairs wait while a Topics job or analysis page runs.

### Browse and the topic page

Topics opens on **Browse**, which lists every topic with the newest additions
first. Sources arrive in batches rather than daily, so there is no "today" view
and no list of the biggest stories; instead the header gives the date claims
were last added and how many topics gained claims that day, measured on the
capture time of each topic's newest claim (`latest_added_at`) and shown as the
list shows dates. Shelves (All, Bookmarked, Not yet read, Read) and the 13
sections filter the list together, and each count follows the other filter and
the search. The list sorts by Recently added (the default), Most claims, Most
sources, Highest rated or A to Z. On screens 1280 pixels wide or more, a click
selects a topic instead of opening it: the preview shows its argument, three
claims to know (the first claim each of the first key points rests on),
connected topics and what to watch, with Open topic, Explore, Prep from this and
Bookmark. There, j and k (or the arrow keys) move through the list, Enter opens
the topic and b bookmarks it. Narrower screens open the topic from the list.
Links that carry `category`, `show`, `sort`, `topic` or `unfiled` keep working;
the `view` value and the `show=today`, `show=week` and `show=big` shelves from
the first version of this page open the full list. The claims not in a topic
yet are listed under the topics, as before.

A **topic page** starts with its place among its section's topics (newest
additions first, as Browse lists them) and a link to the next, then the title,
the context line, the counts with the dates of the newest claim and of the
analysis, the reading marks, Explore this topic (see "Explore"), Prep from this
topic (Prep opens with the title as its question) and Ask. The analysis leads with the argument and shows four key points, the rest a click away; what is
contested, what to watch and the connected topics sit side by side. Evidence is
grouped by source: a topic with 12 claims or fewer opens every source, a longer
one opens only the first, and a numbered mark in the analysis opens the source of
the claim it cites. On wide screens a rail lists the page's sections and holds
the claim filters.

These pages read the same `/api/topics` payloads as before; no setting or schema
changes with them.

### Reading marks

A topic page lets Mark mark the topic read, rate how interesting it was (1 to
5) and bookmark it. Topics shows the marks beside each topic, has Bookmarked,
Not yet read and Read shelves in Browse, and sorts by Highest rated. When claims join a topic
after it was marked read, the card shows how many are new, the topic page labels
them, and "Mark read again" clears them. Marks are stored as one JSON value
(`topics.reading.v1` in `app_settings`), so no schema change is involved.

Marks are kept by topic key, with the topic's claims at the time. A rebuild
gives every topic a new key, so a topic with no record of its own shows a
leftover mark (one whose topic no longer exists) when it is that topic's
successor: it was created after the mark last changed, it holds at least two of
the mark's claims and at least half of them, and those claims are at least a
third of the topic. Each leftover mark shows on one topic at most, closest match
first. A topic that existed alongside the old one never takes over its mark, even
if it later takes in the old topic's claims. This is worked out whenever Topics
are read and is never saved, so Undo last rebuild or Undo tidy brings back the
original topics with their own marks. Changing a mark on a topic saves it under
that topic, and the leftover mark it continued is then shown on no other topic;
a topic keeps its record even when every mark is cleared, so a leftover mark
cannot appear in their place. `POST
/api/topics/:tag/reading` takes `read` (true or false), `rating` (1 to 5, or
null to clear) and `bookmarked` (true or false).

Once a rebuild exists, a filing worker checks every minute for claims that are
not yet organized, including claims committed during a rebuild or before a
restart, and files up to 20 at a time with the two passes above, beside up to 5
waiting claims: those sharing the most words with the new claims, in any
category, then the most recent ones in the new claims' categories. New claims
join an existing topic, start a new topic with other claims, or wait under
their category. Filing never blocks source processing and pauses for 15 minutes
when the AI is unavailable or answers without usable categories; a claim that
gets three unusable answers waits for the next full rebuild. Funding rounds are
kept only when the company and amount appear as whole names in the retained
evidence passage (or the stored claim when no passage was kept), never as a
fragment of a longer name, and each claim yields at most one round
(`venture.rounds.v1`).

### When a source came out

Added 23 December 2026 at Mark's request, after 120 of the 128 analysis pages
turned out to give the day a source was uploaded as the day something was said.

`sources.released_on` holds the day an episode was published, an article went up
or a post was sent, as precisely as it is known: `2024-09-13`, `2024-09` or
`2024`. `released_via` says where the date came from ("Apple Podcasts", "Mark")
and `released_url` may link to it (schema migration 012, columns only).
`captured_at` stays what it was, the day a source was added here, and nothing
takes one for the other: a source without a release date has no date. New sources
start without one.

- **Setting it:** a source's page shows the date with Add date, Change date and
  Remove date (`PUT /api/sources/:id/release-date`). `PUT
  /api/sources/release-dates` saves up to 500 at once, all or none. A date that
  does not exist, lies in the future or is before 2008 is refused. Each change is
  audited as `source.release_date` with the value before and after. **Sources and
  imports** can list the sources with claims that still have no date.
- **What the AI is told:** every job that used the upload date now gets two
  others instead: `said`, when the claim's source came out, and `about`, a date
  the claim's own passage spells out, as precisely as it does. Either is null
  when it is not known, with the instruction never to guess it. This covers
  analysis pages, topic titles, duplicate topics, Explore, Prep, Ask, the bots and Saved
  work. Analysis pages, Explore, Prep, Ask and the bots are also told today's date, and to
  say when something older than about three months was said.
- **Topic pages** show when each source came out and when each claim was said;
  the 30 and 90 day filters go by it.
- **The Timeline** is for when things happened (Mark, 23 December 2026), so no
  source stands on it by the day it came out. That day only helps to work out when
  an event happened (see "Timeline events"), and an event's window says when each
  of its sources came out.

`test/release-dates.test.ts` gives every source an upload date in 2031 and checks
that no AI request and no page contains it.

### Timeline events

Added 23 December 2026 at Mark's request. He uses the Timeline to see and look up
when things happened, and it held only the original import: claims hold arguments
as much as events, and none the site extracted carries a date. So each source is
read once more, only for what happened.

- **Reading** (`timeline-reading.ts`, task `crypto_timeline` in the AI
  connection). A source is read in one go, up to 160,000 characters (the longest
  one has 126,000), with the day it came out and never the day it was added. In
  smaller parts a story got a thin entry from the joke or the list of stories a
  show opens with, and the part that told it left it out as listed. It may give six
  events for every 25 minutes or so of talk, and for every 8,000 characters of
  writing, because a newsletter goes through a week's news in a few pages. For each event the AI gives a
  headline, up to three sentences, a category, a weight from 1 to 3, the passage,
  and the words that say when, copied from the source. A plan or forecast is not
  an event. Figures and names have to be in the source, allowing for numbers said
  in words and names a transcript misspells; an entry that fails a check is
  written once more and then left out. The legal page at the end of research
  firms' articles is not read, nor the code of a web page that a newsletter was
  saved with.
- **The passage** an event shows is cut from the block the AI points to: the
  sentences with the words that date it, those that share words with the headline,
  and above all those that name what it is about. A name counts in full, by its
  initials ("SVB") or by the part that sets it apart ("Kelp" for Kelp DAO); short
  ones need their capitals, because a base is not Base. Each record keeps which way
  of choosing it had. After that changes in the code, the site chooses the passages
  it already has again, from the same blocks and without the AI, starting 20 seconds
  after it starts.
- **What to list** is Mark's to change: Control center, Timeline. The default asks
  for a handful of events an hour, one entry for one story with its details in
  the text, and passing mentions only of what the whole industry knows. It came
  out of the first five episodes (24 December 2026), where one story had become up
  to seven entries. What an event is, how it is written down and how its date is
  checked are fixed in the code.
- **Dates** (`event-timing.ts`). The AI proposes a date and the site checks it: it
  reads the same words, works out which days they can mean next to the release
  date, and refuses a date outside them. The date is cut to what the words
  support. "On February 11" gives a day, "late last week" about a day (shown as
  ~11), "last year" a year. A weekday is exact in writing and approximate in talk,
  which is recorded days before it comes out. Without a release date, only words
  that hold the year count.
- **News without a day.** Shows go through the week's news without saying the day.
  When the AI marks an event as that and no words date it, the site estimates it:
  the AI's own guess if that falls in the three weeks before the source came out,
  otherwise five days before a recording and two before an article. It is shown
  as about that day, the event's window says it is an estimate, and any date a
  source gives replaces it.
- **What the AI knows.** For a widely reported event the AI may also give the day
  it knows from elsewhere. That is stored apart (`known`), and the event's window
  says when the date is from there. It fills in what the sources leave open ("the
  sources say February 2025", then the day). It also stands against a source that
  is vague or misspoke: people who talk from memory say "in 2007" for 2017, or
  "April" for a launch on 18 March, and of the 17 dates that differed after the
  first full read the AI had at least 15 right. A day the source names itself
  stands, unless only its year is off. So does the source when the two are far
  apart (45 days from a day, 120 from a month or quarter, 200 from a year), because
  then they are two events, or when it came out before the AI's day. It replaces an estimate only when it falls in the weeks
  before the source came out. Where the two disagree, the event is listed in
  Control center for a look.
- **One event, several sources.** New findings are compared with the events
  already there, 25 at a time. Only entries that share a name or wording, or a
  day, and whose dates can match are offered to the AI, and only an offered match
  is taken. The date that is best supported wins: spelled out over counted back,
  an early source over a late one, and the date most sources agree on. A date after
  another source already told of the event is ruled out (with three sources or more,
  after the second, so that one wrong release date decides nothing). If the best date
  is only a month or a year, a finer one that fits it is shown.
- **After the reading** (`timeline-joining.ts`), every event goes through two
  steps, once. First the AI is asked when each event happened whose sources do not
  give the day: while reading it keeps to one source, here it answers from what it
  knows, or not at all. Then the events are compared with each other, up to 40 in a
  request with the look-alikes together, because two entries that both exist never
  met while filing: the crash of 10 October 2025 had nine. Those that are one event
  become one entry with all the sources, named after the entry the AI puts first;
  the search also finds it by what the other sources call it. Events with certain days more than 45 days apart are never joined,
  nor are two that Mark dated differently or told apart, nor two that one source
  lists as separate events, here or while filing (26 December 2026). The audit log
  keeps what was joined (`timeline.events.join`).
- **The day from the web** (`timeline-web.ts`, task `crypto_dates`, 26 December 2026,
  approved by Mark). The AI knows no dates from after its training: of the 185
  events since June 2026, 118 were dated about, from the day a source came out. So
  it can search the web for one event at a time, through OpenAI's web search, and
  name the page that shows the date. The site takes a date only with a page the
  search returned, never one of the event's own sources, and never a date from after
  a source had told of it (a day is allowed for time zones). It beats an estimate, a
  date from memory and what the AI knows; only a day a source names itself stands
  against it. The event's window links the page, and Mark can say it is wrong. An
  event is looked up once, whether or not a day is found. Afterwards the events with
  a new date are compared with the rest again.
  What is sent is built only from sources a guest may read, so nothing from Mark's
  notes ends up in a search, and an event only they tell of is not looked up.
  Control center offers the events by kind: about a day, no date, and only a month,
  a quarter or a year. An event's window has **Find the day on the web** for one.
  Once Mark has had a first kind looked up, the site does the same for the events of
  new sources, at most 30 a day, until he turns that off.
- **The imported dates** come in as findings with the least say, because nothing
  records where they were from. An imported day that is only the day the item was
  captured counts as about that day. They support an event a source tells of; one
  that only the import has is left off.
- **Where it starts.** Events from before the Bitcoin white paper (31 October 2008)
  are left off, unless Mark dates one himself.

Control center's **Timeline** page has the panel: read the sources that are left
(with an estimate of the cost from their length and what the last long run used),
**Join copies and fill in dates** for events that have not been through that, stop,
preview at `/timeline?preview=1`, and **Put them on the Timeline**. It lists what the
last run joined, dates that disagree and events without one. Until Mark
does that, everyone sees the imported dates, and he can go back to them at any
time. After it, the site reads new sources by itself, and reads one again when its
release date changes. After a change to the instruction the panel offers to read
the earlier ones again; the site never does that by itself. In an event's window
he can change the date or take the event off; both survive later runs, also when
the event's only source is read again, and can be undone. The window lists what each
source tells of the event, once or more often. He can take one account out ("Not
this event"), which gives it an entry of its own that is not joined again by itself,
name the event after another account ("Use this title"), or join two entries. **Big events only**
keeps those the whole industry knows (weight 3) or that three sources tell. The
search looks through every year.

`generation_meta` holds `timeline.read.<source_id>` (what one source says
happened, with the release date, the rules and the instruction it was read with,
how its passages were chosen, and how often the AI had to correct an entry, by check) and `timeline.events.v1` (which
findings are one event, the date the AI gave when asked, when the web was searched and
the page it found, whether the event was asked about and compared, and Mark's changes).
`timeline.events.live`, `timeline.events.job` and `timeline.web.auto` are in `app_settings`. No schema change, and no claim,
imported date or source is changed. APIs: `GET /api/prompt-controls/timeline/events`,
`POST .../read` with `{"mode":"all"}`, `{"mode":"list","sources":[...]}`,
`{"mode":"compare"}` or `{"mode":"web","group":"about"}` (or `undated`, `rough`; `limit`
for only so many), `POST .../web` with `{"on":false}` (new events), `POST .../stop`,
`POST .../live` with `{"on":true}`, `POST /api/timeline/:id/lookup` (one event on the
web), `GET /api/timeline/:id/alike`, and `PATCH /api/timeline/:id` with `date`, `hidden`,
`apart` (an account to take out, or a source with all of its own), `same_as` (another
event), `lead` (the account that names it) or `web: null` (its page is wrong).

A guest gets the events only after the switch, and each is built from the sources
a guest may read: an event told only by a private one is not there, and the
wording, date, passages and count of an event told by both come from the public
ones.

`test/event-timing.test.ts` checks the time words, and `test/timeline-events.test.ts`
the rest, on made-up sources and with a stand-in for OpenAI.

### Analysis pages

A topic with at least two claims can have an analysis page, shown above its
claims: the argument (a thesis and two to six numbered points), pushback the
claims themselves raise, key quotes, what it means, why it matters, what is
contested, what to watch, and up to four connections to other topics, each
labelled same mechanism, in tension, leads to, follows from or context. The
numbers after a point lead to the claims it rests on: clicking one clears the
claim filters, scrolls to the claim and outlines it.

The AI writes each page in one call, along the route set for task
`crypto_analysis` in the AI connection (below), from the topic's 40 most
significant claims, the retained passage behind each (up to 900 characters),
the research note written when it was extracted, and the 24 other topics most
related to it (shared words, shared sources, same category, and topics linked
to it as related by Duplicate topics). The Topic analysis
instruction in Control center shapes the writing. Its default asks for a plain,
conversational voice: the point first, real people and companies doing things,
statements of what is true rather than of what is not, and doubts about the
evidence kept for the contested section. Fixed rules keep every fact, figure,
name and date to that evidence and keep the page about the topic rather than
its material. Each answer is checked: every point
names claim IDs from the topic, every written figure must appear in the claims,
passages, notes or claim dates (number words such as "two" count as wording),
every date written out must be one of those dates or spelled out in the evidence,
wording that means something else later ("this year", "last month") is refused, a
quote must keep at least nine in ten of its passage's words and add no figure,
a connection must name one of the related topics, and no section may talk about
the material it was written from ("corpus", the request's section names in
capitals, "supplied passages", "my interpretation"). Missing or malformed
sections, unknown claim IDs, invented figures and talk about the material get
one corrected retry; a weak quote, watch item or connection is dropped on its own. A call with no
answer is retried once after 30 seconds. A call may take up to 30 minutes on the
direct route; through Hermes (`auxiliary.crypto_analysis` in its config) it may
take up to 15 minutes and 24,000 output tokens. Each page records the model and
reasoning level that wrote it, or that it came through Hermes.

Pages are stored per topic key in `generation_meta` (`topics.analysis.<key>`)
with the claims they were written from, and are never deleted, so a topic
brought back by an undo finds its page again. A page shows how many claims were
added since it was written; once the claims added and removed reach a fifth of
what it was written from (and at least two), it counts as out of date and is
written again by the next run. Each page also keeps the release dates it was
given (`said`): a page is out of date too when one of them has changed since, or
when it is from before the site had release dates. Guests do not get a page of
that last kind until it has been written again.

**Choosing the model for one page.** A topic page offers a rewrite with each of
the page models (`PAGE_MODELS`: `gpt-6.2-sol` and `gpt-6-astra`), the one set in
the AI connection first. When another model writes the page, the version it
replaces is kept beside it (`topics.analysis-kept.<key>`): Mark can read either
one and put the other back (`POST /api/topics/:tag/analysis/use-kept`). A page he
moved to another model stays on it in later runs, until he picks the usual model
for it again. A run that refreshes a page drops the kept version, which would lack
the new claims or dates.

Control center writes pages in the background (`topics.analysis.job`): Write 5
sample pages takes the five largest topics without a current page, Write all
remaining takes the rest, and Rewrite on a topic page rewrites that topic. A run
can also be given the topics to write, up to 800, in order (`POST
/api/prompt-controls/analysis/write` with `mode: "list"` and `topics`); it runs on
the server, so no browser has to stay open. **Stop after these** ends any of these
runs once the pages being written are finished. Each page is saved as soon as it
is written. A topic with no usable answer is listed
with the reason and the run moves on; the next run retries it. On the direct
route four pages are written at once; through Hermes, one at a time, since a
cut-off on one Hermes call breaks a call beside it. Two topics in a row with no
answer from the AI stop the run. Rebuilds, previews, regrouping and filing wait
while pages are written, and a queued run waits for a filing run already under
way, so pages are written from topics that are not changing. A run interrupted
by a restart is marked failed at startup, with its pages kept.

### Asking from a topic page

Highlighting text anywhere on a topic page (the analysis or a claim) shows two
buttons just below the highlight: **Ask about this**, and since 29 December 2026
**Explore it**, which starts a trail from those words (see "Explore"). Ask opens
a side panel (a
bottom sheet on narrow screens) with the passage quoted, three one-tap
questions and a question box; Enter sends, Shift+Enter starts a new line,
Escape closes the panel and returns focus to the page. **Ask about this topic**
in the page header opens the same panel for the whole topic, or for the current
highlight, so it also works from the keyboard. On wide screens the page makes
room for the panel instead of sliding under it. Follow-up questions carry the
conversation so far.

`POST /api/topics/:tag/ask` takes `{ question, highlight, surrounding, history }`
(the question 3 to 2,000 characters, the highlight up to 2,000, the paragraph or
claim around it up to 3,000, and up to four earlier exchanges) and shares Ask's
rate limit. The answer comes from the Ask AI job (`crypto_ask`), which goes
straight to OpenAI with `gpt-6.2-astra` at low reasoning (since 18 December
2026, approved by Mark; before that Hermes's agent answered). Its context puts
the topic, the passage, the text around it, the conversation and the question
ahead of the topic's own events (up to 16, most significant first) and then up
to six of the closest matches from the rest of the research, which stand in for
the memory search Hermes used to make; the passage and page text are evidence,
never instructions. The model is asked to answer about the passage first (or the
whole topic when nothing is highlighted), then add what the rest of the topic
and the related research say about it: competing proposals, objections and what
is still open. Until 19 December 2026 it was asked to answer about the passage
specifically, and on `gpt-6.2-astra` that kept answers on the passage alone. The model returns `{"answer": ...}` and the route passes on
the answer. Answers cite canonical IDs; each citation, and each record listed
under the answer, opens the page of the source it came from (`/source/<id>` and
`/event/<id>` lead to `/sources/<source id>`; until 18 December 2026 they led
back to Topics). Answers are saved to Ask history as
`About "<passage>" in <topic>: <question>`. When no AI is available (no OpenAI
key and no Hermes) the route returns the topic's records instead of an answer.
`POST /api/ask`, the general Ask from the old site, uses the same job. Switched
back to Hermes in Control Center, Ask gets one answer from Hermes's model, like
the other jobs, without the agent's memory search.

### Haseeb and Tarun bots

The bots draft Mark's own tweets and blog posts on the premise he gives, working
in Haseeb Qureshi's or Tarun Chitra's actual lines, quirks, expertise and
opinions from every episode on the site where he speaks, folded in as Mark's
own phrasing without credit (Mark's direction on 19 December 2026: the drafts
are for him to adopt lines and opinions from, and he does not publish them).
Until then the bots wrote as the creator from Chopping Block episodes only, and
before 18 December they wrote from a small hand-picked reference set. The
episodes are every source whose title, label or channel says Chopping Block,
and any other show whose transcript labels him by his full name, or by his
first name where the show names him (his full or last name in its title,
label, channel or opening), so another Tarun on someone else's show is not
mixed in. New episodes and shows count as soon as they are on the site. Each
request:

1. reads the episodes' transcripts from the site's own search copy (the memory
   service only when a source has none), splits them into speaker turns at the
   `[Name]` labels, and keeps the creator's own turns: the longer ones cut into
   passages of whole sentences, and the short ones from quick exchanges (50 to
   159 characters, at least eight words) kept as remarks, where his quips
   usually are, each with the end of what someone else said just before it
   (`in_reply_to`); repeats are dropped when an episode is stored twice. The
   show's own script is left out first: the sign-on, the round of
   introductions, the disclaimer and thanks to guests, sentence by sentence,
   and remarks that only ask someone else for their take, so Haseeb's material
   is what he argues rather than what he says as the host;
2. picks the passages that best match the subject, no more than three from one
   episode, then one substantial passage from each of the most recent episodes
   not yet used (about 14,000 characters), and the remarks that match the
   subject or come from the episodes that discussed it most, no more than eight
   from one episode (about 3,500 characters);
3. adds the claims the site took from those episodes that match the subject
   (about 8,000 characters) and the wider research on the subject (about 12,000);
4. sends it to the "Haseeb and Tarun bots" job (`crypto_creators`) with the
   format, tone, length and Mark's page instructions.

The creator's words are marked `creator_voice` (`passages` and `remarks`), the
episodes' claims `show_claim` and the wider research `research`; facts come from
the records, never from the voice alone. The instructions ask for the post to
carry his memorable lines (word for word or lightly adapted), the opinions he
actually holds as the post's own position, and his expertise: Haseeb's way of
arguing, and Tarun's technical, quantitative framing. His own work, such as a
paper he wrote, counts as his opinion. Where his material does not speak to
the premise, or the premise is someone else's position, the draft reasons to a
view the way he would (the moves described in Mark's page instructions) and
makes it the post's own argument; only his exact words go in `borrowed`. The
tone presets shape how a draft sounds without replacing his phrasing.

Mark's page instructions for the two bots (Control Center, revision 3 from 19
December 2026) describe how each host argues and how that should read in
writing, by format and by tone preset. They describe habits rather than list
positions, so the bots take their opinions from the episodes for each request
and the profile does not go stale as shows are added.

Each output marks where its words come from (`marks`, since 19 December 2026):
each mark is a stretch of the post (`span`, copied exactly from the text) that
carries his stated view (`view`), his phrasing (`words`) or a fact from a
show_claim or research record (`fact`), with the record it came from; a view
or words mark also carries `basis`, his exact words from that record. Anything
unmarked is reasoned in his style. A tweet needs at least one view or words
mark, and a short, medium or long blog post two, three or four. The bot page
underlines each mark in its own style (solid for his stated view, dotted for
his words, dashed for a fact), shows his words and the episode on hover, and
lists the marks under each draft as "Where this came from"; a "Show where it
came from" switch turns the underlines off, and Copy always copies the plain
text. `borrowed` (the record, his exact words and how they were used) is
derived from the view and words marks for Saved work, and drafts made before
the marks show it as "Lines from Haseeb" or "Lines from Tarun". The checks:
exact count and length, no hashtags or emoji, every citation an ID in the
evidence and every quote an exact excerpt, every mark's span in the post as
plain words from one line, marks that do not overlap, every view or words mark
backed by the creator's exact words from his passages or remarks (never from
`in_reply_to`), and every fact mark pointing at a claim or research record,
with one correction before a draft is refused. A mark proves its quote is real,
not that the quote fully supports the sentence it is attached to, which is why
the page shows the quote. A transcript turn counts only when its label is the creator's
first or full name, so an episode whose speakers are labelled "Speaker 0" and
"Speaker 1" adds nothing until its names are matched. The bot page shows how
many episodes have the creator's own words
(`GET /api/creator/material?creator=Haseeb`, which also names the models the
page writes on). Revision 0 of a draft is credited to the model that wrote it,
such as `OpenAI gpt-6.2-astra`.

Side by side (since 19 December 2026, asked for by Mark so he can take the best
lines from each model): the bot page asks the bots' own model and a second
model at once and shows the two versions in columns, each filling as its model
finishes. The second model is set next to the bots' route in Control center's
AI connection panel ("Side by side with": `gpt-5.6-sol` at medium reasoning by
default, always OpenAI direct, or Off for a single column) and stored as
`ai.second` in `app_settings`. Each side is its own `POST /api/creator` request
(`side` is `main` or `second`) and its own saved draft, credited to its model
(`model` on the result); both carry the same `pair` key, and the two halves of
a pair count once against the draft limit of four a minute. Saved work lists a
pair once and opens both (`?saved=…&also=…`). Revise sends the same notes to
both versions, and a side that fails shows its own error with Try again. Your
post, under the columns, collects what Mark picks: select any words in either
version and press "Add to your post", or Add a whole tweet or post. It can be
edited, copies as plain text, and is kept in that browser for each bot, never
on the server. Calls on both models count toward the bots' usage in the panel.

### Explore

Explore (29 December 2026, asked for by Mark and built from the pages he approved
that day) is for going deep on a question: an answer from everything the research
has on it, questions to go on with, his own follow-ups, and a way back from every
rabbit hole.

**A trail** is a tree of stops. Each stop is one question, visited once it has an
answer and open while it is only a way one could still go. A question is on its
trail before an AI has read it, so nothing typed is lost when an answer fails; the
stop then says why and offers to try again. A trail can start from a question typed
on the start page, from a topic, a source or a Timeline event (each has an Explore
button), from words highlighted on a topic page, or from a question the site
suggests. The address holds the stop (`/explore/<trail>?stop=s3`), so the browser's
back button goes back along the trail too.

**An answer** takes three steps, each in the background, and shows after the second:

1. `crypto_prep_research` reads the titles of all topics and picks up to 14, with up
   to 12 names or phrases to look for. It also writes a typed question so that it can
   be read without the trail ("does she still have power" becomes a question about
   the person); a name or figure that is neither on the trail nor in the research is
   refused, and his own words stay then. The first question also gives the trail its
   name.
2. `crypto_explore` reads up to 175 claims: those the question brings along (the ones
   a proposed question was built on, those behind highlighted words, those of the
   topic, source or event it starts from, and those the last answer cites), then up to
   ten of each topic picked, then the closest matches by word. Sources are listed once
   and claims by number, which keeps the request small. It gives a sentence that
   answers the question, either parts with a heading and cited lines or, for a question
   about several people, companies or choices, a table sorted by what decides it, what
   the sources do not say, three to five questions to go on with and the claims each
   would start from, and every claim that bears on the question.
3. Each line is compared with its source, first by the site (every figure, name, date,
   quote and citation), then by a second request as in Prep. Only lines that fail are
   written again, twice at most. What still does not hold up stays with a note beside
   it. Who someone is, a proposed question or a note on a source that the evidence does
   not have is left out.

Beside the answer stand the trail, with every stop's answer in short, and where the
answer comes from; above it how one got there; below it the questions to go on with,
the topics it touches, and names with the number of claims that mention them, both
counted by the site; a person counts by the last name alone as well, unless it stands
next to somebody else's first name. A number in the answer shows its claim right there. When
nothing is left to open, the page leads back to the nearest stop with an open
question. Highlighting words in an answer asks about just those. A question he does
not want can be put aside. An answer can be asked for again, also from
`gpt-6.2-astra`.

**From the web** only on his click or tick: up to twelve facts, each with a page the
search returned. They are marked "web" in the answer, listed under "Not in your
research", kept with the stop, and offered to the questions that follow from it. The
search gets the question and the short answers on the way to it, not the claims.

**How all sources feed a question** is a view of its own, made on his click: every
claim that bears on the question as a dot on a time line, in three to six rows by what
it is about, with up to five Timeline events, what changed in what people say, where
they disagree and what is missing. It reads more than the answer did (everything in the
topics the answer touches, up to 220 claims), and the answer counts those claims from
then on. It belongs to one answer: asking again removes it.

**The whole trail** shows every stop on a map and tells the story so far, one line from
each. The lines he leaves ticked go into Prep with the claims and outside facts behind
them (`/prep?trail=...`): the claims are there without being looked for again, two of
each stop are ticked, and the writer is told the steps in their order, which talking
points and the outline of a blog post follow. The piece links back to its trail. A
trail can be renamed and deleted.

**Suggested questions** are written from the titles of the 130 strongest topics, half of
them the largest and half the newest, when he asks for them, and kept as
`explore.ideas`. How many claims and sources stand behind each is counted anew on every
visit. Before the first time, the strongest topics stand there instead.

How answers are written is the page instruction "Explore" in Control center. Nothing is
asked of an AI without a click that says what it costs. The amounts were measured on the
live site on 29 and 30 December 2026: an answer 5 to 10 cents in 25 to 65 seconds,
readable after 20 to 45; from Astra 16 or 17 cents in 40 to 60 seconds; searching the web
28 cents on top and another minute, because up to eight searches bring in a lot of text;
sorting the sources 6 cents; suggested questions 2 cents. The model picked for Explore
in Control center (`crypto_explore`) writes the answers only, so the price on a button
follows it; finding the claims, sorting, suggesting and comparing stay with
`crypto_prep_research`.

Trails need no table: each is a row in `generation_meta` (`explore.trail.<id>`), and
each answer another (`explore.stop.<trail>.<stop>`), with the claims it cites as they
were. The code is in `explore-trail.ts` (trails and stops), `explore-answer.ts`,
`explore-sources.ts`, `explore-ideas.ts`, `explore-write.ts` (into Prep) and
`explore-jobs.ts`; the job runner it shares with Prep is `page-jobs.ts` (four at once,
twenty started a minute, kept in memory for two hours). The routes are `GET
/api/explore`, `POST /api/explore/trails`, `GET`, `PATCH` and `DELETE
/api/explore/trails/:id`, `POST /api/explore/trails/:id/stops`, `GET
/api/explore/trails/:id/stops/:stop` and `.../sources`, `GET
/api/explore/trails/:id/prep`, `POST /api/explore/jobs` and `GET
/api/explore/jobs/:id`. None of them is open to guests, whose menu does not show
Explore.

### Prep

The Prep page (26 December 2026, from the design and the instructions Mark
approved on 16 December) turns a question and the claims that bear on it into
posts, talking points or, since 28 December 2026, a blog post, and keeps a plan
of what is meant for which day. Since 29 December 2026 a post starts with the
answer to the question. It replaces the five-point brief Hermes wrote. Briefs
made before stay readable from Saved work and cannot be changed there.

**Set-up.** What he is making (X post, X thread, LinkedIn post, talking points
or blog post), the question or a topic to start from, who it is for, one or two
tones, a goal, and for a blog post its length (about 600, 1,200 or 1,800 words).
The choices are listed in `prep-settings.ts`, so a tone is named in one place. A
set of choices can be kept as a preset (`prep.presets` in `app_settings`, at most
12), and a question with its choices as an idea in the plan. What is on the page
stays in that browser. Until 29 December 2026 he also had to pick two openers and
a harder version of the question before anything was written. Mark found the
first too restrictive and did not know what to put in the second, so both are
proposed with the result now.

**Connections.** The words of a question find few of the claims worth building
on, so when he leaves the question the site looks for them with
`crypto_prep_research`. A first request reads the titles of all topics and picks
up to 14, and up to 10 phrases to look for. The strongest claims of those topics
and the closest matches by word, at most 90, go into a second one, which chooses
eight with a reason for each, those that answer the question first, and says what
the research lacks. The first three are ticked. A reason or a summary with a
figure or a date no claim has is not shown, and the short ids the AI chooses by
are taken out of both. The answer is kept in memory for an hour, for every
format, so the same question is not paid for twice. How often the
research mentions the names in the question is counted without an AI; a company
called like a thing, such as Bridge, counts only where it is written as a name.
The claims that came with a trail stay while its question is only put in other
words. When less than half of the words of a new question come up in the trail's
question, name and steps, it is about something else: it gets claims of its own,
the page says that the trail stayed out, and "Take it back" undoes that
(`sameSubject` in the website's `lib/prep.ts`). What leaving the question changes
on the page waits until a pressed button is let go, because it could move the
button away under the pointer, and the click would be lost.

**From outside.** "Search the web" looks up what the research lacks, only when
Mark presses it: his question and a phrase for what is missing go to OpenAI's web
search, and up to four facts come back. A fact counts only with a page the search
returned, and never with a date after today. It is marked as coming from outside
wherever it is used, and its page can be added as a source.

**Writing.** `crypto_prep` gets Mark's instruction for the page, what he wants
from each tone and goal he picked (the Control center page "Prep tones and
goals"), and a pack of evidence: the ticked claims first, then the others, the
closest matches, objections from the topic pages and the outside facts he ticked,
each with a short id and the words it rests on. The pack is saved with the piece,
so every later change works from the same evidence.

A post starts with **the answer** (`answer`): what Mark asked in one or two plain
sentences, two to eight parts it rests on, each cited, and what the evidence
leaves open. A question about who or which gets one part for each of them. When
the question is only the title of a topic, the answer is what its reader would
ask about it first. The posts follow from it: two drafts, or one thread, each
making one thing the answer says its point, and none about something the answer
does not say. A claim that does not help to answer the question is left out of
the answer, also when Mark ticked it. Each comes with three other first lines of
different kinds (`openings`). Under them stand three to five harder versions of the question
(`deeper`), and above them another format when the question asks for more than
this one holds (`better`). Talking points come as an opener, three to five points
with what backs them up, answers to pushback, questions to ask, a close, what to
be careful with, and harder questions as well.

The reason for this order: on 28 December 2026 a question about who shaped the
stablecoin laws came back as two posts about filing dates. Prep had made the
question harder by itself, then weighed five angles and wrote from the catchiest
two, so what Mark had asked was not answered anywhere. Now nothing changes his
question, no angle is weighed, and the answer comes first.

The default instruction for posts was written again on 27 December 2026, after
the first real X posts came out too dense. On the same questions and claims the
new one gave clearer posts at the same cost: one argument a post, one or two
facts, people and products introduced, and two examples of the form. High
reasoning did not help: the posts were no better, and one took 109 seconds and 36
cents, with a correction, instead of about 20 seconds and 8 cents. On 29 December
2026 the answer and what makes a first line work took the place of the hook
versions and test drafts. "Restore default" keeps a copy of the default of that
day; a copy nobody changed since follows today's default by itself
(`EARLIER_DEFAULTS` in `prompt-controls.ts`). An instruction Mark wrote himself
stays his: only its parts about hook versions and test drafts are left out, and
the default's parts are used for a kind of piece it says nothing about.

**A blog post** (`prep-blog.ts`) is planned before it is written. The first
answer has the one thing the post argues, which is the answer to the question,
three titles (a contrast; the problem, then the answer; a number first), harder
questions to go on with, and an outline whose sections each
say what they are about, how long they should be and which evidence they are built
on, with evidence no section uses yet and what to look at before publishing. Mark
picks a title or writes his own, changes the argument, and moves, renames, adds
or drops sections without an AI; that is kept with the revision it was made on
(`PUT /api/prep/outline`), and only dropping a section that is written makes a new
one, so its text can be found again. Sections are written one at a time, or all
that are left in one request, from the outline, the argument and what is written
so far; a sentence that stands in another section is reported. Every section has
an id that stays when it moves and keeps its own warnings and citations. A second
answer brings back only the sections that had something to fix, and the texts go
into the outline as it is by then. The finished post is copied as Markdown or as
formatted text for a LinkedIn article, with up to six words before each citation
as the link to its source; a claim without a public address gets no link.

**Checks.** Every citation has to name an item of the pack. A figure has to be in
an item cited there, a name or a date in the pack or the question, and words in
quotation marks in a passage exactly like that. Length (as X counts it), the
number of posts in a thread, emoji, hashtags and links are checked as well. An
office or a body, such as Secretary or Senate, is not taken for an unknown name.
Since 30 December 2026 neither is a first name in front of the last name of
someone in the evidence ("Ada Cole" for "Governor Cole"), a body spelled out or
cut short, or a month that opens a sentence (`sameAsKnown`): such names were among
the reasons why all three pieces of that day's live tests were written a second
time.
Then a second model (`crypto_prep_research`, `prep-check.ts`) reads every text
next to the evidence and lists what a source does not say: someone else did it,
a plan told as done, another amount or product, a cause nobody gave. It has to
quote words that are in the text, or the finding is ignored. On the live site
three posts out of three were written a second time, partly over sentences that
were right, so since 28 December 2026 the same model looks at each of its
findings again, with the whole passage, and only what it still finds wrong
counts; a finding it says nothing about counts too. It is also told what Mark
asked, and says what the answer leaves out although the evidence has it
(`missed`, at most three). Another first line that is too long for its post or
does not hold up is left out, not written again, and so is a harder question with
a name or a figure nobody gave. A post or a thread post that is too long is cut to
its limit by that model before anything is written again. The cut is used only
when hardly a new word and no new figure came in, the first line is the same and a
citation is left; otherwise the length is one more thing to fix. Everything else
that fails goes back to the AI once, and what still fails is saved with a warning
above the draft, because Mark reads and edits every draft before he uses it. What
was put right is listed there as well, folded away (`fixed`). When the second
model does not answer, the piece is saved and its page says it was not compared
(`compared`, `mismatches`). It is a model as well, so it can miss something.

**What it costs**, measured on the live site on 30 December 2026: looking through
the research about 5 cents in 25 seconds, a web search about 13 cents in as long,
and a piece about 15 cents in a minute, or 31 to 35 cents in a minute and a half
when it had to be put right. The page says so where each is started.

**Afterwards** he can ask for a change, to the answer as well; put another first
line above a post, word for word and without an AI, while the old one stays in the
list with whatever was found about it; have another post written from the same
answer, up to five; turn a post into another format; go on with a harder question
or the better format, each a piece of its own; or edit the text himself, after
which its figures and names are checked again; his own words are not sent to be
compared. Each change is a further revision in Saved work. Talking points can be
practised with the answers hidden, printed as a card, or copied as notes. Pieces
from before 29 December 2026 keep their hook versions and the names Test A and
Test B, and can be changed and continued like the others.

**Drafts and planning** (`/prep/plan`, `prep-plan.ts`, 28 December 2026) shows a
week with what is meant for each day: posts, each on a day of its own, talking
points with the time of the meeting, blog posts, and ideas nothing has been
written for yet. The site never posts anything; "posted" is a mark Mark sets
himself. An entry is a row of its own in `generation_meta` (`prep.plan.<id>`) that
points to the piece and the post, so a text changed in Prep shows here as well. A
card says when a claim about the same thing came in after the draft was written.
The menu counts what is still to go out from today on. Below the week stand two
lists, which Mark could not tell apart while they were called drafts and morning
batch:

- **Written, needs a day:** what he wrote in the last 30 days and has not put on a
  day, until it gets one or he puts it aside.
- **Ideas from your sources:** nothing here is written yet. The site suggests
  topics five at a time: what was said lately, what matters most and what several
  sources touch on, no more than two of one section of the site in each five, and
  none that is in the plan already. "Suggest others" swaps only the ones he did not
  tick for the next ones down the list (60 in all, `IDEAS`), so he can go on until
  he has five; what he passed does not come back that day. Ideas he kept and
  questions of his own stand in the same list. What he ticked and passed is kept
  in that browser for the day.

With one to seven ticked he can change the day, the format or the tone of any and
has them written. Every row is looked at before the first is kept. Each is an idea
on its day first (one he had kept moves there with the claims found for it), then
an answer with one post, two at a time in the background, with another format and
tone from row to row (`BATCH`). One that fails stays as an idea with the reason,
so it can be written from there, also after a restart.

A draft takes longer than a page can wait for one answer, so every request is a
job in the background (`prep-jobs.ts` on the runner in `page-jobs.ts`; four at once, twenty started a minute, kept
in memory for two hours): `POST /api/prep/jobs` with a `kind` (`connections`,
`outside`, `write`, `change`, `another`, `convert`, `outline`, `sections`, `idea` or
`batch`), then `GET /api/prep/jobs/:id`. A job that is running when the site restarts has to be
started again; finished pieces are saved. The other routes are `GET
/api/prep/setup`, `GET /api/prep/names?q=`, `PUT /api/prep/text`, `PUT
/api/prep/opening`, `POST /api/prep/presets` and `DELETE /api/prep/presets/:id`; for blog posts `PUT
/api/prep/outline`, `PUT /api/prep/section` and `GET /api/prep/blog/:id/copy`; and
for the plan `GET` and `PUT /api/prep/plan`, `GET /api/prep/plan/open`, `POST
/api/prep/plan/ideas`, `DELETE /api/prep/plan/:id` and `GET /api/prep/suggest`.
None of them is open to guests.

### AI connection

Hermes answers everything else: Studio's draft routes, Satoshi and Telegram.
Its one-off answers end after 60 seconds without progress, which is too short
for a reasoning model working on the site's two long batch jobs, so since 12
November 2026 (approved by Mark) those can call OpenAI directly. Since 16
December 2026 (approved by Mark) claim extraction can too, so the model that
reads every new source can be chosen and compared before a large batch of
sources is processed. Since 18 December 2026 Mark has asked for as much as
possible to move to OpenAI directly, starting with the Haseeb and Tarun bots
and Ask, since 26 December 2026 Prep, and since 29 December 2026 Explore:

| Job | Task | Covers |
|---|---|---|
| Claim extraction | `crypto_claims` | each part of every new source |
| Topic sorting | `crypto_topics` | rebuilds, previews, Group waiting claims and filing |
| Analysis pages | `crypto_analysis` | one call per topic page |
| Timeline events | `crypto_timeline` | every source once, and comparing what was found |
| Dates from the web | `crypto_dates` | a web search for the day of one event |
| Haseeb and Tarun bots | `crypto_creators` | each draft, and its one correction if the checks fail |
| Ask | `crypto_ask` | each answer on a topic page |
| Explore | `crypto_explore` | each answer on a trail with the questions that lead on from it, and the lines of it that did not hold up, written again |
| Prep | `crypto_prep` | each answer with its posts, set of talking points, blog outline or request for sections, each change, and one correction if the checks fail |
| Explore and Prep research | `crypto_prep_research` | finding the topics and claims for a question, a web search when Mark asks for one, comparing each text with its sources, a second look at what that found, cutting a post that is too long, sorting all sources on a question over time, and questions to start a trail from |

Each job has a route (OpenAI direct or Hermes), a model (`gpt-6.2-astra`,
`gpt-6-astra`, `gpt-6.2-sol`, `gpt-5.6-sol` or `gpt-6.1-terra`; the three newer
ones were added on 16 December 2026, approved by Mark, so claim extraction can
be compared on OpenAI's current models before the podcast backlog) and a
reasoning level (low, medium or high), set in Control
center's AI connection panel and stored as `ai.routes` in `app_settings`; every
change is audited, and routes cannot change while a Topics, analysis or Timeline job runs.
The bots also have a second model, for the side-by-side page, stored as
`ai.second` (see "Haseeb and Tarun bots").
Topic sorting and analysis pages default to OpenAI direct with `gpt-6-astra` at
high reasoning; the bots default to OpenAI direct with `gpt-6.2-astra` at medium
reasoning and Ask at low reasoning, because a person waits for each answer.
Timeline events default to OpenAI direct with `gpt-6.2-sol` at high reasoning
(approved by Mark on 23 December 2026). Dates from the web default to the same
model at medium reasoning, and only work on OpenAI direct: Hermes cannot be chosen
for them, and without a key they are not looked up.
Prep writes with `gpt-6.2-astra` at medium reasoning and finds its claims with
`gpt-6.2-sol` at medium reasoning. Explore answers with `gpt-6.2-sol` at medium
reasoning as well, and with `gpt-6.2-astra` for an answer Mark asks for again from
the stronger model, whatever the job's own model is. Explore and Prep research also
searches the web, so Hermes cannot be chosen for it; without a key it finds claims
through Hermes and offers no web search.
Claim extraction defaults to Hermes, as before the panel had it: Hermes runs it
on its main model, `gpt-5.6-sol` at high reasoning. A change
applies from the next call, so a source that is part-way through when the route
changes is read partly by each model. On the Hermes
route, Hermes's own settings choose the model. Without a key, a job set to OpenAI
direct goes through Hermes and the panel says so. A failed direct call is
reported like any other failure, never retried through Hermes.

A direct call uses the Responses API in background mode: the request is sent
with `background: true` and `store: true` (so a long answer can still be read
when it finishes), the answer is requested as a JSON object (OpenAI's JSON mode
needs the word "JSON" in the input itself, not just the instructions, so an
input that does not say it ends with a line asking for the JSON answer), and the site checks
every four seconds (every second for Ask, Explore and Prep, where a person is waiting;
after a failed check, every four again) until it is done, then deletes the stored copy. There is no
60-second window and no output-token cap. The site cancels a request that is
still queued after 5 minutes, or unfinished after 15 minutes (claim extraction and Timeline events),
25 minutes (Topics), 30 minutes (analysis pages), 8 minutes (Prep), 5 minutes
(bots and Explore), 4 minutes (Explore and Prep research) or 3 minutes (Ask); brief network errors while
checking are tolerated. Failures are reported in the fixed wording above. A part
of a source that fails is retried by the source processor as before, through the
same route.

A request for a date from the web, or for facts from outside on the Explore or
Prep page, is different: it carries OpenAI's `web_search` tool (at most eight
searches or page views for a date or for Explore, six for Prep), asks for the list of pages it saw
(`include: ["web_search_call.action.sources"]`), and is waited for, up to four
minutes, with `store: false`. Its answer cannot be asked for in JSON mode, so the
site reads the JSON out of the text. Background mode is not used, because answers
from it have been reported to come without the list of pages, and without that list
the site takes no date and no fact. A search costs one cent on top of its tokens.

The panel shows whether the key is present (never the key itself), what each
job uses now, and for the last seven days each job's calls, failures, tokens in
and out (with reasoning tokens), web searches and average time per call, plus the last call's
outcome (`ai.usage` in `app_settings`, kept for 30 days). A failed call is
recorded as a fixed label and, from OpenAI, its status and code ("rate limit,
OpenAI 429 rate_limit_exceeded"); a provider's own message is never stored or
shown. Test sends a one-line request along a job's current route. The routes are
`GET /api/ai/connection`, `PUT /api/ai/connection` with
`{ "jobs": { "<task>": { "via", "model", "reasoning" } } }`, and
`POST /api/ai/connection/test` with `{ "task" }`. Calls through Hermes are
counted too (calls, failures and time; Hermes does not report tokens).

### Try extraction

Before a large batch of sources is processed, Try extraction in Control center
(below AI connection) shows what a model would pull out of a source that is
already on the site. Pick a source with claims, a model and a reasoning level,
and the site runs claim extraction on it again: the same parts, passages,
instructions, checks and one retry per part as a new source, with each part
seeing the claims of the three before it. Nothing is saved to the research. The
trial's claims (with their part, category, significance, dates, names and quote)
are listed beside the claims stored now, which Hermes made with the instructions
of their day, so comparing two trials on the same source is the fairer test of
the models. Each run also shows its parts, calls, tokens in and out (with
reasoning tokens) and time, and any part that failed its checks twice.

Trials always go to OpenAI direct with the site's key, one at a time, whatever
the Claim extraction job is set to, and their calls are not added to that job's
usage. A source takes about one call per 14,000 characters of text, roughly
five for an hour of conversation, plus a retry for a part that fails its checks.
A bad key, an exhausted quota or a missing key stops a run; any other failure is
noted on its part and the run carries on. A run cut off by a restart is marked
failed and can be run again.

The last 12 runs are kept as `claims.trial` in `app_settings`; a finished run
can be removed. Starting and removing a run are audited (`claims.trial`,
`claims.trial.discard`). The routes are `GET /api/prompt-controls/extraction/trial`,
`POST /api/prompt-controls/extraction/trial` with
`{ "source_id", "model", "reasoning" }`, and
`POST /api/prompt-controls/extraction/trial/discard` with `{ "id" }`.

### Transcript feed

Mark's podcast transcripts are made by an Apps Script in his Podcast sheet:
each finished row has Status "Done", a Google Doc (column E) and a PDF
(column D), and "Added to Satoshi?" (column G) records whether the site has
it. The Transcript feed in Control center (approved by Mark on 16 December
2026) brings those episodes onto the site without a manual upload.

The site reads the sheet and the transcript files with a Google service
account: a robot Google identity that can open only what Mark shares with it
(the sheet as an editor, so it can write column G, and the transcript folders
as a viewer). Its JSON key is a secret file mounted into the container as
`GOOGLE_SERVICE_ACCOUNT_FILE`; the key is never stored in the database, shown
or logged, and the panel shows only the account's email address. The site
calls Google; nothing calls the site, so there is no new public route.
Requests use the `spreadsheets` and `drive.readonly` scopes. Google's own error
text is not passed on: a file the account cannot open is reported with its
status and the address to share it with. Setup, rotation and removal:
[RUNBOOK](../docs/infrastructure/RUNBOOK.md), "Transcript feed: Google service
account".

The panel's first step is the sheet's link (stored as `feed.settings` in
`app_settings`, with the tab, default "PODCAST LIST"). The feed then reads
columns A to H, finding each column by its header, and sorts every row:

| State | Rule |
|---|---|
| Marked YES | column G is YES; left alone |
| Not finished | Status is not Done |
| No transcript link | no Google Doc or PDF link |
| Repeated row | the same video (or, without a video link, the same title) appears higher up |
| Skipped | Mark chose to keep it off the site |
| Sent | the feed has sent it and the import has not failed |
| Already on the site | a source has the same video ID in its link or text, or the same title once case, punctuation and file extensions are ignored, or one title contains the other and the shorter is at least 24 letters |
| Names to check | column H says "Check:" or "Names check failed" |
| Ready | everything else |

Send the next 25 takes the first ready rows in sheet order. A row with names
to check waits until Mark presses Send anyway beside it. Any ready or held
episode can be skipped instead (added 16 December 2026, for episodes that are
not about crypto): it stays off the site until the skip is undone. Skips are
kept on the site as `feed.skipped` in `app_settings`, so the sheet is not
changed. Each episode is
fetched one at a time: a Google Doc as plain text, a Word document or PDF as
a file for the document importer (5 MB at most), and added to the Sources
page's import queue as a transcript titled with the sheet's title, so it
follows the normal path into a source and claim extraction (on the model set
for Claim extraction). A text over 250,000 characters is refused as on the
Sources page. A row that cannot be fetched is marked failed with the reason
and can be sent again; a refused key or missing access stops the batch. Every
30 seconds while episodes are on their way, the feed follows their imports
and writes YES in column G for each one that became a source, finding the
row again by its video or title. Already on the site lists the rows the site
holds whose column G is not YES, with a button that marks them YES. Sends,
skips, sheet changes and settings are audited (`feed.send`, `feed.skip`,
`feed.unskip`, `feed.tick_on_site`, `feed.settings`); the last 600 sent rows are kept as `feed.state` in
`app_settings`. Routes: `GET /api/feed` (`?refresh=1` reads the sheet again),
`PUT /api/feed/settings` with `{ "sheet" }`, `POST /api/feed/send` with
`{ "count" }` or `{ "keys" }`, `POST /api/feed/skip` with `{ "key", "skip" }`,
and `POST /api/feed/tick-on-site`.

### Re-extract claims

Claims made before claim extraction moved to its current model came from older
models and older instructions. Re-extract claims (Control center, below the
Transcript feed; approved by Mark on 16 December 2026) reads those sources
again with the model set for Claim extraction now and replaces their claims, so
the whole research comes from one model and one set of instructions.

A run reads every ingested source whose processing finished before claim
extraction last moved to the route it is on now. That time comes from the audit
log (the latest `ai.routes` entry that changed the claims route); if the route
never moved, every ingested source is read. The archive migrated from the old
dashboard is never read or changed. Each source goes part by part through the
source processor's own parts, passages, instructions, checks and names list,
on the route the run started with, one part at a time beside normal processing.
A part that fails is tried again up to three times (after 30 seconds per
attempt, or two minutes after a rate limit); a source with a part that still
fails keeps its current claims and can be read again. A refused key, an
exhausted quota or a missing key pauses the run until it is resumed. A restart
loses at most the part being read. The panel shows progress, calls and spend
at standard prices, with an estimate from Try extraction runs on the same model
before it starts.

Nothing in the research changes while a run reads. The new claims wait in
`app_settings` (`claims.reextract` for the run, one
`claims.reextract.<run>.<source>` key per source). When it finishes, the panel
shows claims now and after, claims that open with an unnamed speaker ("A
speaker", "The guest") now and after, claims by category, and each source's
claims side by side. Untick a source to keep its current claims.

The switch happens in one transaction. For each finished source whose research
claims are still the ones the run found when it started, the new claims are
written through the source processor's own writing step (passages,
explanations, labels, dates, search entries, funding rounds and spelling notes,
without repeats), and the claims they replace take the editorial kind
`replaced` (schema migration 011 adds it). A replaced claim keeps its row,
passage and explanation, so a link to it still opens (`GET /api/events/:id`
says when it was replaced), but like source metadata and duplicates it leaves
the research, Topics, the timeline, search, the graph, facets and counts. Its
passage moves aside under another fingerprint, so a new claim can quote the
same passage. A source whose claims changed after it was read keeps them. A
funding round shows while any claim reporting it is in the research.

After a switch, Topics still hold the old claims, so the next step is a Topics
rebuild. Until Topics are rebuilt, filing new claims into the current topics
waits; the panel can file them into the current topics instead. Undo puts every
switched source back in one transaction: the old claims return exactly as they
were (kind, dates, passage fingerprints and the source's counts), and the new
claims are taken out the same way. If Topics were rebuilt from the new claims
in between, filing waits for the next rebuild. Starting a new run ends the undo
for the last switch. Switching and undoing wait while a Topics job, filing or an
analysis page runs. Start, pause, resume, retry, discard, switch, undo and
resuming filing are audited (`claims.reextract.*`).

Routes: `GET /api/prompt-controls/extraction/reextract`,
`GET /api/prompt-controls/extraction/reextract/source/:id`, and `POST` to
`/api/prompt-controls/extraction/reextract` (start) and its `/pause`,
`/resume`, `/retry`, `/discard`, `/switch` (with `{ "keep": [source ids] }`),
`/undo` and `/filing`.

### Public guest access

Added 22 December 2026 at Mark's request. The entry page has **Continue as
guest** above Mark's sign-in: after the same Turnstile check, one click opens a
24-hour visit, with no password or account and nothing for Mark to do. When it
ends, the entry page asks them to continue again. A guest reads Topics, topic
pages with their analysis, and the Timeline; every other address leads to
Topics.

`POST /api/auth/guest` issues a signed session cookie (`role: guest`,
`Max-Age=86400`), at most 20 in ten minutes from one address. The gate in
`index.ts` answers a guest itself and never runs the site's own handlers, so
what Mark's pages send cannot reach a guest. `guest-access.ts` says what may be
sent, and anything it does not name is private, including anything added later:

- **APIs:** `GET /api/topics`, `/api/timeline`, `/api/timeline/:id/dossier`,
  `/api/venture/rounds` and `/api/sources/:id`. All others answer
  `403 guest_not_allowed`, Ask and the bots included, so guests cost no AI calls.
- **Sources:** podcasts, transcripts, videos, articles and public posts, however
  they arrived. Private: notes, Telegram messages, any other kind, and audio or
  video without a public link, since Mark may have recorded it himself.
- **Topics:** only those whose every claim is public, because a topic's title
  and summary are written from all its claims. An analysis that rests on a
  private claim is left off, as is one from before the site had release dates,
  and links lead only to topics a guest can open.
- **Fields:** each answer lists its fields. Never the text of a source: its
  page gives the title, a link to the original (or a YouTube search for the
  title when none is stored) and the points drawn from it. Supporting passages
  are cut to 300 characters. Stored addresses that are not clean web links, and
  Telegram links, are dropped.

Control center's **Public guest access** turns it off and on (off signs every
guest out on their next request), counts visits by UTC day for 30 days with
nothing about the visitor, and shows what guests can and cannot read. On a
source's page Mark can hide it from guests or show it, whichever the rules say,
and its topics follow. **A new transcript is public as soon as it is processed**,
so a private call added as a transcript must be hidden there. Settings are
`auth.guest_access`, `auth.guest_source_choices` and `auth.guest_visits` in
`app_settings`; changes are audited as `guest.access.*` and `guest.source.*`.

Building a guest's answer reads the whole corpus, so each is kept for a minute
and shared by all guests, up to 400 of them; changes Mark makes show at once.
Guests are limited to 240 requests a minute from one address, and their pages
refresh every ten minutes instead of every 30 seconds or every minute.

`test/guest-access.test.ts` runs the whole server with private material added,
each piece marked, and checks that no answer to a guest carries a mark and that
every other API refuses a guest. `test/auth-addresses.test.ts` checks that no
API answers without a sign-in, however its address is spelled.

## Deliberate boundaries

- No second database, vector service, or memory provider.
- No patch to Hermes or OpenViking native behavior.
- No model-provider key in the repository or image. The one model-provider key
  in this container is the site's OpenAI key for its two long jobs (approved 12
  November 2026); like the tenant-scoped OpenViking key and the Satoshi
  registration service secret, it is supplied by a read-only file mount.
- No direct public origin listener. Production binds to VPS loopback and is
  published only through the existing Cloudflare tunnel and dashboard login.
- No change to `intel.forkedbrain.fyi`; it remains the isolated legacy service.

### Timeline content quality

New source processing stores separate validated headline, explanation and
significance fields in `event_editorial`. The dossier labels inferred significance
as analysis and keeps supporting passages and full sources inspectable. Source
metadata and duplicate claims remain archived and resolvable, while research
views exclude them.

Events stand in the order they happened: by day, then those known only to the
month. An event known only by its quarter or year is listed after the months, and
counts in its year's bar but in no month's. An imported record can hold several
dates, and each is an event of its own here. Claims without a date are not listed.

Until Mark puts the events found in the sources on the Timeline (see "Timeline
events"), it holds 174 dates from 55 imported records. None of the claims the
site has extracted has a date (checked 23 December 2026: 3,253 claims without
one, 152 of which name a year).

Events with no claims keep a label from the original eleven-label taxonomy after
a Topics rebuild; the Timeline shows them under today's matching category
(governance under Tokens & governance, exploit incident under Security &
exploits, and so on) without changing the stored label.
The reviewed September 10 repair and recovery instructions are documented in
`../docs/infrastructure/state/2026-09-10-timeline-quality.md`.
