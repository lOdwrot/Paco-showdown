/**
 * End-to-end smoke test in headless Chromium (Playwright).
 *  1. Single player: title → setup → play a few seconds → screenshots.
 *  2. Multiplayer over BroadcastChannel (?net=local): host + client tabs,
 *     lobby, start, role reveal, gameplay with fog → screenshots.
 *  3. Multiplayer in SERVER mode against a local server/relay.ts: the server runs the
 *     match, creator and guest are equal clients, and the guest inherits the room.
 * Usage: npm run build && npm run smoke   (screenshots in ./screenshots)
 * Exit code != 0 on failure.
 */
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { startRelay } = await import('../server/relay.ts');

const PORT = 4179;
const BASE = `http://127.0.0.1:${PORT}/`;
const OUT = 'screenshots';
mkdirSync(OUT, { recursive: true });

const server = await preview({ preview: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(BASE);
      if (r.ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error('preview server did not start');
}

const errors = [];
function watch(page, name) {
  page.on('pageerror', (e) => errors.push(`[${name}] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name}] console: ${m.text()}`));
}
/** Clicks a carousel's ▶ until it shows `id`. */
async function pick(page, kind, id) {
  for (let i = 0; i < 40; i++) {
    if ((await page.getAttribute(`.carousel[data-kind=${kind}]`, 'data-value')) === id) return;
    await page.click(`.carousel[data-kind=${kind}] .arrow[data-step="1"]`);
  }
  throw new Error(`could not pick ${kind} ${id}`);
}
const snap = (page) => page.evaluate(() => window.__paco?.snapshot ?? null);
function assert(c, msg) {
  if (!c) throw new Error(`ASSERT: ${msg}`);
}

let browser;
try {
  await waitServer();
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 820 } });

  // ---------------- single player
  const p = await ctx.newPage();
  watch(p, 'single');
    await p.goto(BASE);
  await sleep(800);
  await p.screenshot({ path: `${OUT}/01-title.png` });
  await p.click('[data-action=single]');
  await p.fill('#nick', 'TESTER');
  // Christmas skin → pixel snowfall on the character select screen.
  await pick(p, 'pac', 'santa');
  await sleep(600);
  assert(await p.isVisible('#snow'), 'snow should fall with a festive skin');
  await p.screenshot({ path: `${OUT}/02b-setup-festive.png` });
  await pick(p, 'pac', 'president');
  assert(!(await p.isVisible('#snow')), 'snow should stop with a normal skin');
  await p.screenshot({ path: `${OUT}/02-setup.png` });
  await p.click('[data-action=start-single]');
  await sleep(1500);
  await p.screenshot({ path: `${OUT}/03-intro.png` });
  let s = await snap(p);
  assert(s && s.phase === 'intro', `expected intro, got ${s?.phase}`);
  await sleep(3500);
  for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft']) {
    await p.keyboard.press(k);
    await sleep(700);
  }
  s = await snap(p);
  assert(s.phase === 'playing' || s.phase === 'dying', `expected playing, got ${s.phase}`);
  assert(s.players[0].score > 0, 'score should increase after moving');
  await p.screenshot({ path: `${OUT}/04-playing.png` });
  await p.keyboard.press('Escape');

  // ---------------- ghost hunt: play as a ghost against AI Paco
  await p.click('[data-action=hunt]');
  await p.click('[data-action=start-single]');
  await sleep(1000);
  await p.screenshot({ path: `${OUT}/04a-hunt-reveal.png` });
  await sleep(8500);
  s = await snap(p);
  assert(s.mode === 'hunt' && s.phase === 'playing', `expected hunt playing, got ${s.mode}/${s.phase}`);
  assert(s.huntLeft > 0 && s.huntLeft < 90, `hunt timer should run, got ${s.huntLeft}`);
  await p.screenshot({ path: `${OUT}/04b-hunt.png` });
  await p.keyboard.press('Escape');

  // ---------------- dev options: any map + wall-smash test
  await p.click('[data-action=dev]');
  await p.screenshot({ path: `${OUT}/05a-dev-options.png` });
  await p.click('[data-preset=smash]');
  await p.selectOption('#dev-mapIndex', '1');
  await p.click('[data-action=start-dev]');
  await sleep(2400);
  await p.keyboard.press('ArrowUp');
  await sleep(1300);
  s = await snap(p);
  await p.screenshot({ path: `${OUT}/05-monster.png` });
  assert(s.mapIndex === 1, `dev map should be 1, got ${s.mapIndex}`);
  assert(s.monsterLeft > 0, 'dev Paco-Monster should be running');
  assert(s.broken.length > 0, 'Paco-Monster should have smashed a wall');
  assert(s.heart >= 0 && s.heart < 4, `Paco-Monster heart should be shown and not full, got ${s.heart}`);
  // Feed Paco-Monster every remaining ghost: the heart fills and flies to the centre.
  const livesBefore = s.players[0].lives;
  await p.evaluate(() => {
    const m = window.__paco.session.match;
    const L = m.level;
    for (const g of L.ghosts) {
      if (g.state === 'gone' || g.noRespawn) continue;
      Object.assign(g, { state: 'active', x: L.paco.x, y: L.paco.y });
      L.freeze = 0;
      m.step(1 / 60);
    }
  });
  await sleep(1800);
  s = await snap(p);
  await p.screenshot({ path: `${OUT}/05b-heart-full.png` });
  if (s.heart === 4) {
    assert(s.heartAnim > 0, 'heart celebration should be running');
    assert(s.players[0].lives === livesBefore + 1, 'full heart should give +1 life');
  }
  await p.close();

  // ---------------- phone layout (portrait + landscape): the maze must fill the screen
  for (const [name, vp] of [['portrait', { width: 390, height: 664 }], ['landscape', { width: 750, height: 342 }]]) {
    const mctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const m = await mctx.newPage();
    watch(m, `mobile-${name}`);
    await m.goto(BASE);
    await m.tap('[data-action=single]');
    await m.tap('[data-action=start-single]');
    await sleep(800);
    await m.screenshot({ path: `${OUT}/11-mobile-${name}.png` });
    const r = await m.evaluate(() => {
      const b = document.querySelector('#game').getBoundingClientRect();
      const d = document.querySelector('#dpad').getBoundingClientRect();
      return { w: b.width, h: b.height, top: b.top, bottom: b.bottom, dpadTop: d.top, dpadLeft: d.left, right: b.right };
    });
    if (name === 'portrait') {
      assert(r.w >= vp.width * 0.85, `portrait maze too small: ${r.w}px of ${vp.width}`);
      assert(r.bottom <= r.dpadTop, 'portrait D-pad overlaps the maze');
    } else {
      assert(r.h >= vp.height * 0.95, `landscape maze too small: ${r.h}px of ${vp.height}`);
      assert(r.right <= r.dpadLeft, 'landscape D-pad overlaps the maze');
    }
    assert(r.top >= 0 && r.bottom <= vp.height + 1, `${name} maze clipped`);
    await mctx.close();
  }

  // ---------------- multiplayer (BroadcastChannel transport)
  const host = await ctx.newPage();
  const guest = await ctx.newPage();
  watch(host, 'host');
  watch(guest, 'guest');
    await host.goto(`${BASE}?net=local`);
  await guest.goto(`${BASE}?net=local`);
  await host.click('[data-action=multi]');
  // Network picker (WebRTC / game server) is on the multiplayer setup screen.
  assert((await host.locator('[data-net]').count()) === 2, 'network picker missing');
  await host.screenshot({ path: `${OUT}/05c-multi-setup.png` });
  await host.fill('#nick', 'HOSTY');
  await host.click('[data-action=host]');
  await host.waitForSelector('#screen-lobby:not(.hidden)');
  const code = (await host.textContent('#room-code')).trim();
  assert(/^[A-Z0-9]{5}$/.test(code), `bad room code ${code}`);
  await guest.click('[data-action=multi]');
  await guest.fill('#nick', 'GUESTY');
  await pick(guest, 'ghost', 'wisp');
  await guest.fill('#join-code', code);
  await guest.click('[data-action=join]');
  await guest.waitForSelector('#screen-lobby:not(.hidden)');
  await host.waitForFunction(() => document.querySelectorAll('#lobby-players li').length === 2);
  // Characters & nick can still change in the lobby; the host sees it live.
  await pick(guest, 'ghost', 'count');
  await guest.fill('#nick', 'GUESTY2');
  await host.waitForFunction(() => document.querySelector('#lobby-players')?.textContent?.includes('GUESTY2'));
  const hostView = await host.evaluate(() => window.__paco.room?.players?.map((p) => [p.nick, p.ghostSkin]));
  assert(JSON.stringify(hostView).includes('["GUESTY2","count"]'), `host lobby not updated: ${JSON.stringify(hostView)}`);
  await host.screenshot({ path: `${OUT}/06-lobby.png` });
  await host.click('[data-action=start-multi]');
  await guest.waitForSelector('#screen-game:not(.hidden)');
  await sleep(1200);
  await host.screenshot({ path: `${OUT}/07-host-reveal.png` });
  await guest.screenshot({ path: `${OUT}/08-guest-reveal.png` });
  await sleep(7000);
  await guest.keyboard.press('ArrowLeft');
  await host.keyboard.press('ArrowRight');
  await sleep(1500);
  await host.screenshot({ path: `${OUT}/09-host-play.png` });
  await guest.screenshot({ path: `${OUT}/10-guest-fog.png` });
  const hs = await snap(host);
  const gs = await snap(guest);
  assert(hs.mode === 'multi' && gs.mode === 'multi', 'both in multi');
  assert(gs.players.length === 2, 'guest sees 2 players');
  assert(Math.abs(hs.tick - gs.tick) < 30, `guest lagging: ${hs.tick} vs ${gs.tick}`);
  assert(gs.ghosts.some((g) => g.playerId && g.skin === 'count'), 'guest ghost uses chosen skin');

  // End the match (forced) → both return to the same room, change looks, play again.
  await host.evaluate(() => {
    const m = window.__paco.room.match;
    m.phase = 'gameOver';
    m.phaseLeft = 0;
  });
  await host.bringToFront();
  await host.waitForSelector('#screen-over:not(.hidden)');
  await guest.bringToFront();
  await guest.waitForSelector('#screen-over:not(.hidden)');
  await guest.waitForSelector('#btn-room:not(.hidden)');
  await host.bringToFront();
  await host.click('#btn-room');
  await host.waitForSelector('#screen-lobby:not(.hidden)');
  await guest.bringToFront();
  await guest.click('#btn-room');
  await guest.waitForSelector('#screen-lobby:not(.hidden)');
  await pick(guest, 'pac', 'queen');
  await pick(guest, 'ghost', 'gking');
  await host.waitForFunction(() =>
    window.__paco.room?.players?.some((p) => p.pacSkin === 'queen' && p.ghostSkin === 'gking'),
  );
  await guest.screenshot({ path: `${OUT}/12-guest-back-in-room.png` });
  await host.click('[data-action=start-multi]');
  await guest.waitForSelector('#screen-game:not(.hidden)');
  await sleep(1200);
  const rs = await snap(guest);
  assert(rs.phase === 'roleReveal' && rs.players.length === 2, `rematch did not start: ${rs.phase}`);
  assert(rs.ghosts.some((g) => g.playerId && g.skin === 'gking'), 'rematch uses the new ghost skin');

  // ---------------- multiplayer in SERVER mode (match runs on the game server)
  const relay = startRelay(0, '127.0.0.1');
  const wsBase = `${BASE}?net=ws&relay=ws://127.0.0.1:${await relay.ready}`;
  const owner = await ctx.newPage();
  const friend = await ctx.newPage();
  watch(owner, 'owner');
  watch(friend, 'friend');
  await owner.goto(wsBase);
  await owner.click('[data-action=multi]');
  await owner.click('[data-net=ws]');
  await owner.fill('#nick', 'OWNER');
  await owner.click('[data-action=host]');
  await owner.waitForSelector('#btn-start-multi:not(.hidden)');
  const wsCode = (await owner.textContent('#room-code')).trim();
  await friend.goto(`${wsBase}&room=${wsCode}`);
  await friend.waitForFunction(() => document.querySelectorAll('#lobby-players li').length === 2);
  assert(await friend.locator('#btn-start-multi').isHidden(), 'only the owner may start');
  await owner.bringToFront();
  await owner.screenshot({ path: `${OUT}/13-server-lobby.png` });
  await owner.click('[data-action=start-multi]');
  await owner.waitForSelector('#screen-game:not(.hidden)');
  await friend.waitForSelector('#screen-game:not(.hidden)');
  await sleep(1500);
  const [os, fs] = [await snap(owner), await snap(friend)];
  assert(os.tick > 30 && Math.abs(os.tick - fs.tick) < 30, `server ticks: ${os.tick} vs ${fs.tick}`);
  assert(!(await owner.evaluate(() => 'match' in window.__paco.room)), 'the match must not run in the browser');
  await owner.screenshot({ path: `${OUT}/14-server-owner.png` });
  await owner.close();
  await friend.bringToFront();
  await friend.waitForFunction(() => window.__paco.room?.isOwner && window.__paco.snapshot.players[0].connected === false);
  await friend.screenshot({ path: `${OUT}/15-server-friend.png` });
  await friend.close();
  await relay.close();

  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
  console.log('SMOKE OK – screenshots in', OUT);
} catch (e) {
  console.error('SMOKE FAILED:', e.message);
  if (errors.length) console.error(errors.join('\n'));
  process.exitCode = 1;
} finally {
  // browser.close() can hang in some sandboxes; never let cleanup block the exit.
  await Promise.race([browser?.close().catch(() => {}), sleep(3000)]);
  await Promise.race([server.close(), sleep(2000)]);
  process.exit(process.exitCode ?? 0);
}
