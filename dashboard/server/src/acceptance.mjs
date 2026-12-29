#!/usr/bin/env node
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};
const BASE = arg('base', 'http://127.0.0.1:5183').replace(/\/$/, '');
const OUT = resolve(arg('out', join(HERE, '..', '..', 'acceptance')));
const IDENTITY = arg('identity', '');
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HEADERS = IDENTITY ? { 'cf-access-authenticated-user-email': IDENTITY } : {};
const HTTP_USERNAME = process.env.ACCEPTANCE_HTTP_USERNAME ?? '';
const HTTP_PASSWORD = process.env.ACCEPTANCE_HTTP_PASSWORD ?? '';
const HTTP_CREDENTIALS = HTTP_USERNAME && HTTP_PASSWORD
  ? { username: HTTP_USERNAME, password: HTTP_PASSWORD }
  : undefined;
const LOGIN_USERNAME = process.env.ACCEPTANCE_LOGIN_USERNAME ?? '';
const LOGIN_PASSWORD = process.env.ACCEPTANCE_LOGIN_PASSWORD ?? '';
const SESSION_TOKEN = process.env.ACCEPTANCE_SESSION_TOKEN ?? '';

mkdirSync(OUT, { recursive: true });
const checks = [];
const failures = [];
const networkFailures = [];
const consoleErrors = [];
let revisionIncludedPriorOutput = false;

const check = (condition, label, detail = '') => {
  checks.push({ label, passed: Boolean(condition), detail });
  if (!condition) failures.push(detail ? `${label}: ${detail}` : label);
};

const bodyHasRawMarkdown = async (locator) => {
  const text = await locator.innerText();
  return /\*\*|```|(^|\n)#{1,6}\s/.test(text);
};

const sourceFixture = async (request) => {
  const timelineResponse = await request.get(`${BASE}/api/timeline`, { headers: HEADERS });
  check(timelineResponse.ok(), 'Timeline API responds', `${timelineResponse.status()}`);
  const timeline = timelineResponse.ok() ? await timelineResponse.json() : { pins: [] };
  const pin = timeline.pins?.[0];
  return {
    id: pin?.event_id ?? '2026-01-01-0001',
    kind: 'event',
    title: pin?.source_title || pin?.source_label || 'Stored protocol research',
    who: pin?.source_label || pin?.source_title || 'Stored source',
    when: pin?.sort_key || '2026-01-01',
    source_type: 'transcript',
    url: pin?.source_url || 'https://example.com/source',
  };
};

// What the site answers while a post is prepared: the claims that fit the question, then the finished piece.
const prepClaim = (source) => ({ ref: `${source.id}:0`, text: 'Distribution decides who keeps the margin once a wrapper is easy to copy.', source_id: source.id, source: source.title, said: source.when.slice(0, 10), url: source.url });
const prepResearch = (source) => ({
  coverage: { text: 'The research covers distribution well. It has nothing on how long the advantage lasts.', missing: null, names: [] },
  connections: [{ ...prepClaim(source), why: 'It names who gains when the product itself stops being special.', picked: true }],
  model: 'browser acceptance',
});
const prepPiece = (source, settings) => {
  const cited = (text) => ({ text, cites: [{ at: text.length, ids: ['c1'] }], marks: [] });
  const line = (text) => ({ text, cites: [], marks: [] });
  const draft = (hook, about, first, rest, openings) => ({ hook, about, opener_end: first.length, posts: [cited(`${first}\n\n${rest}`)], openings: openings.map(line), tones: [] });
  return {
    version: 2, id: 'draft-browser-prep', revision: 0, format: 'x', model: 'browser acceptance', settings: { ...settings, tones: [] },
    answer: {
      short: line('Whoever owns the user keeps the margin. The product itself is easy to copy.'),
      parts: [{ head: 'What gets copied', text: cited('The wrapper, once everyone can build one.') }, { head: 'What does not', text: cited('The users someone already has.') }],
      open: 'Nothing here says how long the advantage lasts.',
    },
    drafts: [
      draft('p1', 'The product is not the moat', 'Is it possible to keep a margin when every product looks the same?', 'Only for whoever owns the user. Distribution decides.', ['Every wrapper gets copied. Then what?', 'The margin was never in the product.', 'Nobody tells you this: your product is the easy part.']),
      draft('p2', 'Users are what lasts', 'Most people think the product keeps the margin. The users do.', 'Once a wrapper is easy to copy, distribution decides who gets paid.', ['Copying a product takes a week. Copying its users does not.']),
    ],
    deeper: ['Who loses when every product looks the same?', 'What does it cost to buy the users instead?', 'Where does distribution stop deciding who gets paid?'], better: null,
    points: null, careful: [], warnings: [], coverage: null, connections: [], outside: [],
    pack: { items: [{ id: 'c1', kind: 'claim', picked: true, claim: prepClaim(source) }], counterpoints: [] },
  };
};

// A blog post as it is planned: titles and an outline, with nothing written yet.
const prepBlog = (source, settings) => {
  const section = (id, title, about, ids) => ({ id, title, about, words: 200, ids, body: null, tones: [], warnings: [] });
  return {
    ...prepPiece(source, settings), id: 'draft-browser-blog', format: 'blog', answer: undefined, drafts: [],
    blog: {
      titles: [{ id: 'flip', text: 'The product is easy to copy. Its users are not.' }, { id: 'hard', text: 'Every wrapper gets copied. Own the user instead.' }, { id: 'number', text: 'One thing decides who keeps the margin' }],
      title: 'The product is easy to copy. Its users are not.', argument: 'Whoever owns the user keeps the margin, however good the product is.',
      sections: [section('s1', 'A product anyone can copy', 'What happens to a margin when the product stops being special.', ['c1']), section('s2', 'Who owns the user', 'Why distribution decides it.', ['c1']), section('s3', 'What to watch next', 'How long the advantage lasts.', [])],
      checks: [{ text: 'The research says nothing on how long it lasts.', done: false }], add: [],
    },
  };
};

// A trail as Explore shows it: two questions that can be answered and one that stays open.
const EXPLORED = {
  s1: { from: null, question: 'Who keeps the margin once a product is easy to copy?', take: 'Whoever owns the user. The product itself stops being special.', head: 'What gets copied', line: 'The wrapper goes first, once everyone can build one.' },
  s2: { from: 's1', question: 'What does it cost to buy the users instead?', take: 'More than the product did.', head: 'What users cost', line: 'Distribution decides who can afford them.' },
  s3: { from: 's1', question: 'Where does distribution stop deciding who gets paid?', take: null },
};
const exploreTrail = (visited, at) => ({
  id: 'tbrowser', name: 'Who keeps the margin', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', at, web: true,
  stops: Object.entries(EXPLORED).filter(([, stop]) => !stop.from || visited.has(stop.from)).map(([id, stop]) => ({
    id, from: stop.from, question: stop.question, asked: null, passage: null, by: stop.from ? 'site' : 'mark', visited: visited.has(id), answered_at: visited.has(id) ? '2026-01-01T00:00:00Z' : null,
    take: visited.has(id) ? stop.take : null, line: visited.has(id) ? stop.take : null, claims: 1, job: at === id && !visited.has(id) ? `browser-${id}` : null,
  })),
});
const exploreAnswer = (source, id) => ({
  trail: 'tbrowser', stop: id, answered_at: '2026-01-01T00:00:00Z', model: 'browser acceptance', take: EXPLORED[id].take, line: EXPLORED[id].take, table: null, open: null, search: null, looked_up: null, found: 0,
  parts: [{ head: EXPLORED[id].head, lines: [{ text: EXPLORED[id].line, cites: [{ at: EXPLORED[id].line.length, ids: ['c1'] }], marks: [] }] }],
  items: [{ id: 'c1', kind: 'claim', picked: false, claim: prepClaim(source) }], gives: {}, checked: true, doubts: [], fixed: 0, river: false, counts: { claims: 1, sources: 1, since: null }, topics: [], more_topics: 0, names: [],
});

const tweetText = (creator, index, revised) => {
  const base = creator === 'Haseeb'
    ? 'Fee compression is not mainly an execution story. Distribution decides who keeps margins after the wrapper becomes easy to copy, so watch who owns the user relationship.'
    : 'Governance is not merely a voting problem. It is a legitimacy problem because durable coordination depends on who accepts the decision and who can credibly exit.';
  return `${base} ${revised ? 'That is the sharper version.' : `Angle ${index + 1}.`}`;
};

const blogText = (creator) => {
  const opening = `## The mechanism\n\n${creator} would start with the mechanism rather than the headline. Distribution, incentives, and credible participation determine whether a protocol can keep value after its technical wrapper becomes easier to copy.`;
  const paragraph = 'The retained evidence matters because it separates a visible market outcome from the operating constraint beneath it. That distinction keeps the argument grounded. It also prevents a single statistic from being treated as a complete explanation when the source only supports one part of the causal chain.';
  const close = '## What remains uncertain\n\nThe source does not settle the long-term outcome. A useful conclusion names the mechanism, shows the evidence, and leaves the unresolved question visible instead of manufacturing confidence.';
  return `${opening}\n\n${Array.from({ length: 5 }, () => paragraph).join('\n\n')}\n\n${close}`;
};

async function installGenerationMocks(context, source) {
  const saved = new Map();
  await context.route('**/api/workflows/draft-browser*', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    const entry = saved.get(id);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ revisions: entry ? [entry] : [] }) });
  });
  let written = '';
  const prepJob = (id, kind, status, result) => ({ id, kind, status, stage: 'Working', seconds: 1, ...(result ? { result } : {}) });
  await context.route('**/api/prep/jobs', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const input = route.request().postDataJSON();
    if (input.kind === 'write') {
      const piece = (input.settings.format === 'blog' ? prepBlog : prepPiece)(source, input.settings);
      saved.set(piece.id, { revision: 0, kind: 'prep', result: piece, input });
      written = piece.id;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(prepJob(`browser-${input.kind}`, input.kind, 'running')) });
  });
  await context.route('**/api/prep/jobs/browser-*', async (route) => {
    const kind = new URL(route.request().url()).pathname.split('browser-').at(-1);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(prepJob(`browser-${kind}`, kind, 'done', kind === 'write' ? { id: written, revision: 0 } : prepResearch(source))) });
  });
  const visited = new Set();
  let explored = 's1';
  const explore = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const going = (id) => { explored = id; return { trail: exploreTrail(visited, id), stop: id, job: visited.has(id) ? null : { id: `browser-${id}`, kind: 'answer', status: 'running', stage: 'Working', seconds: 1 } }; };
  await context.route('**/api/explore/trails', async (route) => (route.request().method() === 'POST' ? route.fulfill(explore(going('s1'))) : route.continue()));
  await context.route('**/api/explore/jobs/browser-*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('browser-').at(-1);
    visited.add(id);
    await route.fulfill(explore({ id: `browser-${id}`, kind: 'answer', status: 'done', stage: 'Working', seconds: 2, result: { trail: 'tbrowser', stop: id } }));
  });
  await context.route('**/api/explore/trails/tbrowser**', async (route) => {
    const request = route.request();
    const [, stop] = /\/stops\/(\w+)$/.exec(new URL(request.url()).pathname) ?? [];
    if (stop) return route.fulfill(explore({ answer: visited.has(stop) ? exploreAnswer(source, stop) : null }));
    if (request.method() === 'POST') return route.fulfill(explore(going(request.postDataJSON().stop)));
    if (request.method() === 'PATCH') explored = request.postDataJSON().at ?? explored;
    return route.fulfill(explore({ trail: exploreTrail(visited, explored) }));
  });
  // The bots are checked with one model: side by side, every draft would be on the page twice.
  await context.route('**/api/creator/material*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, models: { main: body.models?.main ?? null, second: null } } });
  });
  await context.route('**/api/creator', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const request = route.request().postDataJSON();
    const revised = Boolean(request.feedback);
    if (revised) revisionIncludedPriorOutput = Array.isArray(request.prior_output) && request.prior_output.length > 0 && Boolean(request.draft_id);
    const count = request.format === 'blog' ? 1 : Number(request.count || 3);
    const outputs = Array.from({ length: count }, (_, index) => ({
      angle: revised ? `Revised angle ${index + 1}` : `Angle ${index + 1}`,
      text: request.format === 'blog' ? blogText(request.creator) : tweetText(request.creator, index, revised),
      citations: [{ id: source.id, quote: 'retained evidence', inference: 'This source supplied the factual mechanism while Creator Reference memory supplied the voice.', source }],
    }));
    const result = { id: request.draft_id || `draft-browser-${request.creator}`, revision: revised ? 1 : 0, creator: request.creator, format: request.format, outputs };
    saved.set(result.id, { revision: result.revision, result, input: request });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
  });
}

async function instrument(page) {
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`${page.url()}: ${message.text()}`);
  });
  page.on('requestfailed', (request) => {
    // A request that was dropped because its page was left is not a failure.
    if (request.url().startsWith(BASE) && request.failure()?.errorText !== 'net::ERR_ABORTED') networkFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText}`);
  });
}

async function checkViewport(page, label) {
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
  check(dimensions.width <= dimensions.viewport + 1, `${label} has no horizontal overflow`, `${dimensions.width}px document in ${dimensions.viewport}px viewport`);
}

async function desktopPass(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, deviceScaleFactor: 1, colorScheme: 'light', extraHTTPHeaders: HEADERS, httpCredentials: HTTP_CREDENTIALS });
  if (SESSION_TOKEN) {
    await context.addCookies([{ name: 'crypto_session', value: SESSION_TOKEN, url: BASE, httpOnly: true, sameSite: 'Lax' }]);
  }
  if (LOGIN_USERNAME && LOGIN_PASSWORD) {
    const loginResponse = await context.request.post(`${BASE}/api/auth/login`, {
      data: { username: LOGIN_USERNAME, password: LOGIN_PASSWORD, turnstileToken: '' },
    });
    check(loginResponse.ok(), 'Acceptance session login succeeds', `${loginResponse.status()}`);
  }
  const countsResponse = await context.request.get(`${BASE}/api/sidebar`, { headers: HEADERS });
  check(countsResponse.ok(), 'Live status API responds', `${countsResponse.status()}`);
  const liveCounts = countsResponse.ok() ? await countsResponse.json() : { telegram_sync: null };
  const source = await sourceFixture(context.request);
  await installGenerationMocks(context, source);
  const page = await context.newPage();
  let countsFetches = 0;
  page.on('response', (response) => {
    if (response.url() === `${BASE}/api/sidebar`) countsFetches += 1;
  });
  await instrument(page);

  await page.goto(BASE, { waitUntil: 'networkidle' });
  const syncStatus = page.getByTestId('telegram-sync-status');
  await syncStatus.waitFor();
  const syncText = await syncStatus.innerText();
  const normalizedSyncText = syncText.toLowerCase().replace(/\s+/g, ' ');
  check(Boolean(liveCounts.telegram_sync) && normalizedSyncText.includes(`${liveCounts.telegram_sync.received} received`), 'Sidebar shows the live Telegram received count', syncText);
  check(Boolean(liveCounts.telegram_sync) && normalizedSyncText.includes(`${liveCounts.evidence_processing.ready} processed`), 'Sidebar shows evidence processing completion', syncText);
  check(Boolean(liveCounts.telegram_sync) && normalizedSyncText.includes(`${liveCounts.telegram_sync.processing + liveCounts.evidence_processing.processing} processing`), 'Sidebar shows the live Telegram processing count', syncText);
  check(Boolean(liveCounts.telegram_sync) && normalizedSyncText.includes(`${liveCounts.telegram_sync.failed + liveCounts.evidence_processing.failed} failed`), 'Sidebar shows the live Telegram failed count', syncText);
  check((await page.locator('nav a').allTextContents()).length === 6, 'Navigation contains exactly Mark’s six screens');
  check(await page.getByRole('link', { name: 'Control center', exact: true }).isVisible(), 'Control Center is a separate utility link');
  check(await page.getByRole('heading', { name: 'Topics', exact: true }).isVisible(), 'Topics opens as the home screen');
  check((await page.locator('main a[href^="/topics/"]').count()) > 0, 'Topics uses live topic records');
  check(await page.getByTestId('topics-library').isVisible(), 'Topics opens on Browse');
  const rail = page.getByRole('navigation', { name: 'Shelves and sections' });
  // Four shelves and "All sections" come before the first section.
  const firstSection = rail.getByRole('button').nth(5);
  check(await firstSection.isVisible(), 'Browse exposes the shelves and sections rail');
  await firstSection.click();
  check((await page.locator('main a[href^="/topics/"]').count()) > 0, 'Browse section filter works');
  await rail.getByRole('button', { name: /^All sections/ }).click();
  await page.locator('main a[href^="/topics/"]').first().click();
  await page.waitForURL(/\/topics\//);
  await page.getByTestId('topic-claim').first().waitFor();
  check((await page.getByTestId('topic-claim').count()) > 0, 'Topic detail shows readable claims');
  check(!(await bodyHasRawMarkdown(page.locator('main'))), 'Topic detail has no raw Markdown');
  const actualSourceTypes = await page.getByTestId('topic-layout').locator('aside > div').last().locator('button').allTextContents();
  check(actualSourceTypes.length > 0 && actualSourceTypes.every(label => !/\s0$/.test(label.trim())), 'Topic source filters reflect the retained source types');
  check(!(await page.locator('main').innerText()).includes('Actively contested'), 'Topic categories do not imply a disagreement');
  const sourceFilter = page.getByTestId('topic-layout').locator('aside > div').first().locator('button').nth(1);
  if (await sourceFilter.count()) {
    await sourceFilter.click();
    await page.getByRole('button', { name: 'clear filters' }).waitFor();
    check(await page.getByRole('button', { name: 'clear filters' }).isVisible(), 'Topic filters expose a clear state');
    await page.getByRole('button', { name: 'clear filters' }).click();
  }
  await page.screenshot({ path: join(OUT, '01-topic-detail.png'), fullPage: true });
  await checkViewport(page, 'Topic detail desktop');

  await page.getByRole('link', { name: /Timeline/ }).click();
  await page.waitForURL(/\/timeline$/);
  await page.getByRole('heading', { name: 'Timeline', exact: true }).waitFor();
  check(await page.getByRole('heading', { name: 'Timeline', exact: true }).isVisible(), 'Timeline screen opens');
  check((await page.getByTestId('timeline-year').count()) > 0, 'Timeline exposes historic year controls');
  const selectedYear = page.locator('[data-testid="timeline-year"][aria-selected="true"]');
  const activeYearColor = (await selectedYear.count())
    ? selectedYear.getByTestId('timeline-year-segment').first()
    : page.getByTestId('timeline-year-segment').first();
  check(await activeYearColor.isVisible(), 'Timeline year bars contain clickable category colors');
  await activeYearColor.click();
  check((await page.locator('[data-testid="timeline-category"][aria-pressed="true"]').count()) === 1, 'Clicking a year color filters its category');
  check((await page.getByRole('button', { name: 'All Signals', exact: true }).getAttribute('aria-pressed')) === 'false', 'Year color filter leaves the all-signals state');
  await page.getByRole('button', { name: 'All Signals', exact: true }).click();
  check((await page.getByTestId('timeline-month').count()) === 12, 'Timeline density strip covers all twelve months');
  const densityColor = page.getByTestId('timeline-month-segment').first();
  check(await densityColor.isVisible(), 'Timeline month bars contain clickable category colors');
  await densityColor.click();
  check((await page.locator('[data-testid="timeline-category"][aria-pressed="true"]').count()) === 1, 'Clicking a month color filters its category');
  const firstEvent = page.getByTestId('timeline-event').first();
  check(await firstEvent.isVisible(), 'Timeline category filter retains relevant events');
  const dossierResponse = page.waitForResponse(response => /\/api\/timeline\/[^/]+\/dossier$/.test(new URL(response.url()).pathname));
  await firstEvent.click();
  const dossierData = await (await dossierResponse).json();
  await page.getByTestId('timeline-dossier').waitFor();
  await page.getByTestId('timeline-dossier-sources').waitFor();
  check(await page.getByTestId('timeline-dossier').isVisible(), 'Timeline event opens Mark’s full evidence dossier');
  check(await page.getByTestId('timeline-dossier').getByText('Mentions', { exact: true }).isVisible(), 'Timeline dossier shows mention volume');
  check(await page.getByTestId('timeline-dossier-reactions').isVisible() === Boolean(dossierData.reactions?.length), 'Timeline shows related claims only when distinct supporting records exist');
  check(await page.getByTestId('timeline-dossier-sources').isVisible(), 'Timeline dossier exposes supporting sources');
  check((await page.getByTestId('timeline-dossier-source').count()) > 0, 'Timeline dossier contains real source cards');
  check(await page.getByText('What to watch', { exact: true }).isVisible() === Boolean(dossierData.watch?.length), 'Timeline shows watch points only when retained evidence supports them');
  const timelineData = await (await page.request.get(`${BASE}/api/timeline`, { headers: HEADERS })).json();
  const selectedYearValue = await page.locator('[data-testid="timeline-year"][aria-selected="true"]').getAttribute('data-year');
  const selectedYearText = await page.locator('[data-testid="timeline-year"][aria-selected="true"]').innerText();
  const selectedYearNumber = selectedYearValue || selectedYearText.match(/\b(?:19|20)\d{2}\b/)?.[0];
  const hasNext = timelineData.pins.some(pin => pin.sort_key.startsWith(selectedYearNumber) && pin.primary_category === dossierData.event.category && pin.event_id !== dossierData.event.id);
  check(await page.getByTestId('timeline-dossier-footer').getByRole('button').isVisible() === hasNext, 'Timeline next-signal navigation requires another event in the category');
  check(!(await bodyHasRawMarkdown(page.getByTestId('timeline-dossier'))), 'Timeline evidence dossier has no raw Markdown');
  await page.screenshot({ path: join(OUT, '02-timeline-event.png'), fullPage: false });
  await page.getByRole('button', { name: 'Close event details' }).click();
  await checkViewport(page, 'Timeline desktop');

  await page.getByRole('link', { name: /Explore/ }).click();
  await page.getByTestId('explore-start').waitFor();
  check((await page.getByTestId('explore-start').innerText()).includes('cents'), 'Explore says what a question costs before it is asked');
  await page.getByRole('textbox', { name: 'Your question' }).fill(EXPLORED.s1.question);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByTestId('explore-answer').waitFor();
  const exploreHeading = () => page.locator('.explore-main h1').innerText();
  check((await page.getByTestId('explore-take').innerText()) === EXPLORED.s1.take, 'Explore answers the question first');
  await page.locator('.explore-cite').first().click();
  check((await page.getByTestId('explore-evidence').innerText()).includes('Distribution decides who keeps the margin'), 'A number in the answer shows the claim behind it');
  check((await page.getByTestId('explore-onward').locator('.explore-door').count()) === 2, 'Explore proposes questions to go on with');
  await page.getByTestId('explore-onward').getByRole('button', { name: new RegExp(`^${EXPLORED.s2.question.replace('?', '')}`) }).click();
  await page.waitForFunction((question) => document.querySelector('.explore-main h1')?.textContent === question && document.querySelector('[data-testid="explore-answer"]'), EXPLORED.s2.question);
  check((await page.getByTestId('explore-path').innerText()).includes(EXPLORED.s1.take), 'A question on the trail says how one got there');
  check((await page.getByTestId('explore-tree').locator('.explore-stop .is-seen').count()) === 2, 'The trail beside the answer shows what was visited');
  check((await page.getByTestId('explore-fork').innerText()).includes(EXPLORED.s1.question), 'At the end of a path Explore leads back to what is still open');
  check(!(await bodyHasRawMarkdown(page.locator('main'))), 'Explore has no raw Markdown');
  await page.screenshot({ path: join(OUT, '02-explore.png'), fullPage: false });
  await checkViewport(page, 'Explore desktop');
  await page.goBack();
  await page.waitForFunction((question) => document.querySelector('.explore-main h1')?.textContent === question, EXPLORED.s1.question);
  check((await exploreHeading()) === EXPLORED.s1.question, 'The back button goes back along the trail');
  await page.getByRole('link', { name: 'See the whole trail' }).click();
  await page.getByTestId('explore-map').waitFor();
  check((await page.locator('.explore-node').count()) === 3 && (await page.locator('.explore-story label').count()) === 2, 'The whole trail is on one page, with one line from each answer');
  await page.screenshot({ path: join(OUT, '02-explore-map.png'), fullPage: false });
  await checkViewport(page, 'Explore trail desktop');

  await page.getByRole('link', { name: /Prep/ }).click();
  const prepAction = page.getByRole('button', { name: 'Answer it and write two posts' });
  await prepAction.waitFor();
  check(await prepAction.isVisible(), 'Prep exposes its primary generation action');
  await page.locator('#prep-question').fill('How does distribution shape value capture in lending protocols?');
  await page.locator('#prep-question').blur();
  await page.getByTestId('prep-connections').waitFor();
  check((await page.getByTestId('prep-connections').locator('input:checked').count()) === 1, 'Prep looks for claims by itself and ticks the strongest');
  check((await page.getByTestId('prep-setup').getByText(/openers to test|make the question harder/i).count()) === 0, 'Prep asks for no openers and no harder question; it proposes them with the result');
  await prepAction.click();
  await page.getByTestId('prep-drafts').waitFor();
  check((await page.getByTestId('prep-answer').innerText()).includes('Whoever owns the user keeps the margin'), 'Prep answers the question first');
  check((await page.getByTestId('prep-answer').boundingBox()).y < (await page.getByTestId('prep-draft').first().boundingBox()).y, 'The answer stands above the posts');
  check((await page.getByTestId('prep-draft').count()) === 2, 'Prep builds two posts on the answer');
  check((await page.getByTestId('prep-openings').first().getByRole('button').count()) === 3, 'A post comes with other first lines to swap in');
  check((await page.getByTestId('prep-deeper').getByRole('button').count()) === 3, 'Prep proposes harder questions to go on with');
  check((await page.getByTestId('prep-draft').first().locator('.prep-cite').count()) === 1, 'Prep drafts carry their citations');
  check((await page.getByTestId('prep-sources').innerText()).includes('Distribution decides who keeps the margin'), 'Prep exposes exact sources');
  check(await page.getByTestId('prep-check').isVisible(), 'Prep says what was checked');
  check(!(await bodyHasRawMarkdown(page.locator('main'))), 'Prep has no raw Markdown');
  await page.screenshot({ path: join(OUT, '03-prep-drafts.png'), fullPage: false });
  await checkViewport(page, 'Prep desktop');

  await page.getByRole('link', { name: 'Write', exact: true }).click();
  await page.getByRole('button', { name: 'Blog post' }).click();
  await page.getByTestId('prep-connections').waitFor();
  await page.getByRole('button', { name: 'Write the titles and the outline' }).click();
  await page.getByTestId('prep-blog').waitFor();
  check((await page.getByTestId('prep-outline-row').count()) === 3, 'A blog post starts with its outline');
  check((await page.getByTestId('prep-blog').locator('input[type=radio]').count()) >= 3, 'A blog post offers three titles');
  check((await page.getByTestId('prep-argument').innerText()).includes('Whoever owns the user keeps the margin'), 'A blog post says what it argues');
  check(await page.getByRole('button', { name: 'Write section 1' }).isVisible(), 'A blog post is written section by section');
  check(!(await bodyHasRawMarkdown(page.locator('main'))), 'The blog outline has no raw Markdown');
  await page.screenshot({ path: join(OUT, '03-prep-blog.png'), fullPage: false });
  await checkViewport(page, 'Blog outline desktop');

  await page.getByRole('link', { name: /Drafts and planning/ }).click();
  await page.getByTestId('prep-plan').waitFor();
  check((await page.locator('.plan-days [data-day]').count()) === 7, 'The plan shows the seven days of a week');
  // Ticking an idea is kept in this browser only, and nothing is written before the button is pressed.
  const ideas = page.getByTestId('plan-ideas');
  await ideas.getByTestId('plan-idea').first().waitFor();
  const firstIdea = ideas.getByTestId('plan-idea').first();
  const ideaTitle = await firstIdea.locator('label').innerText();
  await firstIdea.getByRole('checkbox').check();
  check((await ideas.innerText()).includes('1 of 5 picked'), 'The plan counts the ideas that are picked');
  const others = async () => (await ideas.getByTestId('plan-idea').locator('label').allInnerTexts()).slice(1).join();
  const before = await others();
  const suggest = ideas.getByRole('button', { name: /^Suggest \d+ others?$/ });
  if (await suggest.isVisible()) {
    await suggest.click();
    check((await firstIdea.locator('label').innerText()) === ideaTitle && await firstIdea.getByRole('checkbox').isChecked() && (await others()) !== before, 'New suggestions leave a picked idea where it is');
  }
  await firstIdea.getByRole('checkbox').uncheck();
  check((await page.getByTestId('prep-plan').innerText()).includes('Nothing posts on its own'), 'The plan says that nothing posts on its own');
  await page.screenshot({ path: join(OUT, '03-prep-plan.png'), fullPage: false });
  await checkViewport(page, 'Drafts and planning desktop');

  await page.getByRole('link', { name: /Haseeb bot/ }).click();
  await page.locator('.creator-prompt').fill('Why protocol distribution matters more than execution speed');
  await page.getByRole('button', { name: 'Generate' }).click();
  await page.getByTestId('creator-draft').first().waitFor();
  check((await page.getByTestId('creator-draft').count()) === 3, 'Haseeb bot returns exactly three requested tweets');
  const haseebTweetLengths = await page.getByTestId('creator-tweet').evaluateAll((nodes) => nodes.map((node) => (node.textContent || '').trim().length));
  check(haseebTweetLengths.every((length) => length >= 140 && length <= 220), 'Haseeb tweets use a realistic short-post length', haseebTweetLengths.join(', '));
  check((await page.getByRole('button', { name: 'Copy' }).count()) === 3, 'Haseeb outputs are individually copyable');
  check(!(await bodyHasRawMarkdown(page.locator('.creator-output'))), 'Haseeb output has no raw Markdown');
  check((await page.getByTestId('creator-citation').count()) === 3, 'Haseeb outputs include source evidence and inference');
  await page.getByTestId('creator-feedback').locator('textarea').fill('Make the opening sharper and keep the mechanism.');
  await page.getByRole('button', { name: 'Revise' }).click();
  await page.getByText('Revised angle 1', { exact: true }).waitFor();
  check(revisionIncludedPriorOutput, 'Creator revision preserves and sends the previous draft');
  await page.screenshot({ path: join(OUT, '04-haseeb-revised.png'), fullPage: true });
  await page.getByRole('button', { name: 'blog post' }).click();
  check((await page.getByTestId('creator-draft').count()) === 0, 'Changing creator format clears incompatible prior output');
  await checkViewport(page, 'Haseeb desktop');

  await page.getByRole('link', { name: /Tarun bot/ }).click();
  await page.getByRole('button', { name: 'blog post' }).click();
  await page.getByRole('button', { name: 'short' }).click();
  await page.locator('.creator-prompt').fill('Why token governance is a legitimacy problem');
  check(await page.getByRole('button', { name: 'Generate' }).isEnabled(), 'Tarun controls keep the entered prompt');
  await page.getByRole('button', { name: 'Generate' }).click();
  await page.getByTestId('creator-draft').first().waitFor();
  check((await page.getByTestId('creator-draft').count()) === 1, 'Tarun blog mode returns exactly one draft');
  check((await page.getByTestId('creator-draft').locator('h2, h3').count()) > 0, 'Tarun blog Markdown renders as headings');
  const tarunBlogWords = await page.getByTestId('creator-draft').first().innerText().then((text) => text.trim().split(/\s+/).filter(Boolean).length);
  check(tarunBlogWords >= 250 && tarunBlogWords <= 350, 'Tarun short blog uses the requested length', `${tarunBlogWords} words`);
  check(!(await bodyHasRawMarkdown(page.locator('.creator-output'))), 'Tarun blog shows rendered text without Markdown artifacts');
  check((await page.getByTestId('creator-citation').count()) === 1, 'Tarun output includes source evidence and inference');
  await page.screenshot({ path: join(OUT, '05-tarun-blog.png'), fullPage: true });
  await checkViewport(page, 'Tarun desktop');

  await page.getByRole('link', { name: 'Control center', exact: true }).click();
  await page.getByRole('heading', { name: 'Control center', exact: true }).waitFor();
  check((await page.getByTestId('control-center').locator('aside button').count()) === 8, 'Control Center covers all six pages, the analysis pages, and the tones and goals of Prep');
  check(await page.getByLabel('Page instructions').isVisible(), 'Control Center exposes the active Topics instruction');
  check(await page.getByText('Fixed evidence contract', { exact: true }).isVisible(), 'Control Center keeps evidence safeguards visible');
  await page.getByTestId('control-center').locator('aside button').filter({ hasText: 'Timeline' }).click();
  check((await page.getByLabel('Page instructions').inputValue()).length > 100, 'Control Center shows what the Timeline takes from a source');
  await page.getByTestId('control-center').locator('aside button').filter({ hasText: 'Prep tones and goals' }).click();
  check(/^Spicy: /m.test(await page.getByLabel('Page instructions').inputValue()), 'Control Center switches between page instructions');
  check(!(await bodyHasRawMarkdown(page.locator('main'))), 'Control Center has no raw Markdown');
  await page.screenshot({ path: join(OUT, '06-control-center.png'), fullPage: true });
  await checkViewport(page, 'Control Center desktop');

  const theme = page.getByRole('button', { name: 'Dark mode' });
  check(await theme.isVisible(), 'Dark mode control is available');
  await theme.click();
  check(await page.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'Dark mode applies to the approved design');
  await page.waitForTimeout(300);
  const darkDraft = await page.getByTestId('control-center').evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      foreground: style.color,
      cardToken: style.getPropertyValue('--card').trim(),
      foregroundToken: style.getPropertyValue('--foreground').trim(),
    };
  });
  check(darkDraft.background === 'rgb(22, 26, 23)', 'Control Center inherits the dark surface', JSON.stringify(darkDraft));
  check(darkDraft.foreground === 'rgb(220, 227, 221)', 'Control Center retains readable dark-mode text', JSON.stringify(darkDraft));
  // It asks again every five seconds, which can be longer than the pages above took.
  if (countsFetches < 2) await page.waitForResponse(`${BASE}/api/sidebar`, { timeout: 12_000 }).catch(() => undefined);
  check(countsFetches >= 2, 'Telegram status refreshes automatically while the page is visible', `${countsFetches} live reads`);
  await page.screenshot({ path: join(OUT, '07-dark-mode.png'), fullPage: false });

  await context.close();
}

async function mobilePass(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, colorScheme: 'light', extraHTTPHeaders: HEADERS, httpCredentials: HTTP_CREDENTIALS });
  if (SESSION_TOKEN) {
    await context.addCookies([{ name: 'crypto_session', value: SESSION_TOKEN, url: BASE, httpOnly: true, sameSite: 'Lax' }]);
  }
  if (LOGIN_USERNAME && LOGIN_PASSWORD) {
    const loginResponse = await context.request.post(`${BASE}/api/auth/login`, {
      data: { username: LOGIN_USERNAME, password: LOGIN_PASSWORD, turnstileToken: '' },
    });
    check(loginResponse.ok(), 'Mobile acceptance session login succeeds', `${loginResponse.status()}`);
  }
  const source = await sourceFixture(context.request);
  await installGenerationMocks(context, source);
  const page = await context.newPage();
  await instrument(page);
  const routes = [
    ['/', 'Topics'],
    ['/explore', 'What do you want to understand?'],
    ['/explore/tbrowser?stop=s1', EXPLORED.s1.question],
    ['/timeline', 'Timeline'],
    ['/prep', 'Prep'],
    ['/prep/plan', 'Drafts and planning'],
    ['/haseeb', 'Haseeb bot'],
    ['/tarun', 'Tarun bot'],
    ['/control-center', 'Control center'],
    ['/sources', 'Sources and imports'],
    ['/saved', 'Saved work'],
  ];
  for (const [path, heading] of routes) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
    check(await page.getByRole('heading', { name: heading, exact: true }).isVisible(), `${heading} opens on mobile`);
    await checkViewport(page, `${heading} mobile`);
  }
  await page.goto(`${BASE}/timeline`, { waitUntil: 'networkidle' });
  await page.getByTestId('timeline-event').first().click();
  await page.getByTestId('timeline-dossier').waitFor();
  check(await page.getByTestId('timeline-dossier').isVisible(), 'Timeline dossier opens as a mobile sheet');
  check(!(await bodyHasRawMarkdown(page.getByTestId('timeline-dossier'))), 'Mobile Timeline dossier has no raw Markdown');
  await page.screenshot({ path: join(OUT, '08-mobile-timeline.png'), fullPage: false });
  await context.close();
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  await desktopPass(browser);
  await mobilePass(browser);
} finally {
  await browser.close();
}

check(networkFailures.length === 0, 'No first-party browser requests fail', networkFailures.join('; '));
check(consoleErrors.length === 0, 'No browser console errors occur', consoleErrors.join('; '));
const report = { base: BASE, checkedAt: new Date().toISOString(), checks, failures, networkFailures, consoleErrors };
writeFileSync(join(OUT, 'acceptance.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`${checks.filter((item) => item.passed).length}/${checks.length} checks passed`);
for (const item of checks) console.log(`${item.passed ? 'PASS' : 'FAIL'} ${item.label}${item.detail ? ` (${item.detail})` : ''}`);
if (failures.length) process.exitCode = 1;
