import { test, expect } from '@playwright/test';

const admin = { id: 'admin-1', name: 'Test Admin', department_id: 'ISOC', role: 'admin' };
const staff = [
  { id: 'admin-1', name: 'Test Admin', department_id: 'ISOC', role: 'admin', pin_set: 1 },
  { id: 'staff-2', name: 'Test Operator', department_id: 'ISOC', role: 'staff', pin_set: 1 },
  { id: 'staff-3', name: 'Night Controller', department_id: 'ISOC', role: 'staff', pin_set: 1 },
];

async function installIsolatedApi(page, role = 'admin') {
  let authenticated = false;
  let loginAttempts = 0;
  const currentUser = role === 'admin' ? admin : {
    id: 'staff-2', name: 'Test Operator', department_id: 'ISOC', role: 'staff',
  };

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();

    if (path === '/api/auth/me' && method === 'GET') {
      if (!authenticated) {
        await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Unauthorized' }) });
      } else {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(currentUser) });
      }
      return;
    }
    if (path === '/api/auth/people' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(staff) });
      return;
    }
    if (path === '/api/auth/login' && method === 'POST') {
      loginAttempts++;
      authenticated = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      return;
    }
    if (path === '/api/staff' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(staff) });
      return;
    }
    if (path === '/api/leave' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      return;
    }
    if (path === '/api/schedules' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      return;
    }
    if (path === '/api/swap-requests' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      return;
    }
    if (path === '/api/workforce/overview' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ staff: [], qualifications: [], departments: [] }),
      });
      return;
    }
    if ([
      '/api/workforce/duty-rota',
      '/api/workforce/shift-exceptions',
      '/api/workforce/relief-assignments',
    ].includes(path) && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      return;
    }

    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  return { getLoginAttempts: () => loginAttempts };
}

test('login screen loads directory and rejects a malformed PIN before network login', async ({ page }) => {
  const api = await installIsolatedApi(page);
  await page.goto('/');
  await expect(page.getByLabel('Who are you?')).toContainText('Test Admin');
  await page.locator('#pinInput').fill('123');
  await page.locator('#loginBtn').click();
  await expect(page.locator('#loginError')).toContainText('exactly 6 digits');
  expect(api.getLoginAttempts()).toBe(0);
  await expect(page.locator('#loginScreen')).toBeVisible();
});

test('admin can sign in, navigate to staff management, and filter the directory at each viewport', async ({ page }, testInfo) => {
  await installIsolatedApi(page, 'admin');
  const isMobile = page.viewportSize().width <= 768;
  await page.goto('/');
  await page.locator('#pinInput').fill('123456');
  await page.locator('#loginBtn').click();

  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('#workspaceHero')).toBeVisible();
  await expect(page.locator('#toastContainer .toast')).toHaveCount(0);
  const toastGeometry = await page.evaluate(() => {
    const container = document.querySelector('#toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast toast-warning';
    toast.innerHTML = '<span class="toast-icon" aria-hidden="true">!</span><span>Example warning: review a roster exception before publishing this schedule.</span>';
    container.appendChild(toast);
    const containerBox = container.getBoundingClientRect();
    const toastBox = toast.getBoundingClientRect();
    const result = {
      containerHeight: containerBox.height,
      toastHeight: toastBox.height,
      toastWidth: toastBox.width,
      viewportWidth: window.innerWidth,
    };
    toast.remove();
    return result;
  });
  expect(toastGeometry.containerHeight).toBeLessThan(140);
  expect(toastGeometry.toastHeight).toBeLessThan(120);
  expect(toastGeometry.toastWidth).toBeLessThanOrEqual(toastGeometry.viewportWidth);
  await expect(page.locator('#workspaceTitle')).toHaveText('Every shift, accounted for.');
  await expect(page.locator('#heroDepartment')).toHaveText('ISOC');
  await expect(page.locator('#heroStaffCount')).toHaveText('3');
  await expect(page.locator('#heroAssignmentCount')).toHaveText('0');
  await expect(page.locator('#meName')).toHaveText('Test Admin');
  await expect(page.locator('#tab-team')).toBeVisible();

  if (isMobile) {
    // Assert the first viewport before any tab interaction scrolls the page.
    await page.evaluate(() => {
      document.documentElement.style.scrollBehavior = 'auto';
      window.scrollTo(0, 0);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    const layout = await page.evaluate(() => {
      const bounds = selector => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const box = node.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom };
      };
      return {
        header: bounds('#app > header'),
        nav: bounds('.mobile-nav'),
        hero: bounds('#workspaceHero'),
        heroHeight: document.querySelector('#workspaceHero').getBoundingClientRect().height,
        themeWidth: document.querySelector('#themeSelect').getBoundingClientRect().width,
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      };
    });
    expect(layout.header).not.toBeNull();
    expect(layout.nav).not.toBeNull();
    expect(layout.hero).not.toBeNull();
    expect(Math.abs(layout.header.top)).toBeLessThanOrEqual(1);
    expect(layout.nav.top).toBeGreaterThanOrEqual(layout.header.bottom - 1);
    expect(layout.hero.top).toBeGreaterThanOrEqual(layout.nav.bottom - 1);
    expect(layout.heroHeight).toBeLessThanOrEqual(300);
    expect(layout.themeWidth).toBeGreaterThanOrEqual(82);
    expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
  }

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.screenshot({
    path: testInfo.outputPath(isMobile ? 'admin-mobile-workspace.png' : 'admin-desktop-workspace.png'),
    fullPage: false,
  });

  await page.locator(isMobile ? '.mobile-nav [data-tab="staff"]' : 'aside [data-tab="staff"]').click();
  await expect(page.locator('#tab-staff')).toBeVisible();
  await expect(page.locator('#workspaceHero')).toBeHidden();
  await expect(page.locator('#mainContent > .controls-bar')).toBeHidden();
  await expect(page.locator('#staffTableBody tr')).toHaveCount(3);
  const staffToolbar = await page.evaluate(() => {
    const panel = document.querySelector('#tab-staff .panel-header').getBoundingClientRect();
    const searchNode = document.querySelector('#staffSearch');
    const search = searchNode.getBoundingClientRect();
    const style = getComputedStyle(searchNode);
    const add = document.querySelector('#addStaffBtn').getBoundingClientRect();
    return {
    panelRight: panel.right, searchRight: search.right, addLeft: add.left, addRight: add.right,
    searchBackground: style.backgroundColor, searchColor: style.color,
    searchBorderColor: style.borderTopColor, searchAppearance: style.appearance,
    };
  });
  expect(staffToolbar.searchRight).toBeLessThanOrEqual(staffToolbar.addLeft + 1);
  expect(staffToolbar.addRight).toBeLessThanOrEqual(staffToolbar.panelRight - 4);
    expect(staffToolbar.searchBackground).toBe('rgb(17, 28, 41)');
    expect(staffToolbar.searchColor).toBe('rgb(237, 243, 250)');
    expect(staffToolbar.searchBorderColor).toBe('rgba(160, 181, 208, 0.23)');
    expect(staffToolbar.searchAppearance).toBe('none');

  await page.locator('#staffSearch').fill('Night Controller');
  await expect(page.locator('#staffTableBody tr:visible')).toHaveCount(1);
  await expect(page.locator('#staffTableBody tr:visible')).toContainText('Night Controller');

  if (isMobile) {
    await expect(page.locator('aside')).toBeHidden();
    await expect(page.locator('.mobile-nav')).toBeVisible();
    await expect(page.locator('.mobile-nav')).toHaveCSS('display', 'flex');
    const touchTargets = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      return {
        staffTab: box('.mobile-nav [data-tab="staff"]').height,
        theme: box('#themeSelect').height,
        logout: box('#logoutBtn').height,
        search: box('#staffSearch').height,
        searchFontSize: Number.parseFloat(getComputedStyle(document.querySelector('#staffSearch')).fontSize),
      };
    });
    expect(touchTargets.staffTab).toBeGreaterThanOrEqual(44);
    expect(touchTargets.theme).toBeGreaterThanOrEqual(44);
    expect(touchTargets.logout).toBeGreaterThanOrEqual(44);
    expect(touchTargets.search).toBeGreaterThanOrEqual(44);
    expect(touchTargets.searchFontSize).toBeGreaterThanOrEqual(16);
    const tableScroller = page.locator('#tab-staff .panel > div[style*="overflow-x:auto"]');
    await expect.poll(() => tableScroller.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    // Viewport capture avoids sticky header/nav being painted over earlier full-page content.
    await page.screenshot({ path: testInfo.outputPath('admin-mobile-staff-directory.png'), fullPage: false });
    await tableScroller.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await expect.poll(() => tableScroller.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
    await expect(page.locator('#staffTableBody tr:visible button').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('admin-mobile-staff-actions.png'), fullPage: false });
  } else {
    await expect(page.locator('aside')).toBeVisible();
    await expect(page.locator('.mobile-nav')).toBeHidden();
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.screenshot({ path: testInfo.outputPath('admin-desktop-staff-directory.png'), fullPage: false });
  }
});

test('staff account cannot see admin navigation or privileged controls', async ({ page }) => {
  await installIsolatedApi(page, 'staff');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.locator('#pinInput').fill('123456');
  await page.locator('#loginBtn').click();

  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('#meName')).toHaveText('Test Operator');
  await expect(page.locator('aside [data-tab="team"]')).toBeHidden();
  await expect(page.locator('aside [data-tab="staff"]')).toBeHidden();
  await expect(page.locator('#generateBtn')).toBeHidden();
  await expect(page.locator('#publishBtn')).toBeHidden();
  await expect(page.locator('#tab-mine')).toBeVisible();
});

test('theme system offers distinct palettes and remembers the selected theme', async ({ page }) => {
  await installIsolatedApi(page, 'admin');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.locator('#pinInput').fill('123456');
  await page.locator('#loginBtn').click();
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.getByLabel('Choose interface theme')).toBeVisible();
  await expect(page.locator('#themeSelect option')).toHaveCount(5);
  await page.locator('#themeSelect').selectOption('amethyst');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'amethyst');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('shiftsroute-theme'))).toBe('amethyst');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'amethyst');
  await expect(page.locator('#themeSelect')).toHaveValue('amethyst');
});
