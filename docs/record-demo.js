// 문서용 GIF·스크린샷 녹화 (데모 환경 http://127.0.0.1:8092/)
// 필요한 것: npm i puppeteer-core gifenc pngjs, Chrome. 경로는 환경변수로 바꾼다.
//   PUPPETEER_CORE=puppeteer-core 모듈 경로, CHROME_PATH=Chrome 실행 파일
const puppeteer = require(process.env.PUPPETEER_CORE || 'puppeteer-core');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const { PNG } = require('pngjs');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const B = 'http://127.0.0.1:8092/';
const OUT = process.argv[2] || __dirname + '/images/';
const W = 1280, H = 800;
fs.mkdirSync(OUT, { recursive: true });

let page, frames = [], pos = { x: 640, y: 400 };

async function addCursor() {
  await page.evaluate(() => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div');
    c.id = '__cur';
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.5L10 19z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    c.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;transform:translate(640px,400px)';
    document.body.appendChild(c);
    window.__moveCur = (x, y) => { c.style.transform = `translate(${x - 4}px,${y - 2}px)`; };
  });
}
async function frame(ms = 100) { frames.push({ png: await page.screenshot({ type: 'png' }), delay: ms }); }
async function hold(ms) { await sleep(Math.min(ms, 400)); await frame(ms); }
async function moveTo(x, y, steps = 5) {
  const from = { ...pos };
  for (let k = 1; k <= steps; k++) {
    const t = k / steps, e = t * t * (3 - 2 * t);
    pos = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
    await page.mouse.move(pos.x, pos.y);
    await page.evaluate((a, b) => window.__moveCur && window.__moveCur(a, b), pos.x, pos.y);
    await frame(70);
  }
}
/** fn은 페이지 안에서 요소를 돌려준다. 화면 안으로 들여온 뒤 가운데 좌표를 준다. */
async function center(fn, arg, dx = 0.5, dy = 0.5) {
  const r = await page.evaluate((src, a, fx, fy) => {
    const el = (new Function('a', 'return (' + src + ')(a)'))(a);
    if (!el) return null;
    const b0 = el.getBoundingClientRect();
    if (b0.top < 70 || b0.bottom > innerHeight - 20) el.scrollIntoView({ block: 'center' });
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width * fx, y: b.top + b.height * fy };
  }, fn.toString(), arg, dx, dy);
  if (!r) throw new Error('요소 없음: ' + fn.toString() + ' ' + arg);
  return r;
}
async function click(fn, arg, wait = 700, dx = 0.5, dy = 0.5) {
  const c = await center(fn, arg, dx, dy);
  await sleep(150);
  await moveTo(c.x, c.y);
  await frame(250);
  await page.mouse.down(); await page.mouse.up();
  await sleep(wait);
  await frame(500);
}
const byText = (sel, text) => [(a) => [...document.querySelectorAll(a[0])].find(e => e.textContent.trim().startsWith(a[1])), [sel, text]];
const q = sel => [(a) => document.querySelector(a), sel];

function saveGif(name) {
  const gif = GIFEncoder();
  for (const f of frames) {
    const { data } = PNG.sync.read(Buffer.from(f.png));
    const palette = quantize(data, 256, { format: 'rgb444' });
    gif.writeFrame(applyPalette(data, palette, 'rgb444'), W, H, { palette, delay: f.delay });
  }
  gif.finish();
  fs.writeFileSync(OUT + name, Buffer.from(gif.bytes()));
  console.log(name, frames.length, 'frames', Math.round(fs.statSync(OUT + name).size / 1024) + 'KB');
  frames = [];
}
async function open(hash, wait = 1500) {
  await page.goto(B + hash); await page.reload(); await sleep(wait); await addCursor();
}
async function shot(name, hash, wait = 2500, before) {
  await page.goto(B + hash); await page.reload(); await sleep(wait);
  if (before) await before();
  await page.screenshot({ path: OUT + name });
  console.log(name);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none'] });
  page = await browser.newPage(); await page.setViewport({ width: W, height: H });
  const errs = []; page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', e => errs.push('PAGEERROR ' + e.message));

  // ── GIF 1: 지표 탐색 → 겹쳐 보기 → 끌어서 확대 → 대시보드에 추가
  await open('#tab=explore');
  await hold(1200);
  await click(...q('[data-ex-plugin="cpu"]'));
  for (const h of ['web01', 'web02', 'was01']) {
    await click((a) => [...document.querySelectorAll('#exHosts label')].find(l => l.textContent.includes(a) && l.textContent.includes('shop')), h, 500, 0.06);
  }
  await click(...q('[data-ex-mode="overlay"]'), 1800);
  await hold(1500);
  // 차트를 끌어 그 구간으로 확대
  const a = await center(...q('#exResult svg'), 0.45, 0.5), b = await center(...q('#exResult svg'), 0.7, 0.5);
  await moveTo(a.x, a.y);
  await page.mouse.down(); await frame(150);
  await moveTo(b.x, b.y, 7);
  await frame(400);
  await page.mouse.up(); await sleep(1800); await frame(1800);
  await click(...q('[data-range-back]'), 1500);
  await hold(800);
  await click(...q('[data-ex-add]'), 600);
  const n = await center(...q('#dfNew'));
  await moveTo(n.x, n.y); await page.mouse.click(n.x, n.y);
  for (const ch of '웹 서버 CPU') { await page.keyboard.type(ch); }
  await sleep(200); await frame(600);
  await click(...q('[data-dash-add-save]'), 1200);
  await hold(900);
  await click(...q('.nav-item[data-tab="dashboard"]'), 2200);
  await hold(2500);
  saveGif('explore.gif');

  // 대시보드에 그래프를 하나 더 (화면 없이): shop 서버의 디스크를 나란히
  await open('#tab=explore');
  await page.click('[data-ex-plugin="df"]'); await sleep(400);
  await page.select('#exServer', 'm-127-0-0-1-8093'); await sleep(400);
  await page.type('#exHostSearch', 'shop'); await sleep(600);
  await page.click('[data-ex-all="1"]'); await sleep(400);
  await page.click('[data-ex-mode="tile"]'); await sleep(1500);
  await page.click('[data-ex-add]'); await sleep(500);
  await page.evaluate(() => { document.querySelector('#dfTitle').value = '디스크 사용률 · shop 6대'; const w = document.querySelector('#dashForm [name=wide]'); if (!w.checked) w.click(); });
  await page.click('[data-dash-add-save]'); await sleep(1200);

  // ── GIF 2: 현황 → 그룹별 조회 → 분류 → 그래프 클릭 → 상세 조회에서 기간 변경
  await open('#tab=status');
  await hold(1500);
  await click((x) => document.querySelector('[data-go-browse]'), null, 1500);
  await click((x) => [...document.querySelectorAll('#view-browse button, #view-browse a')].find(e => e.textContent.trim().startsWith('shop')), null, 2500);
  await hold(1200);
  await click((x) => [...document.querySelectorAll('#view-browse .mm-chip-toggle, #view-browse button')].find(e => /^disk/.test(e.textContent.trim())), null, 2200);
  await hold(1200);
  await click((x) => [...document.querySelectorAll('#view-browse .mm-graph')].find(g => g.textContent.includes('db01'))?.querySelector('svg'), null, 2000, 0.5, 0.4);
  await hold(1500);
  const z = await center(...q('#zRange'));
  await moveTo(z.x, z.y); await frame(400);
  const opts = await page.evaluate(() => [...document.querySelector('#zRange').options].map(o => [o.value, o.textContent]));
  const week = (opts.find(o => /1주|7일/.test(o[1])) || opts[2])[0];
  await page.select('#zRange', week); await sleep(2000); await frame(2200);
  const month = (opts.find(o => /1개월|30일|1달/.test(o[1])) || opts[3])[0];
  await page.select('#zRange', month); await sleep(2000); await frame(2500);
  saveGif('browse.gif');
  console.log('zoom options', JSON.stringify(opts));

  // ── 스크린샷
  await shot('status.png', '#tab=status', 1500);
  await shot('hosts.png', '#tab=hosts', 1500);
  await shot('browse.png', '#tab=browse&i=m-127-0-0-1-8093&grp=shop', 4000);
  await shot('problems.png', '#tab=problems', 4000);
  await shot('dashboard.png', '#tab=dashboard', 4500);
  await shot('servers.png', '#tab=servers', 2000);
  await shot('detail.png', '#tab=browse&i=m-127-0-0-1-8093&grp=shop', 4000, async () => {
    await page.evaluate(() => [...document.querySelectorAll('#view-browse .mm-graph')].find(g => g.textContent.includes('web01') && g.querySelector('.mm-legend'))?.querySelector('[data-zoom], .mm-icon-btn')?.click());
    await sleep(2500);
  });
  await shot('explore.png', '#tab=explore', 1500, async () => {
    await page.click('[data-ex-plugin="load"]'); await sleep(300);
    await page.type('#exHostSearch', 'api'); await sleep(500);
    await page.click('[data-ex-all="1"]'); await sleep(300);
    await page.click('[data-ex-mode="overlay"]'); await sleep(2500);
    await page.evaluate(() => window.scrollTo(0, 0));
  });
  await page.evaluate(() => localStorage.setItem('viewnagios_theme', 'dark'));
  await shot('dashboard-dark.png', '#tab=dashboard', 4500);
  await page.evaluate(() => localStorage.removeItem('viewnagios_theme'));

  console.log('errors', JSON.stringify(errs));
  await browser.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
