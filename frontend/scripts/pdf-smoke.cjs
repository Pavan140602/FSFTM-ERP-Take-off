#!/usr/bin/env node
// OE-DELIVERY: 2026-11-27-fsftm-pdf
/**
 * PDF Measurements smoke test - run after every change.
 *
 * Opens the real viewer workspace in Chrome (pdf-workspace-harness.html on
 * the dev server), with a mocked API serving three generated PDFs of
 * different sizes and page counts, and walks through the everyday actions:
 * draw, label move cursor and rotation, delete, split / nested split / "too
 * small", one-click pane switching, Split H inside a pane, Sync (never
 * splits), a different PDF in a pane drawn on with the one tool strip,
 * copy / paste across PDFs, dragging a tab between panes, and overlay of a
 * different-size PDF page for page. Every check prints PASS or FAIL; the exit
 * code is the number of failures.
 *
 *   npm run dev            (in another terminal: http://localhost:5173)
 *   npm run test:pdf-smoke [-- --headed] [-- --shots <folder>]
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');

const BASE = process.env.PDF_SMOKE_URL || 'http://localhost:5173';
const HEADED = process.argv.includes('--headed');
const shotsAt = process.argv.indexOf('--shots');
const SHOTS = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
const ID = (n) => `aaaaaaaa-0000-0000-0000-00000000000${n}`;

/** A drawing-like PDF: a frame, a title, grid lines, per-page number. */
async function makePdf(pages, w, h, title) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([w, h]);
    p.drawRectangle({ x: 20, y: 20, width: w - 40, height: h - 40, borderColor: rgb(0, 0, 0), borderWidth: 2 });
    p.drawText(`${title} - page ${i}`, { x: 40, y: h - 60, size: 24, font });
    for (let x = 60; x < w - 60; x += 72) p.drawLine({ start: { x, y: 60 }, end: { x, y: h - 90 }, thickness: 0.8 });
    p.drawLine({ start: { x: 60, y: h / 2 }, end: { x: w - 60, y: h / 2 }, thickness: 1.5 });
  }
  return Buffer.from(await doc.save());
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

(async () => {
  const PDF = {
    1: await makePdf(1, 1224, 792, 'Set A'), // 17 x 11 in, 1 page
    2: await makePdf(3, 2592, 1728, 'Set B'), // 36 x 24 in, 3 pages
    3: await makePdf(2, 1224, 792, 'Set C'), // 17 x 11 in, 2 pages
  };
  const browser = await chromium.launch({ channel: 'chrome', headless: !HEADED });
  const page = await browser.newPage({ viewport: { width: 1900, height: 1000 } });
  const posted = [];
  const studio = { s: null, msgs: [], created: null };
  const json = (r, body) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/**', (r) => {
    const url = r.request().url();
    const m = url.match(/documents\/aaaaaaaa-0000-0000-0000-00000000000(\d)\/download/);
    if (m) return r.fulfill({ status: 200, contentType: 'application/pdf', body: PDF[m[1]] });
    // Team panel: someone else at work, the people list, comments.
    if (/\/takeoff\/presence\//.test(url)) {
      return json(r, { active: [{ user_id: 'u-ana', name: 'Ana Lead', email: 'ana@example.com', document_id: ID(2), document_name: 'Set B.pdf', project_id: '', page: 2, seconds_ago: 5 }, { user_id: 'u-ben', name: 'Ben Field', email: 'ben@example.com', document_id: ID(1), document_name: 'Set A.pdf', project_id: '', page: 1, seconds_ago: 3 }, { user_id: 'u-me', name: 'Me', email: 'me@example.com', document_id: ID(1), document_name: 'Set A.pdf', project_id: '', page: 1, seconds_ago: 0 }], me: 'u-me' });
    }
    // Studio sessions (a tiny in-memory server).
    const st = url.match(/\/takeoff\/studio\/sessions\/(.*)$/);
    if (st) {
      const rest = st[1].split('?')[0];
      const method = r.request().method();
      if (rest === '' && method === 'GET') return json(r, { sessions: studio.s ? [{ id: 's1', name: studio.s.name, code: studio.s.code, status: studio.s.status, role: 'host', my_status: 'joined', created_at: new Date().toISOString() }] : [] });
      if (rest === '' && method === 'POST') {
        const b = r.request().postDataJSON();
        studio.created = b;
        studio.s = {
          id: 's1', name: b.name, code: '123-456-789', status: 'active', open_join: !!b.open_join, created_at: new Date().toISOString(), finished_at: null,
          me: { attendee_id: 'a1', role: 'host', status: 'joined' },
          documents: b.document_ids.map((id) => ({ id, name: `Set ${'?ABC'[Number(id.slice(-1))]}.pdf`, project_id: 'p1', project_name: 'QA project', folder: '' })),
          project_id: 'p1', project_name: 'QA project', folders: [],
          attendees: [
            { id: 'a1', user_id: 'u-me', name: 'Me', email: 'me@example.com', role: 'host', status: 'joined', online: true, document_id: ID(1), page: 1 },
            ...b.invite.map((e, i) => ({ id: `a${i + 2}`, user_id: 'u-ben', name: 'Ben Field', email: e, role: 'attendee', status: 'joined', online: true, document_id: ID(1), page: 3 })),
          ],
        };
        return json(r, { ...studio.s, invites: b.invite.map((e) => ({ email: e, status: 'invited' })) });
      }
      if (rest === 's1/' && method === 'GET') return json(r, studio.s);
      if (rest === 's1/folders/' && method === 'POST') {
        studio.s = { ...studio.s, folders: [...(studio.s.folders || []), r.request().postDataJSON().path] };
        return json(r, studio.s);
      }
      if (rest === 's1/documents/' && method === 'POST') {
        const b = r.request().postDataJSON();
        studio.addedTo = b.folder;
        studio.s = { ...studio.s, documents: [...studio.s.documents, ...b.document_ids.map((id) => ({ id, name: 'Upload me.pdf', pages: 1, project_id: 'p1', project_name: 'QA project', folder: b.folder }))] };
        return json(r, studio.s);
      }
      if (rest === 's1/messages/') {
        if (method === 'POST') studio.msgs.push({ id: `m${studio.msgs.length}`, user_id: 'u-me', name: 'Me', text: r.request().postDataJSON().text, at: new Date().toISOString() });
        return json(r, { messages: studio.msgs });
      }
      if (rest === 's1/report/') return json(r, { total: 2, people: [{ user_id: 'u-ben', name: 'Ben Field', email: 'ben@example.com', count: 2, by_type: { distance: 2 } }], documents: [] });
      if (rest === 's1/finish/') {
        studio.s = { ...studio.s, status: 'finished', finished_at: new Date().toISOString() };
        return json(r, { ...studio.s, report: { total: 2, people: [], documents: [] } });
      }
    }
    if (/\/takeoff\/documents\/upload\//.test(url)) {
      studio.uploaded = (studio.uploaded || 0) + 1;
      return json(r, { id: 'up-1', filename: 'Upload me.pdf', pages: 1, size_bytes: 1 });
    }
    if (/\/takeoff\/people\//.test(url)) {
      return json(r, { people: [{ id: 'u-ana', name: 'Ana Lead', email: 'ana@example.com' }, { id: 'u-ben', name: 'Ben Field', email: 'ben@example.com' }] });
    }
    if (/\/collaboration\/comments\//.test(url)) {
      if (r.request().method() === 'POST') {
        const body = r.request().postDataJSON();
        posted.push(body);
        return json(r, { id: 'c1', author_id: 'u-me', text: body.text, created_at: new Date().toISOString(), mentions: [] });
      }
      return json(r, { items: posted.map((b, i) => ({ id: `c${i}`, author_id: 'u-me', text: b.text, created_at: new Date().toISOString(), replies: [] })), total: posted.length });
    }
    return r.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"smoke"}' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `smoke_${name}.png`) }); };
  const S = (key) => page.evaluate((k) => window.__getShared(k), key);
  const marks = async (n) => ((await S(`doc.meas.${ID(n)}`)) || []);
  const focus = async () => ((await S('ws.focus')) || '').replace(/^aaaaaaaa-0000-0000-0000-00000000000/, '');
  const cursorAt = (x, y) => page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [x, y]);
  const box = async (sel) => page.locator(sel).first().boundingBox();
  /** The part of a drawing's canvas you can actually see (a zoomed sheet
   *  is bigger than its pane). */
  const visibleCanvas = async (hostSel) => {
    const c = await box(`${hostSel} canvas.absolute.left-0`);
    const h = await box(`${hostSel} [data-viewer-root] .overflow-auto`) || await box(hostSel);
    const x = Math.max(c.x, h.x), y = Math.max(c.y, h.y);
    return { x, y, width: Math.min(c.x + c.width, h.x + h.width) - x, height: Math.min(c.y + c.height, h.y + h.height) - y };
  };
  /** Run an action and report everything on screen that moved or changed
   *  size during the next ~900 ms (layout shake / blink). */
  const watchLayout = async (action) => {
    await page.evaluate(() => {
      const w = window;
      w.__shake = {};
      w.__shakeOn = true;
      const keyOf = (el, i) => el.getAttribute('data-chrome-slot') ? `slot:${el.getAttribute('data-chrome-slot')}` : el.getAttribute('data-testid') ? `${el.getAttribute('data-testid')}#${i}` : `${el.tagName}.${String(el.className).split(' ')[0]}#${i}`;
      const sample = () => {
        if (!w.__shakeOn) return;
        const els = [
          ...document.querySelectorAll('[data-chrome-slot]'),
          ...document.querySelectorAll('[data-testid="split-pane"], [data-testid="viewer-pane"], [data-testid="doc-tab-strip"]'),
          ...[...document.querySelectorAll('canvas.block')].filter((c) => c.getBoundingClientRect().width > 0),
          ...[...document.querySelectorAll('[data-viewer-root] .overflow-auto')].filter((c) => c.getBoundingClientRect().width > 0),
        ];
        els.forEach((el, i) => {
          const r = el.getBoundingClientRect();
          const k = keyOf(el, i);
          const v = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), el.scrollLeft | 0, el.scrollTop | 0, getComputedStyle(el).visibility === 'hidden' ? 0 : 1];
          const e = w.__shake[k] || (w.__shake[k] = { first: v, changes: 0, last: v });
          if (v.some((x, j) => Math.abs(x - e.last[j]) > 1)) e.changes++;
          e.last = v;
        });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await action();
    await page.waitForTimeout(900);
    return page.evaluate(() => {
      window.__shakeOn = false;
      return Object.entries(window.__shake).filter(([, e]) => e.changes > 0).map(([k, e]) => `${k} ${JSON.stringify(e.first)}->${JSON.stringify(e.last)} x${e.changes}`);
    });
  };
  const drawLength = async (hostSel, fy) => {
    const bb = await visibleCanvas(hostSel);
    await page.locator('[data-strip-tool="distance"]').first().click();
    await page.mouse.click(bb.x + bb.width * 0.3, bb.y + bb.height * fy);
    await page.waitForTimeout(250);
    await page.mouse.click(bb.x + bb.width * 0.6, bb.y + bb.height * fy);
    await page.waitForTimeout(700);
    const apply = page.locator('button', { hasText: 'Apply Scale' }).first();
    if (process.env.PDF_SMOKE_DEBUG) console.log('   debug hit', await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${(e.className || '').toString().slice(0, 60)} host=${e.closest('[data-viewer-host]')?.getAttribute('data-viewer-host')?.slice(-4)}` : 'none'; }, [bb.x + bb.width * 0.6, bb.y + bb.height * fy]));
    if (process.env.PDF_SMOKE_DEBUG) console.log('   debug draw', hostSel.slice(-12), 'applyBtns', await page.locator('button', { hasText: 'Apply Scale' }).count(), 'B', (await marks(2)).length, 'tool', await page.locator('[data-strip-tool="distance"]').first().getAttribute('aria-pressed'));
    if (await apply.count()) { await apply.click(); await page.waitForTimeout(600); }
    await page.keyboard.press('Escape');
    await page.locator('[data-strip-tool="select"]').first().click();
    await page.waitForTimeout(300);
    return bb;
  };

  if (!process.env.PDF_SMOKE_ONLY_LOCAL) try {
    await page.addInitScript(() => { try { if (!sessionStorage.getItem('smoke.init')) { localStorage.setItem('takeoff.viewMode', 'normal'); sessionStorage.setItem('smoke.init', '1'); } } catch { /* ignore */ } });
    await page.goto(`${BASE}/pdf-workspace-harness.html`, { waitUntil: 'load', timeout: 120000 });
    await page.waitForSelector('[data-viewer-host] canvas', { timeout: 120000 });
    await page.waitForTimeout(2500);
    check('opens a drawing', (await page.locator('[data-testid="viewer-active"] canvas').count()) > 0);
    const toolbarNames = await page.evaluate(() => ['Width', 'Page', 'Ortho', 'Snap', 'Multiply'].every((t) => [...document.querySelectorAll('button span')].some((s) => s.textContent === t)));
    check('toolbar icons have names', toolbarNames);
    // Top-right Workspace button: one click normal page <-> full screen.
    const wsBtn = () => page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first();
    const wsLabel = (await wsBtn().innerText().catch(() => '')).trim();
    if ((await wsBtn().getAttribute('aria-pressed')) === 'true') { await wsBtn().click(); await page.waitForTimeout(600); }
    const startNormal = await page.evaluate(() => !document.fullscreenElement);
    await wsBtn().click();
    await page.waitForTimeout(700);
    const fsOn = await page.evaluate(() => !!document.fullscreenElement);
    const fsLabel = (await wsBtn().innerText().catch(() => '')).trim();
    const noPopup = (await page.locator('[data-testid="workspace-menu"]').count()) === 0;
    await wsBtn().click();
    await page.waitForTimeout(700);
    const backNormal = await page.evaluate(() => !document.fullscreenElement && localStorage.getItem('takeoff.viewMode') === 'normal');
    check('Workspace: one click to full screen (shows Exit workspace), one click back (no pop-up)', wsLabel === 'Workspace' && fsLabel === 'Exit workspace' && startNormal && fsOn && noPopup && backNormal, `labels "${wsLabel}"/"${fsLabel}" fs ${fsOn} popup ${!noPopup} back ${backNormal}`);

    // ── Draw, label cursor, label rotation, delete ──
    const bb = await drawLength('[data-testid="viewer-active"]', 0.5);
    check('draws a Length markup', (await marks(1)).length === 1);
    let lab = null;
    for (let dy = 4; dy < 90 && !lab; dy += 3) {
      const x = bb.x + bb.width * 0.45, y = bb.y + bb.height * 0.5 - dy;
      await page.mouse.move(x, y);
      await page.waitForTimeout(30);
      if ((await cursorAt(x, y)) === 'grab') lab = { x, y };
    }
    check('label shows the hand cursor', !!lab);
    let knob = null;
    if (lab) for (let dy = -36; dy < 24 && !knob; dy += 4) for (let dx = 10; dx < 220 && !knob; dx += 4) {
      await page.mouse.move(lab.x, lab.y);
      await page.mouse.move(lab.x + dx, lab.y + dy);
      await page.waitForTimeout(15);
      if ((await cursorAt(lab.x + dx, lab.y + dy)).includes('alias')) knob = { x: lab.x + dx, y: lab.y + dy };
    }
    if (knob) {
      const before = (await marks(1))[0].points;
      await page.mouse.move(knob.x, knob.y);
      await page.mouse.down();
      await page.mouse.move(knob.x - 10, knob.y - 40, { steps: 8 });
      await page.mouse.up();
      const m = (await marks(1))[0];
      check('label rotates, markup stays', typeof m.labelRotation === 'number' && m.labelRotation !== 0 && JSON.stringify(m.points) === JSON.stringify(before), `angle ${m.labelRotation}`);
    } else check('label rotates, markup stays', false, 'rotate knob not found');
    // With the Length tool still on (right after drawing), the caption can be dragged.
    if (lab) {
      await page.locator('[data-strip-tool="distance"]').first().click();
      await page.mouse.move(lab.x + 1, lab.y);
      await page.waitForTimeout(60);
      const curDraw = await cursorAt(lab.x + 1, lab.y);
      const off0 = JSON.stringify((await marks(1))[0].labelOffset || {});
      await page.mouse.down();
      await page.mouse.move(lab.x + 40, lab.y - 30, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(300);
      const after = await marks(1);
      check('caption drags with a drawing tool on (hand cursor, no new point)', curDraw === 'grab' && after.length === 1 && JSON.stringify(after[0].labelOffset || {}) !== off0, `cursor ${curDraw}, markups ${after.length}`);
      // ... and turns: the rotate knob shows on the caption under the mouse.
      const lab2 = { x: lab.x + 40, y: lab.y - 30 };
      let knob2 = null;
      for (let dy = -40; dy < 28 && !knob2; dy += 4) for (let dx = -120; dx < 220 && !knob2; dx += 4) {
        await page.mouse.move(lab2.x, lab2.y);
        await page.mouse.move(lab2.x + dx, lab2.y + dy);
        await page.waitForTimeout(12);
        if ((await cursorAt(lab2.x + dx, lab2.y + dy)).includes('alias')) knob2 = { x: lab2.x + dx, y: lab2.y + dy };
      }
      if (knob2) {
        const rot0 = (await marks(1))[0].labelRotation;
        await page.mouse.move(knob2.x, knob2.y);
        await page.mouse.down();
        await page.mouse.move(knob2.x + 30, knob2.y + 40, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(300);
        const ms2 = await marks(1);
        check('caption turns with a drawing tool on (no new point)', ms2.length === 1 && typeof ms2[0].labelRotation === 'number' && ms2[0].labelRotation !== rot0, `angle ${rot0} -> ${ms2[0]?.labelRotation}, markups ${ms2.length}`);
      } else check('caption turns with a drawing tool on (no new point)', false, 'rotate knob not shown with the Distance tool on');
      await page.keyboard.press('Escape');
      await page.locator('[data-strip-tool="select"]').first().click();
      await page.waitForTimeout(200);
    }
    await page.mouse.move(bb.x + bb.width * 0.2, bb.y + bb.height * 0.35);
    await page.mouse.down();
    await page.mouse.move(bb.x + bb.width * 0.7, bb.y + bb.height * 0.65, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(400);
    check('Delete removes the selected markup', (await marks(1)).length === 0);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    check('Undo brings it back', (await marks(1)).length === 1);

    // ── Tool Subject and Label are independent: the Label alone is the markup's label ──
    {
      const before = (await marks(1)).map((m) => m.id);
      const cb = await visibleCanvas('[data-testid="viewer-active"]');
      await page.locator('[data-strip-tool="distance"]').first().click();
      await page.locator('[data-testid="props-tab"]').first().click();
      await page.locator('[data-testid="pop-subject"]').first().fill('Polylength Measurement');
      await page.keyboard.press('Enter');
      await page.locator('[data-testid="pop-label"]').first().fill('362S162-33');
      await page.keyboard.press('Enter');
      await page.locator('[data-testid="props-tab"]').first().click();
      await page.mouse.click(cb.x + cb.width * 0.3, cb.y + cb.height * 0.8);
      await page.waitForTimeout(250);
      // While drawing, lengths read in feet-inches (US), never metres.
      await page.mouse.move(cb.x + cb.width * 0.5, cb.y + cb.height * 0.8, { steps: 4 });
      await page.waitForTimeout(250);
      const ro = await page.locator('[data-testid="draw-readout"]').first().innerText().catch(() => '');
      check('live length while drawing reads in feet-inches, not metres', !ro || (/\d'/.test(ro) && !/\d\s?m\b/.test(ro)), ro.replace(/\s+/g, ' ').slice(0, 80));
      await page.mouse.click(cb.x + cb.width * 0.6, cb.y + cb.height * 0.8);
      await page.waitForTimeout(700);
      const applyS = page.locator('button', { hasText: 'Apply Scale' }).first();
      if (await applyS.count()) { await applyS.click(); await page.waitForTimeout(600); }
      await page.keyboard.press('Escape');
      await page.locator('[data-strip-tool="select"]').first().click();
      await page.waitForTimeout(300);
      const made = (await marks(1)).find((m) => !before.includes(m.id));
      check(
        'tool Label is the markup label on its own; Subject stays a separate field',
        !!made && made.annotation === '362S162-33' && (made.customFields || {}).Subject === 'Polylength Measurement',
        made ? `label "${made.annotation}", subject "${(made.customFields || {}).Subject}"` : 'no markup drawn',
      );
      if (made) {
        // Snap tracking (AutoCAD-style): pass over a corner, then a point a few px off its vertical line lands on it.
        {
          const ovr = await page.evaluate(() => { const c = document.querySelector('[data-testid="viewer-active"] canvas.absolute.left-0'); const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, k: r.width / 1224 }; });
          const corner = { x: ovr.x + made.points[0].x * ovr.k, y: ovr.y + made.points[0].y * ovr.k };
          const ids0 = (await marks(1)).map((m) => m.id);
          await page.locator('[data-strip-tool="distance"]').first().click();
          await page.mouse.move(corner.x + 20, corner.y, { steps: 2 });
          await page.mouse.move(corner.x, corner.y, { steps: 4 });
          await page.waitForTimeout(150);
          const p1 = { x: corner.x + 4, y: corner.y - cb.height * 0.2 };
          await page.mouse.move(p1.x, p1.y, { steps: 8 });
          await page.waitForTimeout(150);
          const guide = await page.locator('[data-testid="fsftm-status-track"]').getAttribute('aria-pressed');
          if (process.env.PDF_SMOKE_DEBUG) console.log('   debug track', JSON.stringify({ k: ovr.k, corner, p1, made: made.points, guide, ortho: await page.locator('button', { hasText: 'Ortho' }).first().getAttribute('aria-pressed').catch(() => '?'), vsnap: await page.locator('[data-testid="vertex-snap-toggle"]').first().getAttribute('aria-pressed').catch(() => '?') }));
          await page.mouse.click(p1.x, p1.y);
          await page.waitForTimeout(250);
          await page.mouse.click(p1.x + cb.width * 0.15, p1.y);
          await page.waitForTimeout(700);
          await page.keyboard.press('Escape');
          await page.locator('[data-strip-tool="select"]').first().click();
          await page.waitForTimeout(300);
          const tracked = (await marks(1)).find((m) => !ids0.includes(m.id));
          check('snap tracking: a point in line with a picked-up corner lands exactly on its line', guide === 'true' && !!tracked && Math.abs(tracked.points[0].x - made.points[0].x) < 1e-6, tracked ? `x ${tracked.points[0].x} vs corner ${made.points[0].x}` : 'no markup drawn');
          if (tracked) { await page.keyboard.press('Control+z'); await page.waitForTimeout(400); }
        }
        // Caption pick list: ticking "Subject" puts the Subject on the sheet next to the Label (user's choice).
        await page.mouse.click(cb.x + cb.width * 0.45, cb.y + cb.height * 0.8);
        await page.waitForTimeout(300);
        await page.locator('[data-testid="props-caption"]').first().click();
        await page.locator('[data-testid="props-caption-subject"]').first().check();
        await page.locator('[data-testid="props-caption-close"]').first().click();
        await page.waitForTimeout(300);
        const capped = (await marks(1)).find((m) => m.id === made.id);
        check(
          'Caption "Subject" is a choice: ticking it keeps the Label and adds the Subject',
          !!capped && (capped.captions || []).includes('subject') && (capped.captions || []).includes('label') && capped.annotation === '362S162-33',
          capped ? `captions ${JSON.stringify(capped.captions)}` : 'markup gone',
        );
        // Multiply dialog can be dragged to where the user wants it.
        const mulBtn = page.locator('[data-testid="multiply-tool-toggle"]:visible').first();
        if (await mulBtn.count()) {
          await mulBtn.click();
          await page.waitForTimeout(300);
          // Track with mouse: the dialog shows the live direction and copy count.
          await page.mouse.move(cb.x + cb.width * 0.7, cb.y + cb.height * 0.8, { steps: 3 });
          await page.mouse.move(cb.x + cb.width * 0.9, cb.y + cb.height * 0.8, { steps: 6 });
          await page.waitForTimeout(300);
          const liveDir = (await page.locator('[data-testid="multiply-live-direction"]').first().innerText().catch(() => '')).trim();
          const liveCopies = Number(await page.locator('[data-testid="multiply-copies"]').first().inputValue().catch(() => '0'));
          check('Multiply follows the mouse: the dialog shows the live direction and copy count', /Right/.test(liveDir) && liveCopies >= 1, `direction "${liveDir}", copies ${liveCopies}`);
          const d0 = await box('[data-testid="multiply-dialog"]');
          const hb = await box('[data-testid="multiply-drag-handle"]');
          if (d0 && hb) {
            await page.mouse.move(hb.x + 40, hb.y + hb.height / 2);
            await page.mouse.down();
            await page.mouse.move(hb.x + 40 - 160, hb.y + hb.height / 2 + 120, { steps: 8 });
            await page.mouse.up();
            await page.waitForTimeout(200);
          }
          const d1 = await box('[data-testid="multiply-dialog"]');
          check('Multiply dialog moves when its title bar is dragged', !!d0 && !!d1 && Math.abs(d1.x - (d0.x - 160)) < 4 && Math.abs(d1.y - (d0.y + 120)) < 4, `${d0 ? `${Math.round(d0.x)},${Math.round(d0.y)}` : '-'} -> ${d1 ? `${Math.round(d1.x)},${Math.round(d1.y)}` : '-'}`);
          // Close it with Cancel (Esc in its text field does not reach the viewer).
          await page.locator('[data-testid="multiply-dialog"] button', { hasText: 'Cancel' }).first().click();
          await page.waitForTimeout(200);
          check('(cleanup) Multiply dialog closed', (await page.locator('[data-testid="multiply-dialog"]').count()) === 0);
          await page.evaluate(() => { try { localStorage.removeItem('takeoff.multiplyPos'); } catch { /* ignore */ } });
          await page.waitForTimeout(300);
          await page.mouse.click(cb.x + cb.width * 0.45, cb.y + cb.height * 0.8);
          await page.waitForTimeout(300);
        } else check('Multiply dialog moves when its title bar is dragged', false, 'Multiply button not visible');
        await page.keyboard.press('Delete');
        await page.waitForTimeout(400);
      }
      check('(cleanup) the Subject/Label test markup is removed', (await marks(1)).length === before.length, `${(await marks(1)).length} markups`);
    }

    // ── A caption turned along an angled line: the hand shows all along it ──
    {
      const vb = await visibleCanvas('[data-testid="viewer-active"]');
      const p0 = { x: vb.x + vb.width * 0.3, y: vb.y + vb.height * 0.8 };
      const p1 = { x: vb.x + vb.width * 0.62, y: vb.y + vb.height * 0.45 };
      await page.locator('[data-strip-tool="distance"]').first().click();
      await page.mouse.click(p0.x, p0.y);
      await page.waitForTimeout(200);
      await page.mouse.click(p1.x, p1.y);
      await page.waitForTimeout(600);
      await page.keyboard.press('Escape');
      await page.locator('[data-strip-tool="select"]').first().click();
      await page.waitForTimeout(300);
      // Use the line as saved (Ortho may have snapped it to 45 degrees).
      const saved = (await marks(1)).slice(-1)[0];
      const ovr = await page.evaluate(() => { const c = document.querySelector('[data-testid="viewer-active"] canvas.absolute.left-0'); const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, k: r.width / 1224 }; });
      const q0 = { x: ovr.x + saved.points[0].x * ovr.k, y: ovr.y + saved.points[0].y * ovr.k };
      const q1 = { x: ovr.x + saved.points[1].x * ovr.k, y: ovr.y + saved.points[1].y * ovr.k };
      const L = Math.hypot(q1.x - q0.x, q1.y - q0.y);
      const ux = (q1.x - q0.x) / L, uy = (q1.y - q0.y) / L;
      const mx = (q0.x + q1.x) / 2, my = (q0.y + q1.y) / 2;
      const along = [];
      for (const side of [1, -1]) for (let dn = 3; dn <= 30; dn += 3) for (let t = -60; t <= 60; t += 6) {
        const x = mx + ux * t + side * uy * dn, y = my + uy * t - side * ux * dn;
        await page.mouse.move(x, y);
        await page.waitForTimeout(25);
        if ((await cursorAt(x, y)) === 'grab') along.push(t);
      }
      const spread = along.length ? Math.max(...along) - Math.min(...along) : 0;
      check('angled caption: the hand cursor shows along the whole caption', (await marks(1)).length === 2 && spread >= 40, `hand at ${along.length} points, spread ${spread}px`);
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(400);
      await page.mouse.move(vb.x + 5, vb.y + 5);
    }

    // ── Sync never splits ──
    await page.locator('[data-testid="status-sync"]').first().click();
    await page.waitForTimeout(500);
    check('Sync on a single view does not split', (await S('split.mode')) === 'off' && (await page.locator('[data-testid="split-pane"]').count()) === 0);
    await page.locator('[data-testid="status-sync"]').first().click();

    // ── Closing a pane's only drawing closes the pane (no copy left behind) ──
    await page.locator('[data-testid="viewmode-split-vertical"]').first().click();
    await page.waitForTimeout(2000);
    await page.locator('[data-testid="split-tab-close"]').first().click();
    await page.waitForTimeout(800);
    check("closing the pane's only drawing closes the pane", (await page.locator('[data-testid="split-pane"]').count()) === 0 && (await S('split.mode')) === 'off');

    // ── Moving a pane's only drawing out closes the pane too ──
    await page.locator('[data-testid="viewmode-split-vertical"]').first().click();
    await page.waitForTimeout(2000);
    await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Set C' }).first().dragTo(page.locator('[data-testid="split-tabs"]').first());
    await page.waitForTimeout(3000);
    await page.locator('[data-testid="split-tab"]', { hasText: 'Set A' }).first().locator('[data-testid="split-tab-close"]').click();
    await page.waitForTimeout(800);
    const onlyB = await page.locator('[data-testid="split-tab"]').allInnerTexts();
    await page.locator('[data-testid="split-tab"]', { hasText: 'Set C' }).first().dragTo(page.locator('[data-testid="viewer-active"]').first());
    await page.waitForTimeout(3000);
    check("moving the pane's only drawing out closes the pane", (await page.locator('[data-testid="split-pane"]').count()) === 0 && (await S('split.mode')) === 'off', `pane tabs before: ${onlyB.join(' | ')}; panes left ${await page.locator('[data-testid="split-pane"]').count()}`);
    // Back to Set A in the main pane for the checks below.
    await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Set A' }).first().locator('button').first().click();
    await page.waitForTimeout(2500);

    // ── Switching the MAIN pane's PDF never moves the other pane ──
    await page.locator('[data-testid="viewmode-split-vertical"]').first().click();
    await page.waitForTimeout(2500);
    const paneScroll = () => page.evaluate(() => {
      const c = [...document.querySelectorAll('[data-testid="viewer-pane"] [data-viewer-root] .overflow-auto')].find((x) => x.getBoundingClientRect().width > 0);
      return c ? [c.scrollLeft, c.scrollTop, Math.round(c.getBoundingClientRect().x)] : null;
    });
    await page.evaluate(() => {
      const c = [...document.querySelectorAll('[data-testid="viewer-pane"] [data-viewer-root] .overflow-auto')].find((x) => x.getBoundingClientRect().width > 0);
      if (c) { c.scrollLeft = 120; c.scrollTop = 60; }
    });
    await page.waitForTimeout(500);
    const pv0 = await paneScroll();
    await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Set C' }).first().locator('button').first().click();
    await page.waitForTimeout(2500);
    const pv1 = await paneScroll();
    const paneStillA = (await page.locator('[data-testid="split-tab"]', { hasText: 'Set A' }).count()) === 1;
    check('switching the main PDF does not move the other pane', !!pv0 && JSON.stringify(pv0) === JSON.stringify(pv1) && paneStillA, `pane view ${JSON.stringify(pv0)} -> ${JSON.stringify(pv1)}`);
    await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Set A' }).first().locator('button').first().click();
    await page.waitForTimeout(1500);
    const pv2 = await paneScroll();
    check('switching back keeps the other pane where it was', JSON.stringify(pv0) === JSON.stringify(pv2), `${JSON.stringify(pv0)} -> ${JSON.stringify(pv2)}`);
    await page.locator('[data-testid="split-tab-close"]').first().click();
    await page.waitForTimeout(1000);

    // ── Split, the new pane shows the same drawing, one-click focus ──
    await page.locator('[data-testid="viewmode-split-vertical"]').first().click();
    await page.waitForTimeout(2500);
    check('Split V opens the same drawing in the new pane (no picker)', (await page.locator('[data-testid="viewer-pane"]').count()) === 1 && (await page.locator('[data-testid="split-chooser"]').count()) === 0);
    check('no SPLIT badge / + Pane button', (await page.locator('text="SPLIT"').count()) === 0 && (await page.locator('[data-testid="split-add-pane"]').count()) === 0);
    const pane = await box('[data-testid="viewer-pane"]');
    await page.waitForTimeout(800);
    const moved1 = await watchLayout(() => page.mouse.click(pane.x + pane.width * 0.5, pane.y + pane.height * 0.3));
    check('switching to the other pane: nothing moves or blinks', moved1.length === 0, moved1.slice(0, 4).join(' | '));
    const mainBox = await box('[data-testid="viewer-active"]');
    const moved2 = await watchLayout(() => page.mouse.click(mainBox.x + 40, mainBox.y + mainBox.height * 0.5));
    check('switching back to the main pane: nothing moves or blinks', moved2.length === 0, moved2.slice(0, 4).join(' | '));
    // The same in full screen.
    await page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first().click();
    await page.waitForTimeout(1200);
    const fsLabel2 = (await page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first().innerText().catch(() => '')).trim();
    const paneF = await box('[data-testid="viewer-pane"]');
    const moved3 = await watchLayout(() => page.mouse.click(paneF.x + paneF.width * 0.5, paneF.y + paneF.height * 0.3));
    const stillFs = await page.evaluate(() => !!document.fullscreenElement);
    const fsLabel3 = (await page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first().innerText().catch(() => '')).trim();
    check('full screen: switching panes keeps full screen and nothing moves', stillFs && moved3.length === 0, `${stillFs ? 'still full screen' : 'LEFT full screen'} | ${moved3.slice(0, 4).join(' | ')}`);
    check('full screen: the button reads Exit workspace from any pane', fsLabel2 === 'Exit workspace' && fsLabel3 === 'Exit workspace', `"${fsLabel2}" / "${fsLabel3}"`);
    // Something scrolls the page behind the workspace: it must not slide down.
    await page.evaluate(() => { document.body.style.minHeight = '3000px'; window.scrollTo(0, 120); document.scrollingElement && (document.scrollingElement.scrollTop = 120); });
    await page.waitForTimeout(700);
    const wsTop = await page.evaluate(() => { const r = document.querySelector('[data-viewer-root][data-fsftm-workspace="1"]')?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.height), window.innerHeight] : null; });
    await page.evaluate(() => { document.body.style.minHeight = ''; });
    check('full screen: the workspace never slides down (page behind cannot scroll it)', !!wsTop && wsTop[0] === 0 && wsTop[1] === wsTop[2], JSON.stringify(wsTop));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    check('full screen: Esc does not leave full screen', await page.evaluate(() => !!document.fullscreenElement));
    await page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first().click();
    await page.waitForTimeout(900);
    check('Exit workspace goes back to the normal screen', await page.evaluate(() => !document.fullscreenElement) && (await page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first().innerText()).trim() === 'Workspace');
    await page.mouse.click(pane.x + pane.width * 0.5, pane.y + pane.height * 0.3);
    await page.waitForTimeout(250);
    check('one click hands the controls to the pane', (await focus()) === '1@p2', `focus ${await focus()}`);
    // ── Sync follows the pane being worked in (wheel zoom + hand pan) ──
    /** Sheet width and the sheet point at the centre of a pane's view. */
    const viewOf = (inPane) => page.evaluate((inPane) => {
      const cv = [...document.querySelectorAll('canvas.absolute.left-0')].find((el) => el.getBoundingClientRect().width > 0 && !!el.closest('[data-testid="viewer-pane"]') === inPane);
      const c = cv?.closest('.overflow-auto');
      if (!cv || !c) return null;
      const r = cv.getBoundingClientRect();
      const v = c.getBoundingClientRect();
      return { w: r.width, fx: (v.left + v.width / 2 - r.left) / r.width, fy: (v.top + v.height / 2 - r.top) / r.height };
    }, inPane);
    const sameView = (a, b) => !!a && !!b && Math.abs(a.w - b.w) / a.w < 0.02 && Math.abs(a.fx - b.fx) < 0.02 && Math.abs(a.fy - b.fy) < 0.02;
    const fmtView = (v) => (v ? `w${Math.round(v.w)} (${v.fx.toFixed(3)}, ${v.fy.toFixed(3)})` : 'none');
    await page.locator('[data-testid="status-sync"]').first().click();
    await page.waitForTimeout(600);
    const syncW0 = (await viewOf(false))?.w ?? 0;
    const mb = await box('[data-testid="viewer-active"]');
    await page.mouse.move(mb.x + mb.width * 0.35, mb.y + mb.height * 0.4);
    for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(150); }
    await page.waitForTimeout(1500);
    const zA = await viewOf(false), zB = await viewOf(true);
    check('Sync: wheel-zooming the pane without the controls zooms the other pane to the same spot', !!zA && zA.w > syncW0 * 1.2 && sameView(zA, zB), `main ${fmtView(zA)} | pane ${fmtView(zB)} | before w${Math.round(syncW0)}`);
    await page.mouse.move(mb.x + mb.width * 0.5, mb.y + mb.height * 0.5);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(mb.x + mb.width * 0.5 - 160, mb.y + mb.height * 0.5 - 110, { steps: 10 });
    await page.mouse.up({ button: 'middle' });
    await page.waitForTimeout(1200);
    const pA = await viewOf(false), pB = await viewOf(true);
    check('Sync: hand-panning one pane moves the other to the same spot', !!pA && !!zA && Math.abs(pA.fx - zA.fx) > 0.01 && sameView(pA, pB), `main ${fmtView(pA)} | pane ${fmtView(pB)}`);
    await page.locator('[data-testid="status-sync"]').first().click();
    await page.waitForTimeout(300);
    await page.mouse.click(pane.x + pane.width * 0.5, pane.y + pane.height * 0.3);
    await page.waitForTimeout(300);
    await page.locator('[data-testid="viewmode-split-horizontal"]').first().click();
    await page.waitForTimeout(1500);
    const tree = JSON.stringify(await S('split.tree'));
    check('Split H inside the pane splits that pane (one click)', /"dir":"col"[^\]]*"pane":"p2"/.test(tree));
    await page.locator('[data-testid="status-sync"]').first().click();
    await page.waitForTimeout(400);
    check('Sync with panes open does not add a pane', (await page.locator('[data-testid="split-pane"]').count()) === 2);
    await page.locator('[data-testid="status-sync"]').first().click();
    let refused = false;
    for (let i = 0; i < 6 && !refused; i++) {
      await page.locator('[data-testid="viewmode-split-vertical"]').first().click();
      await page.waitForTimeout(500);
      refused = (await page.locator('[data-testid="split-error"]').count()) > 0;
    }
    check('"too small to split" message', refused);
    if (refused) await page.locator('[data-testid="split-error-ok"]').click();
    await shot('split');
    await page.mouse.click(bb.x + 15, bb.y + 15);
    await page.waitForTimeout(250);
    check('one click back hands the controls to the main pane', (await focus()) === '1');

    // ── A different PDF in a pane: the one tool strip draws there ──
    await page.locator('[data-testid="split-tabs"] select').first().selectOption(ID(2));
    await page.waitForTimeout(4000);
    const bHost = `[data-viewer-host="${ID(2)}"]`;
    const pb = await visibleCanvas(bHost);
    await page.mouse.click(pb.x + pb.width * 0.5, pb.y + pb.height * 0.3);
    await page.waitForTimeout(250);
    await drawLength(bHost, 0.45);
    if (process.env.PDF_SMOKE_DEBUG) {
      console.log('   debug: pane box', JSON.stringify(pb), 'focus', await focus(), 'B', (await marks(2)).length, 'hosts', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-viewer-host]')].map((h) => h.dataset.viewerHost.slice(-3) + ':' + h.getAttribute('data-testid')))));
      await shot('bdraw');
    }
    check('the shared tool strip draws in the pane\'s PDF', (await marks(2)).length === 1 && (await marks(1)).length === 1);
    // ── Copy in A, paste in B ──
    await page.mouse.click(pb.x + pb.width * 0.5, pb.y + pb.height * 0.6);
    await page.mouse.move(pb.x + pb.width * 0.4, pb.y + pb.height * 0.6);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(600);
    check('markups copied in one PDF paste into another', (await marks(2)).length === 2);

    // ── Drag a main tab into a pane: it moves ──
    const cTab = page.locator('[data-testid="doc-tab"]', { hasText: 'Set C' }).first();
    await cTab.dragTo(page.locator('[data-testid="split-tabs"]').first());
    await page.waitForTimeout(3500);
    const tabs = await page.evaluate(() => window.__tabs);
    check('dragging a tab into a pane moves it', !tabs.includes('Set C.pdf'), `main tabs ${tabs.join(', ')}`);
    // Different PDFs in the two panes: moving between them must not shake.
    {
      await page.waitForTimeout(800);
      const pb = await box('[data-testid="viewer-pane"]');
      const mb = await box('[data-testid="viewer-active"]');
      const a1 = await watchLayout(() => page.mouse.click(pb.x + pb.width * 0.5, pb.y + pb.height * 0.4));
      const a2 = await watchLayout(() => page.mouse.click(mb.x + 40, mb.y + mb.height * 0.5));
      check('different PDFs in the panes: switching between them, nothing moves', a1.length === 0 && a2.length === 0, [...a1, ...a2].slice(0, 4).join(' | '));
      await page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first().click();
      await page.waitForTimeout(1200);
      const pf = await box('[data-testid="viewer-pane"]');
      const mf = await box('[data-testid="viewer-active"]');
      const b1 = await watchLayout(() => page.mouse.click(pf.x + pf.width * 0.5, pf.y + pf.height * 0.4));
      const b2 = await watchLayout(() => page.mouse.click(mf.x + 40, mf.y + mf.height * 0.5));
      const fsKept = await page.evaluate(() => !!document.fullscreenElement);
      check('different PDFs, full screen: switching panes keeps full screen and nothing moves', fsKept && b1.length === 0 && b2.length === 0, `${fsKept ? '' : 'LEFT full screen | '}${[...b1, ...b2].slice(0, 4).join(' | ')}`);
      await page.locator('[data-testid="fsftm-workspace-toggle"]:visible').first().click();
      await page.waitForTimeout(900);
    }

    // ── Overlay Pages: layers in colour -> a new Overlay document ──
    await page.mouse.click(bb.x + 15, bb.y + 15);
    await page.locator('text=Document').first().click();
    await page.locator('[data-testid="fsftm-doc-overlay"]').first().click();
    await page.waitForTimeout(800);
    check('overlay asks for at least 2 layers', (await page.locator('[data-testid="overlay-warn-layers"]').count()) === 1 && (await page.locator('[data-testid="overlay-ok"]').isDisabled()));
    await page.locator('[data-testid="overlay-add"]').click();
    await page.locator('[data-testid="overlay-add-menu"] button', { hasText: 'Set B' }).first().click();
    await page.waitForTimeout(2500);
    check('overlay adds a second PDF as a layer', (await page.locator('[data-testid="overlay-layer"]').count()) === 2);
    check('overlay warns when page counts differ', (await page.locator('[data-testid="overlay-warn-pages"]').count()) === 1);
    const pv = await page.locator('[data-testid="overlay-preview"]').evaluate((c) => c.width);
    check('overlay preview is drawn', pv > 100, `width ${pv}`);
    await page.locator('[data-testid="overlay-ok"]').click();
    await page.waitForFunction(() => window.__generated && window.__generated.pages > 0, null, { timeout: 120000 }).catch(() => {});
    const gen = await page.evaluate(() => window.__generated);
    check('OK creates a new Overlay PDF (one page per page of the longest layer)', !!gen && gen.name === 'Overlay.pdf' && gen.pages === 3, gen ? `${gen.pages} pages, ${Math.round(gen.size / 1024)} KB` : 'nothing created');
    await page.waitForTimeout(3000);
    check('the Overlay document opens as a new tab', (await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Overlay.pdf (unsaved)' }).count()) >= 1);
    await shot('overlay');

    // ── Combine opens the combined PDF as a new document, like Overlay ──
    await page.locator('[data-testid="toolbar-combine"]:visible').first().click();
    await page.locator('[data-testid="combine-file-input"]').setInputFiles({ name: 'Extra.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF['3']) });
    await page.waitForTimeout(400);
    await page.locator('[data-testid="combine-name"]').fill('Combined set');
    // Record the progress shown while it works.
    await page.evaluate(() => {
      window.__cprog = [];
      const mo = new MutationObserver(() => {
        const el = document.querySelector('[data-testid="combine-progress-pct"]');
        if (el) { const v = parseInt(el.textContent || '', 10); if (window.__cprog[window.__cprog.length - 1] !== v) window.__cprog.push(v); }
      });
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
      window.__cprogStop = () => mo.disconnect();
    });
    await page.locator('[data-testid="combine-ok"]').click();
    await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Combined set.pdf (unsaved)' }).first().waitFor({ timeout: 15000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    const cprog = await page.evaluate(() => { window.__cprogStop?.(); return window.__cprog; });
    const goesUp = cprog.length >= 3 && cprog.every((v, i) => i === 0 || v >= cprog[i - 1]) && cprog[cprog.length - 1] === 100;
    check('Combine shows its progress in percent up to 100%', goesUp && (await page.locator('[data-testid="combine-progress"]').count()) === 0, cprog.join(' -> '));
    const comb = await page.evaluate(() => window.__generated);
    check('Combine opens the combined PDF as a new document', !!comb && comb.name === 'Combined set.pdf' && (await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Combined set.pdf (unsaved)' }).count()) >= 1, comb ? `${comb.name} ${comb.pages} pages` : 'nothing opened');

    // ── Team: who is working where, comments with @mentions ──
    // (comments need a saved drawing: back to Set A first)
    await page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Set A' }).first().locator('button').first().click();
    await page.waitForTimeout(2500);
    await page.keyboard.press('Escape');
    if (process.env.PDF_SMOKE_DEBUG) {
      console.log('   debug rail-team', await page.locator('[data-testid="rail-team"]').count(), 'visible', await page.locator('[data-testid="rail-team"]:visible').count(), 'focus', await focus());
      await shot('before_team');
    }
    await page.locator('[data-testid="rail-team"]:visible').first().click();
    await page.waitForTimeout(1200);
    const tabA = page.locator('[data-testid="doc-tab"]:visible', { hasText: 'Set A' }).first();
    const badge = tabA.locator('[data-testid="doc-tab-people"]');
    check('file tab shows who else has it open (not me)', (await badge.count()) === 1 && (await badge.innerText()).trim() === 'BF', (await badge.count()) ? await badge.innerText() : 'no badge');
    check('Team panel lists every account as a member', (await page.locator('[data-testid="team-member"]').count()) >= 2);
    check('Team panel shows who is working where', (await page.locator('[data-testid="team-presence"]', { hasText: 'Ana Lead' }).count()) === 1);
    const box2 = page.locator('[data-testid="team-comment-input"]');
    await box2.click();
    await box2.type('Please check the beams @Ben');
    await page.waitForTimeout(300);
    const sugg = page.locator('[data-testid="team-mention-list"] button', { hasText: 'Ben Field' });
    check('@ suggests people', (await sugg.count()) === 1);
    // A last name finds the person too.
    await box2.press('End');
    await box2.type(' and @fiel');
    await page.waitForTimeout(250);
    check('@ finds a person by last name', (await page.locator('[data-testid="team-mention-list"] button', { hasText: 'Ben Field' }).count()) === 1);
    for (let i = 0; i < ' and @fiel'.length; i++) await box2.press('Backspace');
    await page.waitForTimeout(150);
    check('@names are highlighted while typing', (await page.locator('[data-testid="team-comment-highlight"] mark').count()) >= 1);
    if (await sugg.count()) await sugg.first().dispatchEvent('mousedown');
    await page.locator('[data-testid="team-comment-send"]').click();
    await page.waitForTimeout(800);
    const sent = posted[0];
    check('comment is sent with the @mention', !!sent && sent.entity_type === 'takeoff_document' && (sent.mentions || []).some((x) => x.mentioned_user_id === 'u-ben'), sent ? JSON.stringify(sent.mentions) : 'nothing posted');
    check('the comment shows in the thread', (await page.locator('[data-testid="team-comments"]', { hasText: 'Please check the beams' }).count()) === 1);
    await shot('team');

    // ── Studio: start a session, people, chat, report, finish ──
    await page.locator('[data-testid="rail-studio"]:visible').first().click();
    await page.waitForTimeout(600);
    check('Studio: New session and Join buttons are in view', (await page.locator('[data-testid="studio-new-btn"]:visible').count()) === 1 && (await page.locator('[data-testid="studio-join-btn"]:visible').count()) === 1);
    await page.locator('[data-testid="studio-new-btn"]').click();
    const pickBen = page.locator('[data-testid="studio-people-picker"] label', { hasText: 'Ben Field' });
    check('Studio: the new-session dialog lists every account', (await page.locator('[data-testid="studio-people-picker"] label').count()) >= 2 && (await pickBen.count()) === 1);
    await pickBen.locator('input').check();
    await page.locator('[data-testid="studio-start"]').click();
    await page.waitForTimeout(1200);
    check('Studio: a session starts with the open PDF and the invite', !!studio.created && studio.created.document_ids.includes(ID(1)) && studio.created.invite[0] === 'ben@example.com', JSON.stringify(studio.created));
    check('Studio: the session ID is shown', (await page.locator('[data-testid="studio-code-shown"]').innerText().catch(() => '')) === '123-456-789');
    check('Studio: the session ID and how to join are shown in the session', (await page.locator('[data-testid="studio-id-card"]', { hasText: '123-456-789' }).count()) === 1);
    check('Studio: a big Add PDF button is in the open session', (await page.locator('[data-testid="studio-add-pdf-big"]:visible').count()) === 1);
    check('Studio: says who can see the session', (await page.locator('[data-testid="studio-visibility-note"]', { hasText: 'Only the people added here' }).count()) === 1);
    check('Studio: people in the session are listed', (await page.locator('[data-testid="studio-person"]', { hasText: 'Ben Field' }).count()) === 1);
    check('Studio: the viewer knows which PDFs are in the session (faster live sync)', (await S('studio.active'))?.docIds?.includes(ID(1)) === true);
    await shot('studio_live');
    await page.locator('[data-testid="studio-chat-input"]').click();
    await page.locator('[data-testid="studio-chat-input"]').type('Hi @Be');
    await page.waitForTimeout(250);
    check('Studio chat: @ suggests people', (await page.locator('[data-testid="studio-mention-list"] button', { hasText: 'Ben Field' }).count()) === 1);
    await page.locator('[data-testid="studio-chat-input"]').fill('Grid B is mine');
    await page.locator('[data-testid="studio-chat-send"]').click();
    await page.waitForTimeout(700);
    check('Studio: chat message shows', (await page.locator('[data-testid="studio-chat"]', { hasText: 'Grid B is mine' }).count()) === 1);
    const benRow = page.locator('[data-testid="studio-person"]', { hasText: 'Ben Field' });
    check('Studio: markups per person show beside each name', (await benRow.locator('span[title="Markups made in this session"]').innerText().catch(() => '')) === '2');
    await page.locator('[data-testid="studio-actions"]').click();
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 8000 }).catch(() => null),
      page.locator('[data-testid="studio-report-pdf"]').click(),
    ]);
    let pdfHead = '';
    if (dl) { const fp = await dl.path(); pdfHead = fs.readFileSync(fp).subarray(0, 5).toString(); }
    check('Studio: report downloads as a PDF', pdfHead === '%PDF-', dl ? `${dl.suggestedFilename()} ${pdfHead}` : 'no download');
    // Folders: make one, upload a PDF into the session from the computer.
    await page.locator('[data-testid="studio-add"]').click();
    await page.locator('[data-testid="studio-new-folder"]').click();
    await page.locator('[data-testid="studio-folder-name"]').fill('Level 2');
    await page.locator('[data-testid="studio-folder-ok"]').click();
    await page.waitForTimeout(600);
    check('Studio: a folder is created in the session', (await page.locator('[data-testid="studio-folder"]', { hasText: 'Level 2' }).count()) === 1);
    await page.locator('[data-testid="studio-add"]').click();
    await page.locator('[data-testid="studio-upload-open"]').click();
    await page.locator('[data-testid="studio-file-input"]').setInputFiles({ name: 'Upload me.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF['2']) });
    await page.locator('[data-testid="studio-upload-form"] select').selectOption('Level 2');
    await page.locator('[data-testid="studio-upload-ok"]').click();
    await page.waitForTimeout(1200);
    check('Studio: a PDF uploads into the chosen folder', studio.uploaded === 1 && studio.addedTo === 'Level 2' && (await page.locator('[data-testid="studio-doc"]', { hasText: 'Upload me.pdf' }).count()) === 1, `uploaded ${studio.uploaded} folder ${studio.addedTo}`);
    await page.locator('[data-testid="studio-actions"]').click();
    page.once('dialog', (dlg) => dlg.accept());
    await page.locator('[data-testid="studio-finish"]').click();
    await page.waitForTimeout(1000);
    check('Studio: the host can finish the session', studio.s.status === 'finished' && (await page.locator('[data-testid="studio-chat-input"]').count()) === 0);
    await shot('studio');
  } catch (e) {
    check('smoke run finished', false, e.message.slice(0, process.env.PDF_SMOKE_DEBUG ? 1500 : 200));
  }

  // ── First screen (no drawing yet) and thumbnail page edits on a local file ──
  try {
    const pg = await browser.newPage({ viewport: { width: 1900, height: 1000 } });
    pg.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
    await pg.route('**/api/**', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"smoke"}' }));
    await pg.goto(`${BASE}/pdf-workspace-harness.html?empty=1`, { waitUntil: 'load', timeout: 120000 });
    await pg.waitForSelector('[data-testid="landing-menubar"]', { timeout: 120000 });
    const menuTitles = await pg.locator('[data-testid="landing-menubar"] button').allInnerTexts();
    check('first screen: the menu bar shows before any PDF', ['File', 'Edit', 'View', 'Document', 'Measure', 'Markup', 'Tools', 'Window', 'Help'].every((m) => menuTitles.some((x) => x.trim() === m)), menuTitles.join(' | '));
    check('first screen: a "start with blank pages" button', (await pg.locator('[data-testid="landing-new-blank"]').count()) === 1);
    await pg.locator('[data-testid="landing-menubar"] button', { hasText: /^File$/ }).first().click();
    await pg.locator('[data-testid="landing-file-new-pdf"]').click();
    await pg.waitForSelector('[data-testid="newpdf-ok"]', { timeout: 5000 });
    await pg.locator('[data-testid="newpdf-pages"]').fill('3');
    await pg.locator('[data-testid="newpdf-ok"]').click();
    await pg.waitForSelector('[data-viewer-host] canvas', { timeout: 60000 });
    await pg.waitForTimeout(2500);
    const gen = await pg.evaluate(() => window.__generated || null);
    check('File > New PDF on the first screen opens 3 blank pages to work on', !!gen && gen.pages === 3 && (await pg.locator('[data-testid="thumbnail-item"]').count()) === 3, JSON.stringify(gen));

    // A local drawing with different pages: page edits from the thumbnails.
    await pg.goto(`${BASE}/pdf-workspace-harness.html?empty=1`, { waitUntil: 'load', timeout: 120000 });
    await pg.waitForSelector('[data-testid="landing-menubar"]', { timeout: 120000 });
    await pg.locator('[data-testid="landing-file-input"]').setInputFiles({ name: 'Set B.pdf', mimeType: 'application/pdf', buffer: PDF[2] });
    await pg.waitForSelector('[data-testid="thumbnail-item"]', { timeout: 60000 });
    const thumbImgs = async () => pg.evaluate(() => [...document.querySelectorAll('[data-testid="thumbnail-item"]')].map((b) => b.querySelector('img')?.getAttribute('src') || ''));
    for (let w = 0; w < 40 && (await thumbImgs()).filter(Boolean).length < 3; w++) await pg.waitForTimeout(250);
    // Name the sheets like a real set: S-0.1, S-0.2, S-0.3.
    for (let n = 1; n <= 3; n++) {
      await pg.locator(`[data-testid="thumbnail-item"][data-page="${n}"] [data-testid="thumb-sheet-label"]`).click();
      await pg.locator('[data-testid="thumb-sheet-input"]').fill(`S-0.${n}`);
      await pg.keyboard.press('Enter');
    }
    const labels = async () => (await pg.locator('[data-testid="thumb-sheet-label"]').allInnerTexts()).map((x) => x.trim());
    /** How alike two thumbnail pictures are (0 = the same). */
    const imgDiff = (a, b) => pg.evaluate(async ([a, b]) => {
      const px = async (src) => {
        const im = new Image();
        im.src = src;
        await im.decode();
        const c = document.createElement('canvas');
        c.width = 200; c.height = 134;
        const x = c.getContext('2d');
        x.drawImage(im, 0, 0, 200, 134);
        return x.getImageData(0, 0, 200, 134).data;
      };
      const [p, q] = await Promise.all([px(a), px(b)]);
      let d = 0;
      for (let i = 0; i < p.length; i += 4) d += Math.abs(p[i] - q[i]);
      return d / (p.length / 4);
    }, [a, b]);
    const before = await thumbImgs();
    // Copy S-0.3 and paste it after S-0.1: S-0.1, S-0.3, S-0.2, S-0.3.
    await pg.locator('[data-testid="thumbnail-item"][data-page="3"]').click({ button: 'right' });
    await pg.locator('[data-testid="thumb-menu-copy"]').click();
    await pg.waitForTimeout(400);
    await pg.locator('[data-testid="thumbnail-item"][data-page="1"]').click({ button: 'right' });
    await pg.locator('[data-testid="thumb-menu-paste"]').click();
    await pg.waitForTimeout(150);
    const fastLabels = await labels();
    const fastImgs = await thumbImgs();
    check('paste a page: the thumbnails show the new order at once, picture and sheet number', fastLabels.length === 4 && fastLabels[1] === 'S-0.3' && fastLabels[2] === 'S-0.2' && !!fastImgs[1], fastLabels.join(' | '));
    for (let w = 0; w < 40 && (await pg.locator('[data-testid="page-edit-busy"]').count()) > 0; w++) await pg.waitForTimeout(250);
    await pg.waitForTimeout(1500);
    for (let w = 0; w < 40 && (await thumbImgs()).filter(Boolean).length < 4; w++) await pg.waitForTimeout(250);
    const after = await thumbImgs();
    const okPic = after[1] && before[2] && before[1] ? (await imgDiff(after[1], before[2])) < (await imgDiff(after[1], before[1])) : false;
    check('paste a page: the pasted page shows its own picture (not the page that was there before)', okPic && (await labels()).length === 4);
    check('paste a page: after saving, the pasted page keeps its sheet number', JSON.stringify(await labels()) === JSON.stringify(['S-0.1', 'S-0.3', 'S-0.2', 'S-0.3']), (await labels()).join(' | '));
    // Drag the last thumbnail to the front: the grid changes at once.
    const last = pg.locator('[data-testid="thumbnail-item"][data-page="4"]');
    const first = pg.locator('[data-testid="thumbnail-item"][data-page="1"]');
    const preDrag = await labels();
    await last.dragTo(first, { targetPosition: { x: 4, y: 20 } });
    await pg.waitForTimeout(150);
    const dragLabels = await labels();
    check('drag a thumbnail: the new order shows at once', dragLabels[0] === preDrag[3] && dragLabels[1] === preDrag[0], `${preDrag.join(' | ')} -> ${dragLabels.join(' | ')}`);
    for (let w = 0; w < 40 && (await pg.locator('[data-testid="page-edit-busy"]').count()) > 0; w++) await pg.waitForTimeout(250);
    await pg.waitForTimeout(800);
    check('drag a thumbnail: the order stays after saving', JSON.stringify(await labels()) === JSON.stringify(dragLabels), (await labels()).join(' | '));
    if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, 'smoke_thumbs.png') });

    // ── Tool Chest, right-click and Resume markup on this local drawing ──
    /** Every markup of the open drawing (local drawings use a random key). */
    const allMarks = () => pg.evaluate(() => {
      const keys = window.__sharedKeys('doc.meas.');
      return keys.flatMap((k) => window.__getShared(k) || []);
    });
    const ov = async () => pg.evaluate(() => {
      const c = [...document.querySelectorAll('canvas.absolute.left-0')].find((el) => el.getBoundingClientRect().width > 0);
      const v = c?.closest('.overflow-auto')?.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      const x = Math.max(r.left, v ? v.left : r.left), y = Math.max(r.top, v ? v.top : r.top);
      return { x, y, w: Math.min(r.right, v ? v.right : r.right) - x, h: Math.min(r.bottom, v ? v.bottom : r.bottom) - y };
    });
    const applyScaleIfAsked = async () => {
      const apply = pg.locator('button', { hasText: 'Apply Scale' }).first();
      if (await apply.count()) { await apply.click(); await pg.waitForTimeout(600); }
    };
    await pg.locator('[data-testid="rail-tools"]').first().click();
    await pg.waitForSelector('[data-testid="fsftm-tool-chest"]', { timeout: 10000 });
    const beams = pg.locator('[data-testid="chest-set-zs-w-beams"]');
    if ((await beams.locator('[data-testid="chest-item-zs-w-w8x10"]').count()) === 0) await beams.locator('header button').first().click();
    await pg.waitForTimeout(300);
    // Symbol / Detail per set.
    await pg.locator('[data-testid="chest-set-view-zs-w-beams"]').click();
    await pg.locator('[data-testid="chest-set-view-list-zs-w-beams"]').click();
    await pg.waitForTimeout(400);
    const storedView = await pg.evaluate(() => { try { return (JSON.parse(localStorage.getItem('takeoff.toolChest.v2') || '[]').find((s) => s.id === 'zs-w-beams') || {}).view || null; } catch { return 'error'; } });
    await pg.locator('[data-testid="chest-set-view-zs-w-beams"]').click();
    const detailOn = await pg.locator('[data-testid="chest-set-view-list-zs-w-beams"]').getAttribute('aria-checked');
    await pg.keyboard.press('Escape');
    await pg.waitForTimeout(200);
    check('Tool Chest: a set switches to Detail view on its own and keeps it', storedView === 'list' && detailOn === 'true', `stored ${storedView}, checked ${detailOn}`);
    check('Tool Chest: Esc closes the Symbol / Detail menu', (await pg.locator('[data-testid="chest-set-view-menu-zs-w-beams"]').count()) === 0);
    await pg.waitForTimeout(300);
    // A beam tool draws a continuous polyline (like the wall tools).
    await pg.locator('[data-testid="chest-item-zs-w-w8x10"]').first().click();
    await pg.waitForTimeout(300);
    const before0 = (await allMarks()).length;
    let b = await ov();
    const yLine = b.y + b.h * 0.55;
    for (const fx of [0.25, 0.4, 0.55]) { await pg.mouse.click(b.x + b.w * fx, yLine); await pg.waitForTimeout(250); }
    await applyScaleIfAsked();
    await pg.keyboard.press('Enter');
    await pg.waitForTimeout(700);
    await applyScaleIfAsked();
    let ms = await allMarks();
    const beam = ms.find((m) => !ms.slice(0, before0).some((x) => x.id === m.id) && m.type === 'polyline');
    check('Tool Chest: a beam tool draws one continuous line through every click', !!beam && beam.points.length === 3, beam ? `${beam.type}, ${beam.points.length} points` : `markups ${before0} -> ${ms.length}: ${ms.slice(before0).map((m) => `${m.type}/${m.points.length}`).join(', ')}`);
    // Right-click finishes the markup in progress (the tool goes back to
    // Select after each markup unless locked, so arm it again).
    await pg.locator('[data-testid="chest-item-zs-w-w8x10"]').first().click();
    await pg.waitForTimeout(300);
    const before1 = ms.length;
    b = await ov();
    const yLine2 = b.y + b.h * 0.75;
    await pg.mouse.click(b.x + b.w * 0.25, yLine2); await pg.waitForTimeout(250);
    await pg.mouse.click(b.x + b.w * 0.4, yLine2); await pg.waitForTimeout(250);
    const toolNow = await pg.evaluate(() => [...document.querySelectorAll('[data-strip-tool][aria-pressed="true"]')].map((e) => e.getAttribute('data-strip-tool')).join(','));
    await pg.mouse.click(b.x + b.w * 0.5, yLine2, { button: 'right' });
    await pg.waitForTimeout(700);
    ms = await allMarks();
    check('right-click ends the markup in progress', ms.length === before1 + 1 && ms[ms.length - 1].points.length === 2, `markups ${before1} -> ${ms.length}, tool ${toolNow || 'none pressed'}`);
    // Select tool, empty spot: the browser's own menu is blocked.
    await pg.keyboard.press('Escape');
    await pg.locator('[data-strip-tool="select"]').first().click();
    await pg.waitForTimeout(300);
    const blocked = await pg.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return el ? !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })) : false;
    }, [b.x + b.w * 0.9, b.y + b.h * 0.1]);
    check('right-click on an empty spot never opens the browser menu', blocked);
    // Resume markup: the markup stays as it was, continues, and the tool goes back.
    if (beam) {
      b = await ov();
      const lp = { x: b.x + b.w * 0.33, y: yLine };
      await pg.mouse.move(lp.x - 5, lp.y);
      await pg.mouse.move(lp.x, lp.y, { steps: 3 });
      await pg.waitForTimeout(200);
      await pg.mouse.click(lp.x, lp.y, { button: 'right' });
      await pg.waitForTimeout(300);
      const canResume = (await pg.locator('[data-testid="context-resume-markup"]').count()) > 0;
      if (canResume) {
        await pg.locator('[data-testid="context-resume-markup"]').click();
        await pg.waitForTimeout(300);
        await pg.mouse.move(b.x + b.w * 0.65, yLine, { steps: 4 });
        await pg.waitForTimeout(250);
        const stillThere = (await allMarks()).some((m) => m.id === beam.id);
        await pg.mouse.click(b.x + b.w * 0.7, yLine);
        await pg.waitForTimeout(250);
        await pg.keyboard.press('Enter');
        await pg.waitForTimeout(700);
        const after = (await allMarks()).find((m) => m.id === beam.id);
        check('Resume markup: continues the same markup', stillThere && !!after && after.points.length === 4, after ? `${after.points.length} points` : 'markup gone');
        const selBack = await pg.locator('[data-strip-tool="select"]').first().getAttribute('aria-pressed');
        check('Resume markup: goes back to the tool used before', selBack === 'true', `select pressed: ${selBack}`);
      } else {
        check('Resume markup: continues the same markup', false, 'no Resume item in the right-click menu');
      }
    }
    // Area and Subtract (cut-out): finishing goes back to Select; a cut-out
    // drawn outside every area stands on its own (never joins the selected area).
    {
      await pg.keyboard.press('Escape');
      await pg.locator('[data-strip-tool="select"]').first().click();
      await pg.waitForTimeout(200);
      b = await ov();
      const at = (fx, fy) => [b.x + b.w * fx, b.y + b.h * fy];
      const tap = async (fx, fy) => {
        const [x, y] = at(fx, fy);
        if (process.env.PDF_SMOKE_DEBUG) console.log('   debug tap', fx, fy, await pg.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${String(e.className).slice(0, 50)} ${e.getAttribute('data-testid') || ''}` : 'none'; }, [x, y]));
        await pg.mouse.click(x, y);
        await pg.waitForTimeout(200);
      };
      const pressedTool = () => pg.evaluate(() => [...document.querySelectorAll('[data-strip-tool][aria-pressed="true"]')].map((e) => e.getAttribute('data-strip-tool')).join(','));
      const ids0 = new Set((await allMarks()).map((m) => m.id));
      await pg.locator('[data-strip-tool="area"]').first().click();
      await pg.waitForTimeout(200);
      for (const [fx, fy] of [[0.05, 0.3], [0.18, 0.3], [0.18, 0.45], [0.05, 0.45]]) await tap(fx, fy);
      await pg.keyboard.press('Enter');
      await pg.waitForTimeout(700);
      const apA = pg.locator('button', { hasText: 'Apply Scale' }).first();
      if (await apA.count()) { await apA.click(); await pg.waitForTimeout(600); }
      const area = (await allMarks()).find((m) => !ids0.has(m.id) && m.type === 'area');
      const afterArea = await pressedTool();
      check('Area: finishing the area goes back to Select', !!area && afterArea === 'select', `area ${area ? 'drawn' : 'missing'}, tool ${afterArea || 'none'}`);
      if (area) {
        // "+" add-point handles are off normally; right-click > Add points turns them on.
        await tap(0.115, 0.375); // select the area
        await tap(0.115, 0.3); // click the middle of its top edge
        const plain = (await allMarks()).find((m) => m.id === area.id);
        check('Add points is off by default: clicking an edge adds no point', !!plain && plain.points.length === 4, `${plain?.points.length ?? 0} points`);
        {
          const [x, y] = at(0.115, 0.375);
          // Hover first, as a user does: the menu opens for the markup under the cursor.
          await pg.mouse.move(x - 6, y);
          await pg.mouse.move(x, y, { steps: 3 });
          await pg.waitForTimeout(250);
          await pg.mouse.click(x, y, { button: 'right' });
          await pg.waitForTimeout(300);
        }
        if (process.env.PDF_SMOKE_DEBUG) console.log('   debug menu', await pg.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.getAttribute('data-testid') || e.textContent.trim().slice(0, 20)).join(' | ')));
        const addItem = pg.locator('[data-testid="context-add-points"]');
        if (await addItem.count()) {
          await addItem.first().click();
          await pg.waitForTimeout(300);
          await tap(0.115, 0.3);
          await pg.waitForTimeout(300);
          const grown = (await allMarks()).find((m) => m.id === area.id);
          check('right-click > Add points: clicking an edge adds a point there', !!grown && grown.points.length === 5, `${grown?.points.length ?? 0} points`);
          await pg.keyboard.press('Escape');
          await pg.waitForTimeout(200);
        } else check('right-click > Add points: clicking an edge adds a point there', false, 'no Add points item in the right-click menu');
        await tap(0.115, 0.375); // select the area
        const cut = pg.locator('[data-strip-tool="polygonCutout"]').first();
        if (await cut.count()) {
          await cut.click();
          await pg.waitForTimeout(200);
          for (const [fx, fy] of [[0.8, 0.3], [0.92, 0.3], [0.86, 0.42]]) await tap(fx, fy);
          await pg.keyboard.press('Enter');
          await pg.waitForTimeout(700);
          const all = await allMarks();
          const own = all.find((m) => !ids0.has(m.id) && m.id !== area.id && m.type === 'area' && m.isDeduction);
          const host = all.find((m) => m.id === area.id);
          const afterCut = await pressedTool();
          check('Subtract drawn outside every area stands on its own (old area untouched)', !!own && !!host && !(host.holes && host.holes.length), `own ${own ? 'yes' : 'no'}, old area holes ${host?.holes?.length ?? 0}`);
          check('Subtract: finishing goes back to Select', afterCut === 'select', `tool ${afterCut || 'none'}`);
        } else check('Subtract drawn outside every area stands on its own (old area untouched)', false, 'Polygon Cutout tool not in the strip');
      }
      for (let i = 0; i < 4 && (await allMarks()).some((m) => !ids0.has(m.id)); i++) {
        await pg.keyboard.press('Control+z');
        await pg.waitForTimeout(300);
      }
    }
    await pg.close();
  } catch (e) {
    check('first screen / thumbnail checks finished', false, e.message.slice(0, process.env.PDF_SMOKE_DEBUG ? 1500 : 200));
  }
  check('no browser errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed);
})();
