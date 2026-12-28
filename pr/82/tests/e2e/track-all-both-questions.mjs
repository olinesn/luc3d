/**
 * track-all-both-questions.mjs — Track All on a session that has BOTH identities
 * changed by hand and behavior labels asks two questions, one after the other:
 * first "Replace this session's identities?" (pose/hand-identities.js,
 * ui/replace-identities-modal.js), then the behavior-label question
 * (ui/behavior-confirm.js `confirmRetrackWithBehaviorLabels`). Each has its own
 * test (track-all-asks-first.mjs, behavior-labelling.mjs); this one covers the
 * two in a row, on two synthetic animals in three calibrated views:
 *   1. the Track button shows the identities question alone;
 *   2. Stop there: the behavior question never opens, nothing changed;
 *   3. Replace and track all: the behavior question opens, nothing replaced yet;
 *      Cancel there leaves identities and bouts as they were, and the next press
 *      starts again from the identities question;
 *   4. yes to both: tracking runs and the tracker's identities are back;
 *   5. the next press has nothing changed by hand, so it asks only about the labels.
 *
 * Run: node tests/e2e/track-all-both-questions.mjs
 */
import { startServer, launchBrowser, repoRoot } from './lib/harness.mjs';
import { answerTrackSetup } from './fixtures/track-setup.js';

const server = await startServer(repoRoot);
let fails = 0;
const check = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const J = JSON.stringify;
const REPLACE = '.replace-identities-modal';
const BEHAVIOR = '#behaviorRetrackConfirm';
const N = 60;

let browser;
try {
    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    page.setDefaultTimeout(20000);
    const errs = [];
    page.on('pageerror', e => errs.push(String(e).slice(0, 300)));
    await answerTrackSetup(page, 2);
    await page.goto(`http://localhost:${server.port}/index.html`);
    await page.waitForFunction(() => window.__lucid && window.__lucid.state && window.SleapIO, null, { timeout: 30000 });

    await page.evaluate(async (N) => {
        const pd = await import('/pose/pose-data.js');
        const AS = await import('/ui/app-state.js');
        const sp = await import('/ui/sessions-panes.js');
        const OFF = [[0, 0, 0], [2, 1, 0], [-2, 1, 0], [0, -2, 1], [1.5, 0, -1.5], [-1.5, 0, 1.5]];
        const cam = (n, r, t) => new pd.Camera(n, [[600, 0, 320], [0, 600, 240], [0, 0, 1]], [0, 0, 0, 0, 0], r, t, [640, 480]);
        const CAMS = [cam('c0', [0, 0, 0], [0, 0, 0]), cam('c1', [0, 0.35, 0], [-12, 0, 3]), cam('c2', [0.35, 0, 0], [0, -12, 3])];
        const s = new pd.Session(CAMS, new pd.Skeleton('sk', OFF.map((_, i) => 'n' + i), [[0, 1], [0, 2]]), ['track_0', 'track_1'], 'S');
        for (let f = 0; f < N; f++) {
            const fg = new pd.FrameGroup(f);
            [[-7, 0, 48], [7, 0, 48]].forEach((c, a) => CAMS.forEach(C => fg.addInstance(C.name, new pd.Instance(
                OFF.map(o => C.project([c[0] + 0.05 * f * (a ? -1 : 1) + o[0], c[1] + o[1] + 0.3 * Math.sin(f / 5 + a), c[2] + o[2]])), a, 'predicted', 1))));
            s.addFrameGroup(fg);
        }
        AS.state.sessions = [s];
        AS.state.activeSessionIdx = 0;
        AS.state.session = s;
        AS.state.totalFrames = N;
        AS.state.currentFrame = 0;
        AS.state.fps = 30;
        AS.state.triangulationResults = new Map();
        AS.state.views = CAMS.map(c => ({ name: c.name, videoWidth: 640, videoHeight: 480, canvas: null }));
        AS.state.videoFiles = CAMS.map(c => ({ name: c.name, assignedCamera: c.name }));
        sp.populateViewStrip();
        AS.paneManager.addAllViewsAsGrid();
        if (AS.timeline) { AS.timeline.setTotalFrames(N); AS.timeline.setData(s); }
        // Which identity each animal carries, frame by frame (left animal first, by its place in c1).
        window.__ids = () => {
            const s = window.__lucid.state.session, runs = [];
            const nm = id => (s.getIdentity(id) || { name: '-' }).name;
            for (let f = 0; f < N; f++) {
                const gs = (s.instanceGroups.get(f) || []).filter(g => g.getInstance('c1'))
                    .sort((a, b) => a.getInstance('c1').getX(0) - b.getInstance('c1').getX(0));
                const k = gs.map(g => nm(g.identityId)).join('|'), last = runs[runs.length - 1];
                if (last && last.k === k) last.to = f; else runs.push({ k, from: f, to: f });
            }
            return s.identities.map(i => i.name).join(',') + '  ' + runs.map(r => r.from + '-' + r.to + ' ' + r.k).join('; ');
        };
    }, N);
    await page.waitForFunction(() => window.__lucid.state.views.every(v => !!v.overlayCanvas), null, { timeout: 30000 });

    const ids = () => page.evaluate(() => window.__ids());
    const isTrackers = (t) => new RegExp(`^id_0,id_1  0-${N - 1} (id_0\\|id_1|id_1\\|id_0)$`).test(t);
    const bouts = () => page.evaluate(async () => {
        const L = await import('/pose/behavior-labels.js');
        return JSON.stringify(L.listBouts(window.__lucid.state.session).map(b => [b.animal, b.start, b.end]));
    });
    const open = (sel) => page.$(sel).then(e => !!e);
    /** What pressing the Track button led to: a question, or a finished run (its summary closed). */
    const outcome = async () => {
        await page.waitForSelector(`${REPLACE}, ${BEHAVIOR}, #trackSummaryClose`, { timeout: 30000 });
        if (await open(REPLACE)) return 'identities';
        if (await open(BEHAVIOR)) return 'behavior';
        await page.click('#trackSummaryClose');
        return 'ran';
    };
    const press = async () => { await page.click('#tbTrackAll'); return outcome(); };

    console.log('0. a tracked session, one bout labelled, two identities swapped by hand');
    await page.evaluate(async () => (await import('/pose/tracker.js')).trackAll());
    await page.click('#trackSummaryClose');
    check(isTrackers(await ids()), 'precondition: the tracker gave each animal one identity: ' + await ids());
    await page.evaluate(async (N) => {
        const eth = await import('/pose/behavior-ethogram.js');
        const L = await import('/pose/behavior-labels.js');
        const s = window.__lucid.state.session;
        const b = eth.addBehavior({ name: 'rear', key: 'r' }).behavior;
        L.labelRange(s, b.id, 'id_0', '', 5, 20, true);
        s.swapIdentitiesInRange(30, N - 1, s.identities[0].id, s.identities[1].id);
    }, N);
    const swapped = await ids(), boutsNow = await bouts();
    check(/; 30-59 /.test(swapped) && !isTrackers(swapped), 'precondition: the two are swapped from frame 31 on: ' + swapped);
    check(boutsNow === J([['id_0', 5, 20]]), 'precondition: one bout on id_0: ' + boutsNow);

    console.log('1. the Track button asks about the identities first, alone');
    check(await press() === 'identities', 'the identities question opens');
    check(!await open(BEHAVIOR), 'the behavior question is not open under it');

    console.log('2. Stop: the second question never opens');
    await page.click('#replaceIdentitiesStop');
    await page.waitForTimeout(300);
    check(!await open(REPLACE) && !await open(BEHAVIOR), 'both are closed');
    check(await ids() === swapped && await bouts() === boutsNow, 'identities and bouts are as they were');

    console.log('3. Replace and track all: the behavior question follows; Cancel there changes nothing');
    await press();
    await page.click('#replaceIdentitiesGo');
    await page.waitForSelector(BEHAVIOR, { timeout: 10000 });
    check(!await open(REPLACE), 'the identities question has closed');
    check(/Behavior bouts in this session/.test(await page.textContent(BEHAVIOR)), 'the behavior question shows its counts');
    check(await ids() === swapped, 'nothing is replaced while it waits');
    await page.click(BEHAVIOR + ' .modal-actions button:not(.primary)');
    await page.waitForTimeout(300);
    check(!await open(BEHAVIOR) && !await open('#trackSummaryClose'), 'Cancel: closed, and no run');
    check(await ids() === swapped && await bouts() === boutsNow, 'the swap and the bout are still there');
    check(await press() === 'identities', 'the next press starts again from the identities question');

    console.log('4. yes to both: tracking runs');
    await page.click('#replaceIdentitiesGo');
    await page.waitForSelector(BEHAVIOR, { timeout: 10000 });
    await page.click(BEHAVIOR + ' button[data-confirm="1"]');
    check(await outcome() === 'ran', 'Track All ran');
    check(isTrackers(await ids()), 'the tracker\'s identities are back: ' + await ids());
    check(await bouts() === boutsNow, 'the bout keeps its identity name: ' + await bouts());

    console.log('5. nothing changed by hand any more: only the behavior question');
    check(await press() === 'behavior', 'the next press asks about the labels only');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    check(!await open(BEHAVIOR) && isTrackers(await ids()), 'Esc cancels it');

    check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
} catch (e) {
    console.log('  ✗ ' + (e && e.stack || e)); fails++;
} finally {
    if (browser) await browser.close();
    server.kill();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
