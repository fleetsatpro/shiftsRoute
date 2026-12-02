import test from 'node:test';
import assert from 'node:assert/strict';
import { escHtml, safeShiftCode, safeStatus } from './public/ui-utils.js';

test('HTML escaping neutralizes text and attribute metacharacters', () => {
  assert.equal(escHtml(`<img src=x onerror="alert(1)">'&`), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;');
  assert.equal(escHtml(null), '');
});

test('rendering accepts only known shift codes and status values', () => {
  for (const code of ['D', 'N', 'DC', 'NC', 'O', 'L', 'PL', 'ML', 'SL', 'T', 'FSA']) assert.equal(safeShiftCode(code), code);
  assert.equal(safeShiftCode('<script>'), '?');
  assert.equal(safeStatus('published'), 'published');
  assert.equal(safeStatus('onmouseover=alert(1)'), 'unknown');
});

import { readFile } from 'node:fs/promises';

test('frontend is externally loaded, mobile navigable, and free of inline event handlers', async () => {
  const [html, app] = await Promise.all([
    readFile(new URL('./public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('./public/app.js', import.meta.url), 'utf8'),
  ]);
  assert.ok(html.includes('<script type="module" src="/app.js"></script>'));
  assert.ok(html.includes('class="mobile-nav"'));
  assert.ok(html.includes('id="teamMetrics"'));
  assert.ok(html.includes('id="staffSearch"'));
  assert.ok(html.includes('class="skip-link"'));
  assert.ok(html.includes('aria-modal="true"'));
  assert.doesNotMatch(app, /\bonclick\s*=/i);
});


test('schedule renderer uses a prototype-safe staff ID dictionary', async () => {
  const app = await readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  assert.match(app, /const byStaff = Object\.create\(null\);/);
});

test('dialogs support keyboard dismissal and focus containment', async () => {
  const app = await readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  assert.match(app, /e\.key === 'Escape'/);
  assert.match(app, /e\.key === 'Tab' && openDialog/);
  assert.match(app, /first\.focus\(\)/);
  assert.match(app, /last\.focus\(\)/);
});

test('premium theme system exposes five palettes, persists selection, and respects reduced motion', async () => {
  const [html, css, app] = await Promise.all([
    readFile(new URL('./public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('./public/precision.css', import.meta.url), 'utf8'),
    readFile(new URL('./public/app.js', import.meta.url), 'utf8'),
  ]);
  for (const theme of ['aurora', 'obsidian', 'amethyst', 'ember', 'arctic']) {
    assert.match(html, new RegExp('value="' + theme + '"'));
    if (theme !== 'aurora') assert.ok(css.includes('[data-theme="' + theme + '"]'));
  }
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(app, /localStorage\.setItem\('shiftsroute-theme'/);
  assert.match(app, /localStorage\.getItem\('shiftsroute-theme'/);
});


test('relief picker filters employees by their effective target-desk qualifications', async () => {
  const app = await readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  assert.match(app, /data-targets=/);
  assert.match(app, /targets\.includes\(department\)/);
  assert.match(app, /data-designation=/);
  assert.match(app, /data-relief-capable=/);
  assert.doesNotMatch(app, /staff_id === ['"]clinton-juma['"]/);
});


test('ShiftsRoute operations UI has one coherent stylesheet and unique navigation items', async () => {
  const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('./public/precision.css', import.meta.url), 'utf8');
  assert.equal(html.includes('<style'), false, 'all application styles must live in the single cached stylesheet');
  assert.equal(html.split('href="/precision.css"').length - 1, 1, 'load exactly one application stylesheet');
  assert.ok(html.indexOf('href="/precision.css"') > html.indexOf('<meta name="viewport"'));
  assert.doesNotMatch(html, /href="\/premium\.css"/, 'obsolete premium stylesheet must not compete with the precision system');
  const inputTags = html.split('<input ').slice(1).map(tag => tag.split('>')[0]);
  assert.ok(inputTags.every(tag => tag.includes('type=')), 'all inputs must declare an explicit semantic type');
  assert.ok(html.trimEnd().endsWith('</html>'));
  assert.doesNotMatch(html.slice(html.indexOf('</html>')), /<style/i);
  for (const tab of ['mine', 'myLeave', 'swaps', 'team', 'leave', 'staff', 'duty', 'hr']) {
    assert.equal((html.match(new RegExp('data-tab="' + tab + '"', 'g')) || []).length, 2, tab + ' should appear once in desktop and once in mobile navigation');
  }
  assert.match(html, /aria-label="Workspace navigation"/);
  assert.match(html, /class="nav-icon"/);
  assert.match(html, /ShiftsRoute/);
  assert.ok(css.includes('ShiftsRoute — complete application stylesheet'));
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /max-height:\s*min\(45vh,\s*360px\)/);
  assert.match(css, /font-size:\s*16px/);
  assert.ok(css.includes('input[type="search"] {'));
  assert.match(css, /appearance:\s*none/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /--green:\s*#(?:35|3a|40|42|43|45|49|4a|4b|50|54|59|5c|60|66|6a|72|7a|80|88|90)[0-9a-f]{4,6}/i);
});

test('workspace document title follows the active role-safe tab', async () => {
  const app = await readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  assert.match(app, /document\.title = `\$\{tabTitles\[tab\] \|\| 'Workforce'\} · ShiftsRoute`/);
  assert.match(app, /document\.body\.dataset\.workspace = tab/);
  assert.match(app, /document\.title = 'Sign in · ShiftsRoute'/);
  assert.match((await readFile(new URL('./public/precision.css', import.meta.url), 'utf8')), /body\[data-workspace\]:not\(\[data-workspace="team"\]\) #workspaceHero/);
});
