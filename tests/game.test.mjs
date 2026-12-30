import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, webkit } from 'playwright-core';

const gameKey = 'scorekeeper_game_state';
const settingsKey = 'scorekeeper_settings';
const url = new URL('../index.html', import.meta.url).href;
let browser;

before(async () => {
  const channel = process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome');
  browser = channel === 'webkit' ? await webkit.launch() : await chromium.launch({ channel });
});
after(async () => browser?.close());

// 每个测试使用独立的浏览器上下文，不访问用户的存档。
async function open(t, options = {}) {
  const page = await browser.newPage(options);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Windows 上的 WebKit 启动和刷新后首次交互可能有较长等待。
  page.setDefaultTimeout(browser.browserType() === webkit ? 45000 : 5000);
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(url);
  return page;
}

const read = (page, key = gameKey) => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const draft = page => page.locator('.round-input').evaluateAll(inputs => inputs.map(el => el.value));
const scores = page => page.locator('.player-score').allTextContents();

async function seed(page, value) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  await page.evaluate(([key, text]) => localStorage.setItem(key, text), [gameKey, raw]);
  await page.reload();
}

async function start(page) {
  await page.fill('#playerCount', '2');
  await page.click('#btnStart');
}

async function restore(page) {
  await page.reload();
  await page.click('#btnRestoreSave');
}

test('开局、人数下限、设置独立保存、新游戏清除回合与草稿', async t => {
  const page = await open(t);
  const name = '小"明<&>';
  await page.fill('#playerCount', '2');
  await page.locator('.player-name-input').first().fill(name);
  await page.fill('#targetScore', '66');
  assert.equal(await page.locator('.index').first().isDisabled(), true);
  await page.reload();
  assert.equal(await page.locator('.player-name-input').count(), 2);
  assert.equal(await page.locator('.player-name-input').first().inputValue(), name);
  assert.equal(await page.inputValue('#targetScore'), '66');
  assert.equal(await read(page), null);
  await page.click('#btnStart');
  assert.equal(await page.isDisabled('#btnUndo'), true);
  assert.deepEqual(await scores(page), ['0', '0']);
  await page.fill('.round-input', '4');
  await page.click('#btnSubmitRound');
  await page.fill('.round-input', '-');
  await page.click('#btnNewGame');
  await page.click('#btnConfirm');
  assert.equal(await read(page), null);
  assert.deepEqual(await read(page, settingsKey), { version: 1, names: [name, '玩家2'], target: 66 });
  await page.reload();
  await page.click('#btnStart');
  assert.deepEqual((await read(page)).rounds, []);
  assert.deepEqual(await draft(page), ['0', '0']);
});

test('全零回合、非法输入、骰子越界、归零与整数边界', async t => {
  const page = await open(t);
  await start(page);
  await page.click('#btnSubmitRound');
  assert.deepEqual((await read(page)).rounds, []);
  const inputs = page.locator('.round-input');
  await inputs.first().fill('2');
  for (const raw of ['', '-', '3.5', '1e2', '1000', '-1000']) {
    await inputs.last().fill(raw);
    await page.click('#btnSubmitRound');
    assert.deepEqual((await read(page)).draft, ['2', raw]);
    assert.deepEqual(await scores(page), ['0', '0']);
  }
  await inputs.first().fill('998');
  await page.click('[data-amount="5"]');
  assert.equal(await inputs.first().inputValue(), '998');
  await page.click('.btn-reset-round');
  assert.equal((await read(page)).draft[0], '0');
  await inputs.first().fill('+999');
  await inputs.last().fill('-999');
  await inputs.last().press('Enter');
  assert.deepEqual(await scores(page), ['999', '-999']);
  assert.deepEqual((await read(page)).draft, ['0', '0']);
});

test('手机触控切换单人加扣方向，保留其他玩家和已提交总分', async t => {
  const page = await open(t, { isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await start(page);
  const first = page.locator('.player-card').first();
  const toggle = first.locator('.btn-direction');
  const input = first.locator('input');
  await toggle.tap();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await first.locator('.round-label').textContent(), '本轮扣分');
  await first.getByRole('button', { name: '扣5 分' }).tap();
  await first.locator('[data-amount="2"]').tap();
  await page.locator('.player-card').last().locator('[data-amount="4"]').tap();
  assert.deepEqual(await draft(page), ['-7', '4']);
  await toggle.tap();
  assert.deepEqual(await draft(page), ['7', '4']);
  assert.deepEqual(await scores(page), ['0', '0']);
  await toggle.tap();
  await input.fill('999');
  await first.locator('[data-amount="1"]').tap();
  assert.deepEqual((await read(page)).draft, ['-999', '4']);
  await restore(page);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await first.locator('.btn-reset-round').tap();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await input.fill('-6');
  await first.locator('[data-amount="1"]').tap();
  await page.tap('#btnSubmitRound');
  assert.deepEqual(await scores(page), ['-7', '4']);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await page.tap('#btnUndo');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await draft(page), ['-7', '4']);
  await input.fill('3.5');
  await toggle.tap();
  assert.equal(await input.inputValue(), '3.5');
});

test('多人计分面板适配窄屏，骰子和归零不换行且触控区域足够大', async t => {
  const page = await open(t, { isMobile: true, hasTouch: true });
  await page.fill('#playerCount', '10');
  await page.locator('.player-name-input').last().fill('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, 20));
  await page.click('#btnStart');
  for (const width of [320, 359, 360, 390, 665, 666, 668, 680, 768, 1010, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.player-card')];
      const buttons = [...document.querySelectorAll('.player-card button, .btn-bottom')];
      const bar = document.querySelector('.bottom-bar').getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth > innerWidth ||
          cards.some(el => el.scrollWidth > el.clientWidth),
        small: buttons.some(el => el.offsetWidth < 44 || el.offsetHeight < 44),
        squareDice: [...document.querySelectorAll('.btn-dice')]
          .every(el => el.offsetWidth === el.offsetHeight),
        wrapped: cards.some(card => new Set([...card.querySelectorAll('.quick-actions button')]
          .map(el => el.offsetTop)).size > 1),
        visible: cards.filter(el => el.getBoundingClientRect().bottom <= bar.top).length,
      };
    });
    assert.equal(layout.overflow, false, String(width));
    assert.equal(layout.small, false, String(width));
    assert.equal(layout.squareDice, true, String(width));
    assert.equal(layout.wrapped, false, String(width));
    assert.ok(layout.visible >= 5, String(width));
  }
});

test('两人局卡片居中限宽，分数与标签、表头与记录按列对齐', async t => {
  const page = await open(t);
  await start(page);
  await page.fill('#round-0', '5');
  await page.fill('#round-1', '4');
  await page.click('#btnSubmitRound');
  for (const width of [320, 390, 768, 1548]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.player-card')];
      const center = el => {
        const rect = el.getBoundingClientRect();
        return rect.left + rect.width / 2;
      };
      const aligned = (a, b) => Math.abs(center(a) - center(b)) < 1;
      return {
        widths: cards.map(card => card.offsetWidth),
        centered: Math.abs(center(cards[0]) + center(cards[1]) - innerWidth) < 1,
        headerHeight: document.querySelector('.round-table thead').offsetHeight,
        crownInRing: document.querySelectorAll('.player-progress .crown').length === 1 &&
          aligned(document.querySelector('.crown'), document.querySelector('.progress-ring')),
        labels: cards.every(card =>
          aligned(card.querySelector('.score-total-label'), card.querySelector('.player-score')) &&
          aligned(card.querySelector('.round-label'), card.querySelector('.round-input'))),
        names: [...document.querySelectorAll('.table-player')].every((name, i) =>
          aligned(name, document.querySelectorAll('.cell-total')[i]) &&
          aligned(name, document.querySelectorAll('.progress-ring')[i])),
      };
    });
    if (width >= 768) assert.deepEqual(layout.widths, [340, 340]);
    assert.ok(layout.crownInRing && layout.headerHeight <= 60, JSON.stringify({ width, layout }));
    assert.ok(layout.centered && layout.labels && layout.names, JSON.stringify({ width, layout }));
  }
});

test('同名玩家、共同获胜、撤销后修改重提和结算恢复', async t => {
  const page = await open(t);
  for (const input of await page.locator('.player-name-input').all()) await input.fill('同名');
  await page.click('#btnStart');
  const inputs = page.locator('.round-input');
  await inputs.first().fill('50');
  await inputs.nth(1).fill('49');
  await inputs.last().fill('55');
  await page.click('#btnSubmitRound');
  assert.deepEqual(await page.locator('.overlay-score').allTextContents(), ['50 分', '55 分']);
  assert.equal(await page.locator('.winner').count(), 2);
  assert.equal(await inputs.nth(1).isDisabled(), true);
  assert.equal(await page.locator('.btn-direction').first().isDisabled(), true);
  await page.keyboard.press('Control+z');
  assert.equal((await read(page)).rounds.length, 1);
  await page.click('#btnDismissWin');
  await page.click('#btnUndo');
  assert.deepEqual((await read(page)).draft, ['50', '49', '55']);
  await restore(page);
  assert.deepEqual(await draft(page), ['50', '49', '55']);
  assert.deepEqual(await scores(page), ['0', '0', '0']);
  await inputs.last().fill('50');
  await page.click('#btnSubmitRound');
  assert.deepEqual(await page.locator('.overlay-score').allTextContents(), ['50 分', '50 分']);
  await restore(page);
  assert.equal(await page.isVisible('#winOverlay'), false);
  assert.equal(await page.locator('.winner').count(), 2);
  assert.equal(await page.isDisabled('#btnSubmitRound'), true);
});

test('刷新恢复有效与无效草稿，取消撤销保留输入', async t => {
  const page = await open(t);
  await start(page);
  await page.click('[data-amount="5"]');
  await page.click('#btnSubmitRound');
  await page.click('[data-amount="3"]');
  await page.locator('.round-input').last().fill('-');
  await restore(page);
  assert.deepEqual(await scores(page), ['5', '0']);
  assert.deepEqual(await draft(page), ['3', '-']);
  assert.equal(await page.locator('.round-input:invalid').count(), 1);
  await page.click('#btnUndo');
  await page.click('#btnCancel');
  assert.deepEqual(await draft(page), ['3', '-']);
  await page.keyboard.press('Control+z');
  await page.click('#btnConfirm');
  assert.deepEqual((await read(page)).draft, ['5', '0']);
  assert.deepEqual(await scores(page), ['0', '0']);
});

test('旧 history、字符串玩家和 M0 存档迁移，丢弃旧分数及胜者缓存', async t => {
  const page = await open(t);
  const players = [{ id: 7, name: '甲' }, { id: 9, name: '乙' }];
  const rounds = [{ changes: [0, 6] }, { changes: [-2, 0] }];
  const history = [{ playerIndex: 1, added: 6 }, { playerIndex: 0, added: -2 }];
  for (const old of [{ history }, { rounds }, { rounds, players }]) {
    await seed(page, { target: 50, players: ['甲', '乙'], scores: [99, 0], winner: '甲', ...old });
    await page.click('#btnRestoreSave');
    assert.deepEqual(await scores(page), ['-2', '6']);
    const saved = await read(page);
    assert.deepEqual(saved, {
      version: 1, target: 50, rounds, draft: ['0', '0'],
      players: old.players || [{ id: 1, name: '甲' }, { id: 2, name: '乙' }],
    });
    await restore(page);
    assert.deepEqual(await scores(page), ['-2', '6']);
    assert.equal(await page.isDisabled('#btnSubmitRound'), false);
    await page.click('#btnUndo');
    assert.deepEqual(await scores(page), ['0', '6']);
  }
});

test('损坏或未来版本的存档不会静默覆盖', async t => {
  const page = await open(t);
  const player = { id: 1, name: '甲' };
  const base = { version: 1, players: [player, { id: 2, name: '乙' }], target: 50, rounds: [], draft: ['0', '0'] };
  for (const data of [
    '{', { ...base, version: 2 }, { ...base, target: 0 }, { ...base, players: [player, player] },
    { ...base, draft: ['0'] }, { ...base, draft: [0, 0] },
    { ...base, rounds: [{ changes: [0] }] }, { ...base, rounds: [{ changes: [1, 1000] }] },
    { ...base, rounds: [{ changes: [50, 0] }, { changes: [1, 1] }] },
    { target: 50, players: ['甲', '乙'], history: [{ playerIndex: 2, added: 1 }] },
  ]) {
    await seed(page, data);
    assert.match(await page.textContent('#saveWarning'), /损坏/);
    assert.equal(await page.isVisible('#restoreOverlay'), false);
    await page.click('#btnStart');
    await page.click('#btnCancel');
    assert.equal(await page.evaluate(k => localStorage.getItem(k), gameKey),
      typeof data === 'string' ? data : JSON.stringify(data));
  }
});

test('放弃旧存档时保留独立的玩家与目标设置', async t => {
  const page = await open(t);
  await page.fill('#targetScore', '67');
  await page.locator('.player-name-input').first().fill('新玩家');
  const settings = await read(page, settingsKey);
  await seed(page, { players: ['甲', '乙'], target: 88, rounds: [{ changes: [3, 1] }] });
  await page.click('#btnDiscardSave');
  assert.equal(await read(page), null);
  assert.deepEqual(await read(page, settingsKey), settings);
  await page.reload();
  assert.equal(await page.locator('.player-name-input').first().inputValue(), '新玩家');
  assert.equal(await page.inputValue('#targetScore'), '67');
  assert.equal(await page.isVisible('#restoreOverlay'), false);
});

test('浏览器禁止本地存储时仍能开局、计分和撤销', async t => {
  const page = await open(t);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('blocked', 'SecurityError'); },
    });
  });
  await page.reload();
  assert.match(await page.textContent('#saveWarning'), /无法读取/);
  assert.match(await page.textContent('#settingsWarning'), /无法读取/);
  await start(page);
  await page.click('#btnConfirm');
  await page.click('[data-amount="2"]');
  await page.click('#btnSubmitRound');
  assert.match(await page.textContent('#saveWarning'), /保存失败/);
  assert.deepEqual(await scores(page), ['2', '0']);
  await page.click('#btnUndo');
  assert.deepEqual(await draft(page), ['2', '0']);
  await page.click('#btnNewGame');
  await page.click('#btnConfirm');
  assert.match(await page.textContent('#saveWarning'), /无法清除/);
});

test('模拟存储写入失败，提示用户并保留内存中的计分，写入恢复后补存', async t => {
  const page = await open(t);
  await start(page);
  await page.evaluate(() => {
    window.originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  });
  await page.fill('.round-input', '7');
  await page.click('#btnSubmitRound');
  assert.deepEqual(await scores(page), ['7', '0']);
  assert.match(await page.textContent('#saveWarning'), /保存失败/);
  assert.deepEqual((await read(page)).rounds, []);
  await page.evaluate(() => { Storage.prototype.setItem = window.originalSetItem; });
  await page.fill('.round-input', '8');
  assert.equal(await page.textContent('#saveWarning'), '');
  await restore(page);
  assert.deepEqual(await scores(page), ['7', '0']);
  assert.deepEqual(await draft(page), ['8', '0']);
});

test('键盘删除、弹窗取消与焦点恢复，Esc 不会丢弃存档', async t => {
  const page = await open(t);
  const active = () => page.evaluate(() => document.activeElement.id);
  const remove = page.getByRole('button', { name: '删除玩家 2', exact: true });
  await remove.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await remove.textContent(), '2');
  await remove.press('Enter');
  await page.keyboard.press('Space');
  assert.equal(await page.inputValue('#playerCount'), '2');
  assert.equal(await page.locator('.player-name-input').nth(1).evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await active(), 'gameInfo');
  await page.fill('#round-0', '6');
  await page.keyboard.press('Enter');
  assert.equal(await active(), 'round-0');
  await page.locator('#btnNewGame').press('Enter');
  assert.equal(await active(), 'btnCancel');
  await page.keyboard.press('Control+z');
  assert.equal((await read(page)).rounds.length, 1);
  await page.keyboard.press('Escape');
  assert.equal(await active(), 'btnNewGame');
  await page.reload();
  assert.equal(await active(), 'btnRestoreSave');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.id === 'btnStart');
  assert.equal((await read(page)).rounds.length, 1);
  await page.keyboard.press('Enter');
  await page.click('#btnRestoreSave');
  assert.deepEqual(await scores(page), ['6', '0']);
});

test('触控窄屏和桌面回合表双向滚动时固定表头、回合列和左上角', async t => {
  const page = await open(t, { isMobile: true, hasTouch: true });
  const players = Array.from({ length: 10 }, (_, i) => '玩家' + (i + 1));
  const rounds = Array.from({ length: 25 }, () => ({ changes: players.map((_, i) => i - 5) }));
  await seed(page, { players, rounds, target: 500 });
  await page.tap('#btnRestoreSave');
  for (const [width, height] of [[320, 640], [844, 390], [1024, 800]]) {
    await page.setViewportSize({ width, height });
    const region = page.locator('#tableWrap');
    await region.scrollIntoViewIfNeeded();
    const layout = await region.evaluate(el => {
      el.scrollTo(0, 0);
      const header = el.querySelector('thead th:nth-child(3)');
      const first = el.querySelector('tbody th');
      const corner = el.querySelector('thead th');
      const top = header.getBoundingClientRect().top;
      const left = first.getBoundingClientRect().left;
      const start = corner.getBoundingClientRect();
      el.scrollTo(190, 150);
      const end = corner.getBoundingClientRect();
      return {
        x: el.scrollLeft, y: el.scrollTop, height: el.offsetHeight,
        fixed: header.getBoundingClientRect().top === top &&
          first.getBoundingClientRect().left === left && start.top === end.top && start.left === end.left,
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    assert.ok(layout.fixed && layout.y > 0 && !layout.overflow, JSON.stringify(layout));
    assert.ok(layout.height <= height * .53);
    if (width < 900) assert.ok(layout.x > 0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#tableWrap').evaluate(el => el.scrollTo(120, 120));
  await page.fill('#round-0', '1');
  await page.tap('#btnSubmitRound');
  assert.deepEqual(await page.locator('#tableWrap').evaluate(el => [el.scrollLeft, el.scrollTop]), [120, 0]);
  assert.equal(await page.locator('tbody th').first().textContent(), '26');
});

test('液态玻璃仅覆盖三类面板，主题切换时输入框、表头和回合列仍为实底', async t => {
  const page = await open(t, { colorScheme: 'light', reducedMotion: 'reduce' });
  const enabled = await page.evaluate(() =>
    CSS.supports('(backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))') &&
    !matchMedia('(prefers-reduced-transparency: reduce)').matches);
  const panels = async glass => {
    const styles = await page.evaluate(() => {
      const style = selector => getComputedStyle(document.querySelector(selector));
      const blur = s => s.backdropFilter || s.webkitBackdropFilter || 'none';
      const cards = ['.setup', '.player-card', '.round-history'].map(style);
      const solid = ['.setup input', '.game-info', '.round-table thead th', '.round-table tbody th',
        '.round-input-group', '.bottom-bar'].map(style);
      return {
        blur: cards.map(blur),
        transparent: cards.map(s => s.backgroundColor.startsWith('rgba(')),
        lenses: [...document.querySelectorAll('.glass-lens')].map(el => getComputedStyle(el).display),
        solid: solid.every(s => blur(s) === 'none' && s.backgroundColor.startsWith('rgb(')),
        tint: cards[0].backgroundColor,
      };
    });
    assert.deepEqual(styles.blur, glass ? ['blur(18px)', 'blur(12px)', 'blur(12px)'] : Array(3).fill('none'));
    assert.deepEqual(styles.transparent, Array(3).fill(glass));
    assert.deepEqual(styles.lenses, Array(4).fill(glass ? 'block' : 'none'));
    assert.ok(styles.solid);
    return styles.tint;
  };
  await start(page);
  await page.fill('#round-0', '46');
  await page.click('#btnSubmitRound');
  const light = await panels(enabled);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('html[data-theme="dark"]');
  assert.notEqual(await panels(enabled), light);
  if (browser.browserType() === chromium) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    await panels(false);
  }
  assert.deepEqual(await scores(page), ['46', '0']);
});

test('液态玻璃的高光随指针移动，触控取消或减少动效时复位，不影响掷骰', async t => {
  const page = await open(t, { reducedMotion: 'no-preference', hasTouch: true });
  await start(page);
  const card = page.locator('.player-card').first();
  const lens = card.locator('.glass-lens');
  if (!(await lens.isVisible())) return t.skip('此环境使用实底');
  assert.equal(await lens.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
  assert.match(await lens.evaluate(el => getComputedStyle(el).backgroundImage), /radial-gradient/);
  assert.match(await lens.evaluate(el => {
    const edge = getComputedStyle(el, '::after');
    return edge.maskImage || edge.webkitMaskImage;
  }), /linear-gradient/);
  const box = await card.boundingBox();
  const glint = () => lens.evaluate(el => parseFloat(getComputedStyle(el).getPropertyValue('--glint-x')));
  const initial = await glint();
  await page.mouse.move(box.x + box.width * .84, box.y + 10);
  await page.waitForFunction(() => {
    const el = document.querySelector('.glass-lens.lit');
    return el && parseFloat(getComputedStyle(el).getPropertyValue('--glint-x')) > 80;
  });
  await page.mouse.move(0, 0);
  await page.waitForFunction(x => parseFloat(getComputedStyle(document.querySelector('.player-card .glass-lens'))
    .getPropertyValue('--glint-x')) === x, initial);
  const touch = { pointerType: 'touch', isPrimary: true, clientX: box.x + box.width / 2, clientY: box.y + 15 };
  await card.dispatchEvent('pointerdown', touch);
  assert.ok(Math.abs(await glint() - 50) < 1);
  await card.dispatchEvent('pointercancel', touch);
  assert.equal(await page.locator('.glass-lens.lit').count(), 0);
  await card.locator('[data-amount="3"]').tap();
  assert.deepEqual(await draft(page), ['3', '0']);
  assert.equal(await page.locator('.glass-lens.lit').count(), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('html[data-reduced]');
  await page.mouse.move(box.x + box.width * .84, box.y + 10);
  assert.equal(await glint(), initial);
  assert.equal(await page.locator('.glass-lens.lit').count(), 0);
});

test('显示设置跟随系统并单独保存，减少动态效果同时关闭得分与弹窗动画', async t => {
  const page = await open(t, { colorScheme: 'dark', reducedMotion: 'reduce' });
  const root = page.locator('html');
  assert.equal(await root.getAttribute('data-theme'), 'dark');
  await page.click('#btnAppearance');
  assert.equal(await page.locator('#appearanceDialog').evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.getByRole('radio', { name: '浅色' }).check();
  await page.check('#reduceMotion');
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  assert.equal(await root.getAttribute('data-theme'), 'light');
  assert.equal(await root.getAttribute('data-reduced'), '');
  await start(page);
  await page.fill('#round-0', '7');
  await page.click('#btnAppearance');
  await page.getByRole('radio', { name: '深色' }).check();
  await page.keyboard.press('Escape');
  assert.deepEqual(await draft(page), ['7', '0']);
  await page.click('#btnSubmitRound');
  assert.equal(await page.evaluate(() => document.getAnimations().filter(a => a.id.startsWith('round-')).length), 0);
});

test('战绩复制只含已提交总分，结算标记每位胜者，剪贴板被拒绝时可手动复制', async t => {
  const page = await open(t);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async text => { window.copied = text; } },
    });
  });
  await page.fill('#playerCount', '2');
  for (const input of await page.locator('.player-name-input').all()) await input.fill('同名');
  await page.click('#btnStart');
  await page.fill('#round-0', '-3');
  await page.click('#btnSubmitRound');
  await page.fill('#round-0', '53');
  await page.fill('#round-1', '58');
  await page.click('#roundHistory .btn-copy');
  const text = await page.evaluate(() => window.copied);
  assert.match(text, /进行中/);
  assert.match(text, /1\. 同名\s+-3 分/);
  assert.doesNotMatch(text, /53|58/);
  await page.click('#btnSubmitRound');
  await page.click('#winOverlay .btn-copy');
  const result = await page.evaluate(() => window.copied);
  assert.match(result, /1\. 同名\s+50 分 🏆 获胜/);
  assert.match(result, /2\. 同名\s+58 分 🏆 获胜/);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
  await page.click('#winOverlay .btn-copy');
  await page.waitForSelector('#copyDialog[open]');
  assert.equal(await page.inputValue('#copyText'), result);
  assert.ok(await page.locator('#copyText').evaluate(el => el.selectionEnd === el.value.length));
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#winOverlay'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.id === 'btnUndo');
});

test('六面骰子按指定点数落地，蓝红特效不遮挡按钮或抢焦点', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  await start(page);
  const dice = page.locator('.player-card').first().locator('.btn-dice');
  const faces = await dice.evaluateAll(buttons => buttons.map(btn =>
    [...btn.querySelectorAll('.dice-face')].map(face => face.querySelectorAll('.dot').length)));
  assert.deepEqual(faces.map(values => values[0]), [1, 2, 3, 4, 5]);
  for (const [front, right, back, left, top, bottom] of faces) {
    assert.deepEqual([front + back, right + left, top + bottom], [7, 7, 7]);
  }
  // 内衬在静止、翻滚及落地时始终闭合，不随 rolling 类切换。
  const closed = () => dice.last().locator('.dice-face').evaluateAll(sides => sides.every(side => {
    const lining = getComputedStyle(side, '::before');
    const face = new DOMMatrix(getComputedStyle(side).transform);
    const radius = Math.hypot(face.m41, face.m42, face.m43);
    const depth = new DOMMatrix(lining.transform).m43;
    return lining.content !== 'none' && lining.borderTopLeftRadius === '0px' &&
      Math.abs(parseFloat(lining.width) - 2 * (radius + depth)) < .01;
  }));
  assert.ok(await closed());
  const layer = page.locator('#motionLayer');
  assert.equal(await layer.getAttribute('aria-hidden'), 'true');
  assert.equal(await layer.evaluate(el => getComputedStyle(el).pointerEvents), 'none');

  const one = dice.first();
  await one.hover({ position: { x: 36, y: 8 } });
  assert.ok(await one.evaluate(btn => parseFloat(btn.style.getPropertyValue('--yaw')) > 0));
  await page.waitForFunction(() => {
    const style = getComputedStyle(document.querySelector('.dice-tilt'));
    return parseFloat(style.scale) > 1.07 && parseFloat(style.translate.split(' ')[1]) < -2;
  });
  const tilt = one.locator('.dice-tilt');
  const lifted = await tilt.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m31);
  await page.mouse.move(0, 0);
  const release = await tilt.evaluate(el => {
    const angle = el.getAnimations().find(a => a.transitionProperty === 'transform');
    angle.pause();
    const duration = angle.effect.getTiming().duration;
    angle.currentTime = duration * .55;
    const overshoot = new DOMMatrix(getComputedStyle(el).transform).m31;
    angle.finish();
    return { duration, overshoot, rest: new DOMMatrix(getComputedStyle(el).transform).m31 };
  });
  assert.ok(release.duration <= 300);
  assert.ok(lifted > 0 && release.overshoot < -lifted * .6);
  assert.ok(Math.abs(release.rest) < .001);
  await one.hover({ position: { x: 8, y: 36 } });
  await page.mouse.down();
  await page.waitForFunction(() => {
    const tilt = document.querySelector('.dice-tilt');
    return new DOMMatrix(getComputedStyle(tilt).transform).m11 < .94;
  });
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await layer.waitFor({ state: 'hidden' });
  assert.deepEqual(await draft(page), ['1', '0']);
  await page.click('.btn-reset-round');

  // 固定动画时刻采样画布，避免依赖浏览器帧率或截图时机。
  for (const deduct of [false, true]) {
    if (deduct) await page.click('.btn-direction');
    await dice.last().evaluate(btn => {
      btn.focus();
      btn.click();
      btn.querySelector('.dice-cube').getAnimations()[0].pause();
    });
    assert.ok(await closed());
    const sample = await dice.last().evaluate(async btn => {
      const canvas = document.querySelector('#motionLayer');
      const box = btn.getBoundingClientRect();
      const cube = btn.querySelector('.dice-cube');
      const spin = cube.getAnimations()[0];
      spin.currentTime = 115;
      await new Promise(requestAnimationFrame);
      const tilted = !new DOMMatrix(getComputedStyle(cube).transform).is2D;
      spin.currentTime = 400;
      await new Promise(requestAnimationFrame);
      const bounce = new DOMMatrix(getComputedStyle(cube).transform).m32;
      spin.currentTime = 525;
      const recoil = new DOMMatrix(getComputedStyle(cube).transform).m32;
      spin.currentTime = 650;
      const rest = new DOMMatrix(getComputedStyle(cube).transform).m32;
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const pixels = canvas.getContext('2d').getImageData(x - 48, y - 48, 96, 96).data;
      let color = 0;
      for (let i = 0; i < pixels.length; i += 4) color += (pixels[i] - pixels[i + 2]) * pixels[i + 3];
      spin.finish();
      return { tilted, color, bounce, recoil, rest,
        focused: document.activeElement === btn, hit: document.elementFromPoint(x, y) === btn };
    });
    assert.ok(sample.tilted && sample.focused && sample.hit);
    assert.ok(sample.bounce * sample.recoil < 0 && Math.abs(sample.rest) < .001);
    assert.ok(deduct ? sample.color > 0 : sample.color < 0);
    await layer.waitFor({ state: 'hidden' });
    assert.ok(await closed());
    assert.equal(await dice.last().locator('.dice-cube').evaluate(el => getComputedStyle(el).transform), 'none');
  }
  assert.deepEqual(await draft(page), ['-10', '0']);
});

test('快速连点先保存再播放，同一骰子不排队，翻滚中提交和撤销不丢分', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  await start(page);
  const result = await page.evaluate(key => {
    const saved = () => JSON.parse(localStorage.getItem(key));
    const original = Element.prototype.animate;
    const atStart = [];
    Element.prototype.animate = function(frames, options) {
      if (options.id === 'dice-roll') atStart.push(saved().draft[0]);
      return original.call(this, frames, options);
    };
    const buttons = document.querySelectorAll('.player-card:first-child .btn-dice');
    for (let i = 0; i < 10; i++) buttons[2].click();
    buttons[3].click();
    const spins = document.getAnimations().filter(a => a.id === 'dice-roll').length;
    document.querySelector('#btnSubmitRound').click();
    const clean = document.querySelector('#motionLayer').hidden && !document.querySelector('.rolling');
    return { atStart, spins, clean, state: saved() };
  }, gameKey);
  assert.deepEqual(result.atStart, ['3', '6', '9', '12', '15', '18', '21', '24', '27', '30', '34']);
  assert.equal(result.spins, 2);
  assert.ok(result.clean);
  assert.deepEqual(result.state.rounds, [{ changes: [34, 0] }]);
  await page.click('#btnUndo');
  assert.deepEqual(await draft(page), ['34', '0']);
  assert.deepEqual(await scores(page), ['0', '0']);
  await page.fill('#round-0', '999');
  await page.click('.btn-dice');
  assert.equal(await page.locator('.rolling').count(), 0);
  assert.deepEqual((await read(page)).draft, ['999', '0']);
});

test('同一骰子连点可叠加带符号的飞分，抵达时按方向滚动最新草稿', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  await start(page);
  for (const deduct of [false, true]) {
    const sample = await page.evaluate(async deduct => {
      const card = document.querySelector('.player-card');
      const input = card.querySelector('input');
      const btn = card.querySelector('[data-amount="5"]');
      const pen = document.querySelector('#motionLayer').getContext('2d');
      const labels = [];
      const draw = pen.fillText;
      pen.fillText = function(text, ...args) {
        labels.push(text);
        draw.call(this, text, ...args);
      };
      if (deduct) card.querySelector('.btn-direction').click();
      btn.click();
      btn.click();
      const latest = input.value;
      const arrivals = input.getAnimations().filter(a => a.id === 'score-arrival');
      arrivals.forEach((a, i) => { a.pause(); a.currentTime = 300 - i * 110; });
      await new Promise(requestAnimationFrame);
      pen.fillText = draw;
      for (const a of arrivals) a.currentTime = a.effect.getTiming().delay + 10;
      const style = getComputedStyle(input);
      const shift = parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const flash = style.boxShadow;
      arrivals.forEach(a => a.finish());
      return { labels, latest, shift, flashed: flash !== style.boxShadow, rest: input.value, count: arrivals.length };
    }, deduct);
    assert.equal(sample.count, 2);
    assert.deepEqual(sample.labels, deduct ? ['−5', '−5'] : ['+5', '+5']);
    assert.equal(sample.latest, deduct ? '-20' : '10');
    assert.equal(sample.rest, sample.latest);
    assert.equal((await read(page)).draft[0], sample.latest);
    assert.ok(deduct ? sample.shift < 0 : sample.shift > 0);
    assert.ok(sample.flashed);
  }
});

test('加扣方向立即保存，环形箭头与竖线翻转，五颗骰子从近到远变色', async t => {
  const page = await open(t, { reducedMotion: 'no-preference', colorScheme: 'dark' });
  await start(page);
  await page.fill('#round-0', '12');
  for (const deduct of [true, false]) {
    const sample = await page.evaluate(key => {
      const card = document.querySelector('.player-card');
      const dice = [...card.querySelectorAll('.btn-dice')];
      const ink = el => getComputedStyle(el).color;
      const before = ink(dice[0]);
      card.querySelector('.btn-direction').click();
      const draft = JSON.parse(localStorage.getItem(key)).draft;
      const animations = card.getAnimations({ subtree: true }).filter(a => a.id);
      animations.forEach(a => { a.pause(); a.currentTime = 140; });
      const wave = parseFloat(getComputedStyle(card.querySelector('.direction-wave')).opacity);
      const mid = dice.map(ink);
      const sign = card.querySelector('.plus-stroke');
      const stroke = parseFloat(getComputedStyle(sign).opacity);
      animations.forEach(a => a.finish());
      return {
        draft, before, mid, wave, stroke, after: dice.map(ink),
        end: Math.max(...animations.map(a => a.effect.getComputedTiming().endTime)),
        vertical: getComputedStyle(sign).opacity,
        rotation: new DOMMatrix(getComputedStyle(card.querySelector('.direction-ring')).transform).m11,
      };
    }, gameKey);
    assert.deepEqual(sample.draft, [deduct ? '-12' : '12', '0']);
    assert.equal(sample.end, 350);
    assert.ok(sample.wave > 0 && sample.stroke > 0 && sample.stroke < 1);
    assert.equal(sample.mid[0], sample.before);
    assert.notEqual(sample.mid[4], sample.before);
    assert.equal(new Set(sample.after).size, 1);
    assert.notEqual(sample.after[0], sample.before);
    assert.equal(sample.vertical, deduct ? '0' : '1');
    assert.equal(sample.rotation, deduct ? -1 : 1);
  }
});

test('手输、归零和校验失败只给局部反馈，保留其他玩家的飞分', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  await start(page);
  const result = await page.evaluate(() => {
    const [card, other] = document.querySelectorAll('.player-card');
    const input = card.querySelector('input');
    const click = selector => card.querySelector(selector).click();
    const ids = () => card.getAnimations({ subtree: true }).map(a => a.id).filter(Boolean);
    const edit = value => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    other.querySelector('.btn-dice').click();
    click('.btn-dice');
    edit('998');
    const manual = ids();
    click('[data-amount="5"]');
    const overflow = [input.value, ids()];
    click('.btn-reset-round');
    const reset = [input.value, ids()];
    edit('1.5');
    document.querySelector('#btnSubmitRound').click();
    const invalid = [input.value, ids()];
    return { manual, overflow, reset, invalid,
      otherFlying: other.querySelector('input').getAnimations().some(a => a.id === 'score-arrival') };
  });
  assert.deepEqual(result.manual, ['draft-edit']);
  assert.deepEqual(result.overflow, ['998', ['draft-error']]);
  assert.deepEqual(result.reset, ['0', ['draft-reset']]);
  assert.deepEqual(result.invalid, ['1.5', ['draft-error']]);
  assert.ok(result.otherFlying);
  assert.deepEqual((await read(page)).draft, ['1.5', '1']);
});

test('减少动态效果实时取消动画，动画接口不可用时仍可计分', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  await start(page);
  await page.evaluate(() => {
    document.querySelectorAll('.btn-direction')[1].click();
    document.querySelector('.btn-dice').click();
    document.getAnimations().filter(a => a.id).forEach(a => a.pause());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('html[data-reduced]');
  await page.locator('#motionLayer').waitFor({ state: 'hidden' });
  await page.locator('.btn-dice').first().press('Space');
  assert.equal(await page.locator('.rolling').count(), 0);
  assert.equal(await page.evaluate(() => document.getAnimations().filter(a => a.id).length), 0);
  assert.deepEqual((await read(page)).draft, ['2', '0']);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForSelector('html:not([data-reduced])');
  await page.evaluate(() => { Element.prototype.animate = undefined; });
  await page.click('[data-amount="5"]');
  await page.click('#btnSubmitRound');
  assert.deepEqual(await scores(page), ['7', '0']);
  assert.deepEqual((await read(page)).rounds, [{ changes: [7, 0] }]);
});

test('回合联动先存档，只滚动变化的分数，进度环按正负分回退，撤销时反向飞行', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  await seed(page, { players: ['甲', '乙', '丙'], target: 50, rounds: [{ changes: [10, 2, 0] }] });
  await page.click('#btnRestoreSave');
  await page.fill('#round-0', '-12');
  await page.fill('#round-1', '14');
  for (const undo of [false, true]) {
    const sample = await page.evaluate(({ key, undo }) => {
      const original = Element.prototype.animate;
      let saved;
      Element.prototype.animate = function(frames, options) {
        if (options.id.startsWith('round-')) saved ??= JSON.parse(localStorage.getItem(key));
        return original.call(this, frames, options);
      };
      document.querySelector(undo ? '#btnUndo' : '#btnSubmitRound').click();
      Element.prototype.animate = original;
      const effects = document.getAnimations().filter(a => a.id.startsWith('round-'));
      effects.forEach(a => { a.pause(); a.currentTime = 0; });
      const timing = Object.fromEntries(effects.map(a => {
        const { delay, duration } = a.effect.getTiming();
        return [a.id, [delay, duration]];
      }));
      const offsets = () => [...document.querySelectorAll('.ring-fill')].map(el =>
        Math.round(parseFloat(getComputedStyle(el).strokeDashoffset)));
      const before = offsets();
      const shifts = [...document.querySelectorAll('.player-score')].map(el =>
        new DOMMatrix(getComputedStyle(el).transform).m42);
      const balls = [...document.querySelectorAll('.round-orb')].map(el => [el.textContent, el.classList.contains('returning')]);
      const unchanged = document.querySelectorAll('.player-card')[2].getAnimations({ subtree: true }).filter(a => a.id).length;
      effects.forEach(a => a.finish());
      return { saved, timing, shifts, balls, unchanged, before, after: offsets() };
    }, { key: gameKey, undo });
    assert.deepEqual(sample.saved.draft, undo ? ['-12', '14', '0'] : ['0', '0', '0']);
    assert.equal(sample.saved.rounds.length, undo ? 1 : 2);
    assert.deepEqual(await scores(page), undo ? ['10', '2', '0'] : ['-2', '16', '0']);
    assert.deepEqual(sample.shifts, undo ? [44, -44, 0] : [-44, 44, 0]);
    assert.deepEqual(sample.balls, [['−12', undo], ['+14', undo]]);
    assert.equal(sample.unchanged, 0);
    assert.deepEqual(sample.before, undo ? [50, 34, 50] : [40, 48, 50]);
    assert.deepEqual(sample.after, undo ? [40, 48, 50] : [50, 34, 50]);
    if (undo) {
      assert.deepEqual(sample.timing['round-out'], [0, 170]);
      assert.ok(!sample.timing['round-submit']);
    } else {
      assert.deepEqual(sample.timing['round-submit'], [0, 100]);
      assert.deepEqual(sample.timing['round-orb'], [100, 250]);
      assert.deepEqual(sample.timing['round-total'], [250, 300]);
      assert.deepEqual(sample.timing['round-flash'], [400, 250]);
      assert.deepEqual(sample.timing['round-in'], [500, 300]);
      assert.deepEqual(sample.timing['round-ring'], [500, 300]);
    }
  }
  await page.waitForFunction(() => !document.querySelector('[data-motion]'));
});

test('皇冠按稳定 ID 交接，支持首次、并列与退出、无人正分、连续撤销和多人达标', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  const players = [27, 8, 91].map(id => ({ id, name: '同名' }));
  await seed(page, { version: 1, players, target: 50, rounds: [], draft: ['0', '0', '0'] });
  await page.click('#btnRestoreSave');
  const snapshots = await page.evaluate(() => {
    const step = values => {
      if (values) document.querySelectorAll('.round-input').forEach((el, i) => {
        el.value = values[i] > 0 ? '+' + values[i] : String(values[i]);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      document.querySelector(values ? '#btnSubmitRound' : '#btnUndo').click();
      const ids = [...document.querySelectorAll('.player-progress:has(.crown)')].map(el => +el.dataset.playerId);
      const count = id => document.getAnimations().filter(a => a.id === id).length;
      return [ids, count('round-depart'), count('round-crown'), count('round-gold') > 0];
    };
    return [
      step([0, 0, 0]), step([5, 0, 0]), step([0, 5, 0]), step([-1, 0, 0]),
      step([0, 0, 6]), step([-4, -5, -6]), step(), step([50, 50, 0]),
    ];
  });
  assert.deepEqual(snapshots, [
    [[], 0, 0, false], [[27], 0, 1, true], [[27, 8], 0, 1, true], [[8], 1, 0, true],
    [[91], 1, 1, true], [[], 1, 0, true], [[91], 0, 1, true], [[8], 1, 1, true],
  ]);
  assert.deepEqual(await page.locator('.overlay-score').allTextContents(), ['54 分', '55 分']);
  await page.click('#btnDismissWin');
  await restore(page);
  assert.equal(await page.locator('[data-motion]').count(), 0);
  assert.equal(await page.isVisible('#winOverlay'), false);
});

test('回合表离屏时改用卡片反馈，取消撤销保留草稿，减少动态效果清理临时图层', async t => {
  const page = await open(t, { viewport: { width: 375, height: 600 }, hasTouch: true, isMobile: true, reducedMotion: 'no-preference' });
  await page.fill('#playerCount', '10');
  await page.click('#btnStart');
  const sample = await page.evaluate(() => {
    const top = scrollY;
    document.querySelector('.btn-dice').click();
    document.querySelector('#btnSubmitRound').click();
    const effects = document.getAnimations().filter(a => a.id);
    effects.forEach(a => a.pause());
    return { same: scrollY === top, ids: effects.map(a => a.id) };
  });
  assert.ok(sample.same && sample.ids.includes('round-local'));
  assert.ok(!sample.ids.includes('round-gold') && !sample.ids.includes('round-in'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('html[data-reduced]');
  assert.equal(await page.locator('[data-motion]').count(), 0);
  await page.fill('#round-0', '4');
  await page.click('#btnUndo');
  await page.keyboard.press('Escape');
  assert.equal((await read(page)).draft[0], '4');
  assert.equal((await read(page)).rounds.length, 1);
  assert.equal(await page.locator('.row-ghost').count(), 0);
});

test('40%、60%、80% 提示只跟随累计分，扣分、撤销和恢复后同步升降', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  await seed(page, { players: ['甲', '乙', '丙', '丁'], target: 50, rounds: [{ changes: [19, 20, 30, 40] }] });
  await page.click('#btnRestoreSave');
  const tiers = () => page.locator('.player-card').evaluateAll(cards => cards.map(el => el.dataset.heat));
  const initial = ['0', '40', '60', '80'];
  assert.deepEqual(await tiers(), initial);
  assert.deepEqual(await page.locator('.player-progress').evaluateAll(rings => rings.map(el => el.dataset.heat)), initial);
  const halos = () => page.locator('.player-card').evaluateAll(cards =>
    cards.map(card => getComputedStyle(card, '::after').boxShadow));
  const glow = await halos();
  assert.deepEqual(glow.slice(0, 2), ['none', 'none']);
  assert.notEqual(glow[2], 'none');
  assert.notEqual(glow[3], 'none');
  assert.notEqual(glow[2], glow[3]);
  const trail = page.locator('.heat-trail');
  assert.equal(await trail.count(), 1);
  const supportsSparks = await page.evaluate(() =>
    CSS.supports('(offset-path: inset(0 round 12px)) and (animation-composition: add)'));
  if (supportsSparks) {
    assert.equal(await trail.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
    const lives = await trail.evaluate(el => el.getAnimations({ subtree: true })
      .filter(a => a.animationName === 'ember').map(a => a.effect.getTiming().duration));
    assert.ok(new Set(lives).size > 1);
  }
  assert.equal(await page.locator('.ring-glint').count(), 3);
  assert.equal(await page.locator('.player-score').last().evaluate(el => getComputedStyle(el).animationName), 'score-light');
  for (const [i, value] of ['1', '-1', '-1', '-1'].entries()) await page.fill('#round-' + i, value);
  assert.deepEqual(await tiers(), initial);
  await page.click('#btnSubmitRound');
  assert.deepEqual(await tiers(), ['40', '0', '40', '60']);
  assert.deepEqual(await halos(), ['none', 'none', 'none', glow[2]]);
  assert.equal(await trail.count(), 0);
  await page.click('#btnUndo');
  assert.deepEqual(await tiers(), initial);
  assert.deepEqual(await halos(), glow);
  await restore(page);
  assert.deepEqual(await tiers(), initial);
  assert.equal(await page.isVisible('#winOverlay'), false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('html[data-reduced]');
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  assert.deepEqual(await tiers(), initial);
  assert.deepEqual(await halos(), glow);
  assert.equal(await trail.isVisible(), false);
});

test('多人达标逐个结算，前后景都绘制，关闭后释放，撤销重提可再次庆祝', async t => {
  const page = await open(t, { reducedMotion: 'no-preference', viewport: { width: 1000, height: 810 } });
  await start(page);
  await page.fill('#round-0', '51');
  await page.fill('#round-1', '57');
  const sample = await page.evaluate(async () => {
    document.querySelector('#btnSubmitRound').click();
    const effects = document.getAnimations().filter(a => a.id.startsWith('victory-'));
    const clock = effects.find(a => a.id === 'victory-trophy');
    clock.pause();
    clock.currentTime = 890;
    await new Promise(requestAnimationFrame);
    const painted = [...document.querySelectorAll('#winOverlay canvas')].map(el => {
      const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
      return getComputedStyle(el).pointerEvents === 'none' && data.some((v, i) => i % 4 === 3 && v > 0);
    });
    return {
      painted, duration: clock.effect.getTiming().duration,
      charges: effects.filter(a => a.id === 'victory-charge').length,
      delays: effects.filter(a => a.id === 'victory-winner').map(a => a.effect.getTiming().delay),
    };
  });
  assert.deepEqual(sample.painted, [true, true]);
  assert.equal(sample.duration, 3000);
  assert.equal(sample.charges, 2);
  assert.ok(sample.delays.length === 2 && sample.delays[1] > sample.delays[0]);
  assert.deepEqual(await page.locator('.overlay-score').allTextContents(), ['51 分', '57 分']);
  assert.equal(await page.locator('.crown').count(), 1);
  const released = () => page.waitForFunction(() =>
    [...document.querySelectorAll('#winOverlay canvas')].every(el => el.hidden && !el.width && !el.height)
      && !document.querySelector('.celebrating, .win-reel'));
  await page.keyboard.press('Escape');
  await released();
  await page.click('#btnUndo');
  await page.click('#btnSubmitRound');
  await page.waitForSelector('#winOverlay.celebrating');
  await page.waitForFunction(() => !document.querySelector('#winOverlay.celebrating'));
  await released();
  assert.equal(await page.isVisible('#winOverlay'), true);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('html[data-theme="dark"]');
  assert.equal(await page.isVisible('#victoryLayer'), false);
  await restore(page);
  assert.equal(await page.isVisible('#winOverlay'), false);
  assert.equal(await page.locator('.winner').count(), 2);
  assert.equal(await page.evaluate(() => document.getAnimations().some(a => a.id.startsWith('victory-'))), false);
});

test('横屏十人共同获胜可滚到最后一位，减少动态效果立即中止演出且保留战绩', async t => {
  const page = await open(t, { isMobile: true, hasTouch: true, viewport: { width: 640, height: 320 }, reducedMotion: 'no-preference' });
  const players = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: '玩家' + (i + 1) }));
  const draft = players.map((_, i) => String(50 + i));
  await seed(page, { version: 1, players, target: 50, rounds: [], draft });
  await page.click('#btnRestoreSave');
  await page.evaluate(() => {
    document.querySelector('#btnSubmitRound').click();
    document.getAnimations().filter(a => a.id.startsWith('victory-')).forEach(a => a.pause());
  });
  assert.equal(await page.textContent('#winTitle'), '10 人共同获胜');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('html[data-reduced]');
  assert.equal(await page.locator('#winOverlay canvas:visible, .win-reel').count(), 0);
  const visible = await page.locator('#winResults').evaluate(el => {
    el.scrollTop = el.scrollHeight;
    const last = el.lastElementChild.getBoundingClientRect();
    const actions = document.querySelector('#winOverlay .dialog-actions').getBoundingClientRect();
    return last.bottom <= actions.top && last.top >= el.getBoundingClientRect().top && actions.bottom <= innerHeight;
  });
  assert.ok(visible);
  assert.deepEqual(await page.locator('.overlay-score').allTextContents(), draft.map(n => n + ' 分'));
  await page.tap('#btnDismissWin');
  await page.tap('#btnUndo');
  await page.tap('#btnSubmitRound');
  assert.equal(await page.isVisible('#winOverlay'), true);
  assert.equal(await page.isVisible('#victoryLayer'), false);
  assert.deepEqual((await read(page)).rounds[0].changes, draft.map(Number));
});

test('三档主题支持键盘、圆形过渡中断、系统偏好与无 View Transitions 的浏览器', async t => {
  const page = await open(t, { colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.click('#btnAppearance');
  const dialog = page.locator('#appearanceDialog');
  assert.equal(await dialog.locator('select').count(), 0);
  assert.equal(await dialog.getByRole('radio').count(), 3);
  const follow = dialog.getByRole('radio', { name: '跟随系统' });
  assert.ok(await follow.isChecked());
  await follow.press('ArrowRight');
  assert.ok(await dialog.getByRole('radio', { name: '浅色' }).isChecked());
  await page.waitForFunction(() => !document.getAnimations().some(a => a.animationName === 'reveal'));
  const wave = await page.evaluate(async () => {
    const root = document.documentElement;
    const [system, light, dark] = document.querySelectorAll('#theme input');
    if (!document.startViewTransition) return null;
    const start = document.startViewTransition.bind(document);
    let latest;
    document.startViewTransition = cb => latest = start(cb);
    dark.click();
    const box = dark.getBoundingClientRect();
    const origin = root.style.getPropertyValue('--origin').split(' ').map(parseFloat);
    const radius = parseFloat(root.style.getPropertyValue('--reach'));
    await latest.ready;
    const theme = root.dataset.theme;
    light.click();
    dark.click();
    system.click();
    document.querySelector('#reduceMotion').click();
    await latest.finished;
    return { theme, origin, radius, center: [box.left + box.width / 2, box.top + box.height / 2],
      covers: radius >= Math.hypot(box.left + box.width / 2, innerHeight - box.top - box.height / 2),
      clean: !root.hasAttribute('data-ripple') && !root.style.getPropertyValue('--reach') };
  });
  if (wave) {
    assert.ok(wave.covers && wave.clean, JSON.stringify(wave));
    assert.deepEqual(wave.origin, wave.center, JSON.stringify(wave));
    assert.equal(wave.theme, 'dark');
    await page.uncheck('#reduceMotion');
  } else await follow.check();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('html[data-theme="dark"]');
  await page.evaluate(() => { document.startViewTransition = undefined; });
  await dialog.getByRole('radio', { name: '浅色' }).check();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  assert.equal(await page.getAttribute('html', 'data-ripple'), null);
  await page.reload();
  await page.click('#btnAppearance');
  assert.ok(await dialog.getByRole('radio', { name: '浅色' }).isChecked());
});

test('移动端连续慢帧降低画布分辨率，空闲和离开页面时释放资源', async t => {
  const page = await open(t, { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' });
  await start(page);
  const sample = await page.evaluate(() => {
    // 用固定的帧间隔模拟低帧率，不依赖测试机的实际绘图速度。
    const callbacks = new Map();
    let id = 0;
    window.requestAnimationFrame = cb => { callbacks.set(++id, cb); return id; };
    window.cancelAnimationFrame = key => callbacks.delete(key);
    const frame = time => {
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach(cb => cb(time));
    };
    const canvas = document.querySelector('#motionLayer');
    const button = document.querySelector('.btn-dice');
    for (let i = 0; i < 30; i++) button.click();
    const initial = canvas.width;
    const tracks = document.getAnimations().filter(a => a.id === 'score-arrival').length;
    for (const time of [10, 50, 90, 130]) frame(time);
    const slow = canvas.width;
    document.getAnimations().filter(a => a.id).forEach(a => a.finish());
    frame(170);
    const idle = canvas.hidden && !canvas.width && !callbacks.size;
    button.click();
    window.dispatchEvent(new Event('pagehide'));
    const stopped = canvas.hidden && !canvas.width && !callbacks.size && !document.querySelector('.rolling');
    window.dispatchEvent(new Event('pageshow'));
    return { initial, slow, tracks, idle, stopped, value: document.querySelector('.round-input').value };
  });
  assert.ok(sample.initial <= 563 && sample.slow > 0 && sample.slow < sample.initial);
  assert.ok(sample.tracks < 30 && sample.idle && sample.stopped);
  assert.equal(sample.value, '31');
  assert.deepEqual((await read(page)).draft, ['31', '0']);
});

test('连点、负分、连续提交撤销与共同获胜在开关动效和缺少增强 API 时存档一致', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  const players = [8, 16, 7].map(id => ({ name: '同名', id }));
  const records = [];
  for (const mode of ['on', 'off', 'fallback']) {
    await seed(page, { version: 1, players, target: 50, rounds: [], draft: ['0', '0', '0'] });
    await page.click('#btnRestoreSave');
    const result = await page.evaluate(({ key, mode }) => {
      if (mode === 'fallback') Element.prototype.animate = undefined;
      const click = selector => document.querySelector(selector).click();
      if (mode === 'off') {
        click('#btnAppearance');
        click('#reduceMotion');
        document.querySelector('#appearanceDialog').close();
      }
      const log = [];
      const save = () => log.push(JSON.parse(localStorage.getItem(key)));
      for (let i = 0; i < 3; i++) click('.btn-dice');
      click('.player-card:nth-child(2) [data-amount="3"]');
      click('.player-card:nth-child(3) .btn-direction');
      click('.player-card:nth-child(3) [data-amount="2"]');
      click('#btnSubmitRound');
      save();
      click('.player-card:nth-child(3) [data-amount="5"]');
      click('#btnSubmitRound');
      click('#btnUndo');
      save();
      click('#btnSubmitRound');
      document.querySelectorAll('.round-input').forEach((input, i) => {
        input.value = ['47', '51', '48'][i];
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      click('#btnSubmitRound');
      save();
      const winners = [...document.querySelectorAll('.overlay-score')].map(el => el.textContent);
      click('#btnDismissWin');
      click('#btnUndo');
      save();
      click('#btnSubmitRound');
      save();
      return { log, winners, animated: !!document.querySelector('.celebrating') };
    }, { key: gameKey, mode });
    assert.equal(result.animated, mode === 'on');
    assert.deepEqual(result.winners, ['50 分', '54 分', '51 分']);
    assert.deepEqual(result.log[0].rounds[0].changes, [3, 3, -2]);
    assert.deepEqual(result.log[2], result.log[4]);
    records.push(result.log);
    await page.evaluate(() => localStorage.removeItem('scorekeeper_display'));
  }
  assert.deepEqual(records[0], records[1]);
  assert.deepEqual(records[0], records[2]);
});

test('浅深主题下 2–10 人横竖屏布局、热区和显示设置均在可用宽度内', async t => {
  const page = await open(t, { isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  for (const [width, height] of [[320, 640], [640, 320], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.waitForSelector('html[data-theme="' + colorScheme + '"]');
      const errors = await page.evaluate(() => {
        const problems = [];
        const click = selector => document.querySelector(selector).click();
        click('#btnAppearance');
        const dialog = document.querySelector('#appearanceDialog');
        if (dialog.scrollHeight > dialog.clientHeight || dialog.scrollWidth > dialog.clientWidth) problems.push('弹窗溢出');
        const options = [...dialog.querySelectorAll('#theme input')];
        if (options.some(el => el.offsetHeight < 44 || el.offsetWidth < 44)) problems.push('主题热区');
        dialog.close();
        for (let count = 2; count <= 10; count++) {
          const field = document.querySelector('#playerCount');
          field.value = String(count);
          field.dispatchEvent(new Event('input', { bubbles: true }));
          click('#btnStart');
          document.querySelectorAll('.round-input').forEach((input, i) => {
            input.value = i % 2 ? '46' : '40';
            input.dispatchEvent(new Event('input', { bubbles: true }));
          });
          click('#btnSubmitRound');
          const cards = [...document.querySelectorAll('.player-card')];
          if (document.documentElement.scrollWidth > innerWidth || cards.length !== count ||
            cards.some(card => {
              const buttons = [...card.querySelectorAll('.quick-actions button')];
              return new Set(buttons.map(btn => btn.offsetTop)).size !== 1 ||
                buttons.some(btn => btn.offsetWidth < 44 || btn.offsetHeight < 44);
            })) problems.push(count);
          click('#btnNewGame');
          click('#btnConfirm');
        }
        return problems;
      });
      assert.deepEqual(errors, [], width + 'px ' + colorScheme);
    }
  }
});

test('编号与红叉双向切换，热区不动，改选、取消和连点确认不必等动画结束', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  const buttons = page.locator('.player-name-row .index');
  const second = buttons.nth(1);
  const box = await second.boundingBox();
  for (const deleting of [true, false]) {
    const state = await second.evaluate((btn, deleting) => {
      if (deleting) btn.click();
      else document.querySelector('.names-caption').click();
      const number = btn.querySelector('.index-number');
      const effects = btn.getAnimations({ subtree: true });
      const spin = number.getAnimations().find(a => a.transitionProperty === 'transform');
      spin.pause();
      const { delay, duration } = spin.effect.getTiming();
      spin.currentTime = delay + duration / 2;
      const matrix = new DOMMatrix(getComputedStyle(number).transform);
      const rect = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + 2, rect.top + rect.height / 2) === btn;
      effects.forEach(a => a.finish());
      return { rotating: Math.abs(matrix.b) > .001, hit,
        digit: getComputedStyle(number).opacity, cross: getComputedStyle(btn, '::after').opacity };
    }, deleting);
    assert.ok(state.rotating && state.hit);
    assert.equal(state.digit, deleting ? '0' : '1');
    assert.equal(state.cross, deleting ? '1' : '0');
    assert.deepEqual(await second.boundingBox(), box);
    assert.equal(await second.getAttribute('aria-label'), deleting ? '确认删除玩家 2' : '删除玩家 2');
  }
  await buttons.evaluateAll(([first, second]) => { first.click(); second.click(); });
  assert.equal(await page.locator('.index.deleting').count(), 1);
  assert.equal(await second.getAttribute('aria-label'), '确认删除玩家 2');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('html[data-reduced]');
  await page.click('.names-caption');
  await second.click();
  assert.equal(await second.evaluate(btn => btn.getAnimations({ subtree: true }).length), 0);
  await page.click('.names-caption');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForSelector('html:not([data-reduced])');
  await second.evaluate(btn => { btn.click(); btn.click(); });
  assert.equal(await buttons.count(), 2);
  assert.equal(await second.getAttribute('aria-label'), '删除玩家 2');
  assert.equal(await second.isDisabled(), true);
});

test('增减玩家时保留姓名框，中间行确认删除后立即保存，后面的行平滑补位', async t => {
  const page = await open(t, { reducedMotion: 'no-preference' });
  const sample = await page.evaluate(key => {
    const list = document.querySelector('#playerNameInputs');
    const inputs = list.querySelectorAll('input');
    inputs.forEach((el, i) => { el.value = ['甲', '乙', '丙'][i]; });
    const start = document.querySelector('#btnStart');
    const before = start.getBoundingClientRect().top;
    const effects = () => document.getAnimations().filter(a => a.id.startsWith('name'));
    const seek = time => effects().forEach(a => { a.pause(); a.currentTime = time; });
    document.querySelectorAll('[data-stepper="playerCount"]')[1].click();
    seek(0);
    const entering = list.lastElementChild;
    const alpha = getComputedStyle(entering).opacity;
    const initial = start.getBoundingClientRect().top;
    effects().forEach(a => a.finish());
    const expanded = start.getBoundingClientRect().top;
    const remove = list.children[1].querySelector('button');
    remove.click();
    const pending = list.childElementCount;
    remove.click();
    seek(0);
    const next = list.children[1];
    const oldTop = next.getBoundingClientRect().top;
    const outgoing = document.querySelector('.name-exit');
    const deleted = outgoing.querySelector('.name-exit-value').textContent;
    const names = JSON.parse(localStorage.getItem(key)).names;
    seek(155);
    const midTop = next.getBoundingClientRect().top;
    effects().forEach(a => a.finish());
    return { before, initial, expanded, alpha, pending, deleted, names,
      retained: next.querySelector('input') === inputs[2] && document.activeElement === inputs[2],
      oldTop, midTop, newTop: next.getBoundingClientRect().top,
      end: start.getBoundingClientRect().top };
  }, settingsKey);
  assert.equal(sample.alpha, '0');
  assert.equal(sample.before, sample.initial);
  assert.ok(sample.expanded > sample.before && sample.end === sample.before);
  assert.equal(sample.pending, 4);
  assert.deepEqual(sample.names, ['甲', '丙', '']);
  assert.equal(sample.deleted, '乙');
  assert.ok(sample.retained && sample.oldTop > sample.midTop && sample.midTop > sample.newTop);
  await page.waitForFunction(() => !document.querySelector('.name-exit'));
  await page.evaluate(() => {
    const [minus, plus] = document.querySelectorAll('[data-stepper="playerCount"]');
    for (let i = 0; i < 5; i++) { plus.click(); minus.click(); }
    document.querySelector('#btnStart').click();
  });
  assert.deepEqual((await read(page)).players.map(p => p.name), ['甲', '丙', '玩家3']);
  assert.equal(await page.locator('[data-motion]').count(), 0);
});

test('新增和撤销回合时旧记录与边框同步移动，最后一轮连同表头退场', async t => {
  const page = await open(t, { reducedMotion: 'no-preference', viewport: { width: 1080, height: 850 } });
  await seed(page, { players: ['甲', '乙'], target: 50, rounds: [{ changes: [4, 2] }] });
  await page.click('#btnRestoreSave');
  await page.fill('#round-1', '5');
  const sample = await page.evaluate(() => {
    const table = document.querySelector('#tableWrap');
    const rect = () => ({
      top: table.querySelector('tbody tr:last-child').getBoundingClientRect().top,
      bottom: table.getBoundingClientRect().bottom,
      header: table.querySelector('thead th').getBoundingClientRect().top,
    });
    const effects = () => document.getAnimations().filter(a => a.id);
    const seek = time => {
      for (const a of effects()) {
        a.pause();
        a.currentTime = time;
      }
      return rect();
    };
    const before = rect();
    document.querySelector('#btnSubmitRound').click();
    const begin = seek(0);
    const adding = seek(590);
    effects().forEach(a => a.finish());
    const expanded = rect();
    document.querySelector('#btnUndo').click();
    const removing = seek(150);
    effects().forEach(a => a.finish());
    const end = rect();
    document.querySelector('#btnUndo').click();
    document.querySelector('#btnConfirm').click();
    const ghost = document.querySelector('.history-exit');
    return { before, begin, adding, expanded, removing, end,
      out: ghost?.inert && ghost.getAttribute('aria-hidden') === 'true' && !table.childElementCount };
  });
  for (const key of ['top', 'bottom']) {
    assert.ok(Math.abs(sample.begin[key] - sample.before[key]) < 1);
    assert.ok(sample.before[key] < sample.adding[key] && sample.adding[key] < sample.expanded[key]);
    assert.ok(sample.end[key] < sample.removing[key] && sample.removing[key] < sample.expanded[key]);
    assert.equal(sample.before[key], sample.end[key]);
  }
  assert.equal(sample.adding.header, sample.removing.header);
  assert.ok(sample.out);
  await page.waitForFunction(() => !document.querySelector('.history-exit'));
  assert.deepEqual((await read(page)).rounds, []);
  assert.deepEqual(await draft(page), ['4', '2']);
});

test('历史编辑按编号区分同名玩家，重算每轮累计分和皇冠，保留草稿与加扣方向', async t => {
  const page = await open(t);
  const players = [{ id: 19, name: '同名' }, { id: 3, name: '同名' }, { id: 5, name: '<甲>' }];
  const rounds = [{ changes: [5, 1, 0] }, { changes: [2, 3, 0] }, { changes: [-1, 1, 4] }];
  const state = { version: 1, players, target: 50, rounds, draft: ['0', '-', '+7'] };
  await seed(page, state);
  await page.click('#btnRestoreSave');
  const toggle = page.locator('.btn-direction').first();
  await toggle.click();
  const edit = page.getByRole('button', { name: '编辑第 1 回合' });
  await edit.click();
  assert.deepEqual(await page.locator('#editRows label').allTextContents(), ['1. 同名', '2. 同名', '3. <甲>']);
  await page.locator('#editRows button').first().click();
  await page.fill('#edit-1', '8');
  assert.deepEqual(await page.locator('.edit-total').allTextContents(), ['-4', '12', '4']);
  assert.deepEqual(await read(page), state);
  await page.press('#edit-1', 'Enter');
  assert.ok(await edit.evaluate(button => button === document.activeElement));
  assert.deepEqual(await page.locator('.cell-total').allTextContents(), ['-4', '12', '4', '-3', '11', '0', '-5', '8', '0']);
  assert.deepEqual((await page.locator('.cell-change').allTextContents()).slice(-3), ['-5', '+8', '0']);
  assert.equal(await page.getAttribute('.player-progress:has(.crown)', 'data-player-id'), '3');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await draft(page), state.draft);
  rounds[0] = { changes: [-5, 8, 0] };
  assert.deepEqual(await read(page), state);
  await restore(page);
  assert.deepEqual(await scores(page), ['-4', '12', '4']);
  assert.deepEqual(await draft(page), state.draft);
});

test('历史编辑拒绝非法、全零和导致中途提前达标的修改，取消与 Esc 保留记录', async t => {
  const page = await open(t);
  const rounds = [{ changes: [2, 1] }, { changes: [7, 0] }, { changes: [-5, 0] }];
  await seed(page, { players: ['甲', '乙'], target: 50, rounds });
  await page.click('#btnRestoreSave');
  const original = await read(page);
  const edit = page.getByRole('button', { name: '编辑第 1 回合' });
  await edit.click();
  await page.fill('#edit-1', '0');
  for (const [value, message] of [['-1000', /整数/], ['1.5', /整数/], ['0', /不为 0/], ['43', /第 2 回合提前达标/]]) {
    await page.fill('#edit-0', value);
    await page.click('#btnSaveEdit');
    assert.ok(await page.isVisible('#editError'));
    assert.match(await page.textContent('#editError'), message);
    assert.deepEqual(await read(page), original);
  }
  await page.focus('#btnSaveEdit');
  await page.keyboard.press('Control+z');
  await page.click('#btnCancelEdit');
  await edit.click();
  assert.equal(await page.inputValue('#edit-0'), '2');
  await page.fill('#edit-0', '-999');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#editRoundDialog'), false);
  assert.deepEqual(await read(page), original);
  assert.deepEqual(await scores(page), ['4', '1']);
});

test('历史编辑可改变共同获胜名单、恢复计分，撤销仍取修改后的最新回合', async t => {
  const page = await open(t);
  const rounds = [{ changes: [4, 5] }, { changes: [3, 2] }];
  await seed(page, { players: ['甲', '乙'], target: 50, rounds });
  await page.click('#btnRestoreSave');
  await page.click('[data-round="1"]');
  await page.fill('#edit-0', '46');
  await page.fill('#edit-1', '52');
  await page.click('#btnSaveEdit');
  assert.deepEqual(await page.locator('.overlay-score').allTextContents(), ['50 分', '57 分']);
  assert.equal(await page.isDisabled('#btnSubmitRound'), true);
  await page.click('#btnDismissWin');
  await page.click('[data-round="0"]');
  await page.fill('#edit-0', '3');
  await page.click('#btnSaveEdit');
  assert.deepEqual(await page.locator('.overlay-score').allTextContents(), ['57 分']);
  await page.click('#btnDismissWin');
  await page.click('[data-round="1"]');
  await page.fill('#edit-1', '-999');
  await page.click('#btnSaveEdit');
  assert.equal(await page.isVisible('#winOverlay'), false);
  assert.equal(await page.isDisabled('#btnSubmitRound'), false);
  assert.deepEqual(await scores(page), ['49', '-994']);
  await page.click('#btnUndo');
  assert.deepEqual(await draft(page), ['46', '-999']);
  assert.deepEqual((await read(page)).rounds, [{ changes: [3, 5] }]);
});

test('历史编辑在窄屏长表中可触控修改末位玩家，保存后保留双向滚动位置', async t => {
  const page = await open(t, { isMobile: true, hasTouch: true, viewport: { width: 320, height: 640 } });
  const players = Array.from({ length: 10 }, (_, i) => '玩家' + (i + 1));
  const rounds = Array.from({ length: 22 }, () => ({ changes: players.map((_, i) => i - 1) }));
  await seed(page, { players, target: 500, rounds });
  await page.tap('#btnRestoreSave');
  const table = page.locator('#tableWrap');
  await table.scrollIntoViewIfNeeded();
  await table.evaluate(el => el.scrollTo(158, 220));
  const position = () => table.evaluate(el => [el.scrollLeft, el.scrollTop]);
  const before = await position();
  const box = await table.locator('[data-round="16"]').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(await page.textContent('#editTitle'), '编辑第 17 回合');
  assert.ok(await page.locator('#editRows').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight));
  await page.locator('#editRows button').last().tap();
  await page.tap('#btnSaveEdit');
  assert.equal((await read(page)).rounds[16].changes[9], -8);
  assert.deepEqual(await position(), before);
});
