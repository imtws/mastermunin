/* =========================================================================
 * MasterMunin 화면
 *
 * 조회가 중심이다: Munin 첫 화면처럼 그룹과 서버를 따라 내려가며 보고(개요),
 * 지표와 서버를 골라 겹쳐 보고(지표 탐색), 자주 보는 그래프를 대시보드에 모아 둔다.
 * 기간은 화면 위에서 한 번 고르면 모든 그래프에 적용된다.
 *
 * 탭: status(현황) · hosts(서버 목록) · browse(그룹별 조회) · explore(지표 탐색) · dashboard(대시보드)
 *     · problems(임계치 초과) · servers(Munin 서버 관리)
 * 주소의 #tab=...&... 에 현재 화면을 적어 새로고침·뒤로 가기에도 유지한다.
 * ========================================================================= */
(function () {
    'use strict';

    const TITLES = {
        status: '현황', hosts: '서버 목록', browse: '그룹별 조회', dashboard: '대시보드', explore: '지표 탐색',
        problems: '임계치 초과', servers: 'Munin 서버 관리',
    };
    // 기간을 고르는 화면
    const RANGE_TABS = ['browse', 'dashboard', 'explore'];
    const RANGES = [[3600, '최근 1시간'], [3 * 3600, '최근 3시간'], [12 * 3600, '최근 12시간'], [86400, '최근 1일'],
        [7 * 86400, '최근 1주'], [31 * 86400, '최근 1달'], [365 * 86400, '최근 1년']];
    // Munin이 미리 그려 두는 그래프와 길이가 같은 기간
    const STATIC = { 86400: 'day', [7 * 86400]: 'week', [31 * 86400]: 'month', [365 * 86400]: 'year' };
    const STATS = { avg: '평균', max: '최대', min: '최소' };
    const LEVEL_LABEL = { critical: 'Critical', warning: 'Warning', unknown: 'Unknown' };
    // 값이 끊긴 서버의 임계치 항목: Munin이 마지막으로 받은 값으로 내린 판정이 그대로 남아 있는 것이다
    const LAST_PILL = '<span class="pill pill-stale" title="이 서버는 최근 값이 들어오지 않습니다. Munin이 마지막으로 받은 값으로 내린 판정이 남아 있는 것입니다.">마지막 값 기준</span>';
    const LEVEL_PILL = { critical: 'pill-crit', warning: 'pill-warn', unknown: 'pill-unknown' };

    const store = {
        get(k, d) { try { const v = localStorage.getItem('mastermunin_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
        set(k, v) { try { localStorage.setItem('mastermunin_' + k, JSON.stringify(v)); } catch {} },
    };

    // chip.js가 서버 색을 찾을 때 쓴다
    const MN = window.MN = { instances: [] };
    const S = {
        tab: 'status', args: {},
        hl: { i: '', state: '', q: '', page: 0 },            // 서버 목록의 필터
        range: store.get('range', { sec: 86400 }),          // { sec } 또는 { from, to }
        auto: store.get('auto', 0),
        servers: [], serverMap: {},
        hosts: null, problems: null, plugins: null,
        dashboards: [], dashId: store.get('dash', ''),
        problemsFilter: { level: '', i: '', q: '' },
        // 개요: 펼친 가지(open), 그룹 화면의 분류(cat)·묶는 기준(by), 서버 화면의 분류(hcat)
        br: { q: '', open: new Set(), cat: store.get('br_cat', ''), by: store.get('br_by', 'plugin'), cols: store.get('br_cols', 3), hcat: '', key: '', data: null },
        ex: { plugin: '', pluginQ: '', hostSet: null, selected: new Set(), i: '', co: '', q: '', mode: '', stat: 'avg', cols: 3, field: '', result: null },
    };

    // ── 도우미 ────────────────────────────────────────────────────────────
    const $ = (sel, root = document) => root.querySelector(sel);
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const view = tab => document.getElementById('view-' + tab);
    const num = n => Number(n || 0).toLocaleString();
    const toast = (title, msg = '', type = 'success') => window.showToast(title, msg, type);

    async function api(action, params = {}) {
        return parse(await fetch('api.php?' + new URLSearchParams({ action, ...params }), { credentials: 'same-origin' }));
    }
    // 같은 값 조회는 잠깐(1분) 브라우저에 들고 있다가 다시 쓴다: 탭을 오가거나 같은 지표를 여러 곳에서 볼 때 다시 받지 않는다.
    // 새로고침 단추는 이것을 비우고 다시 받는다.
    const seriesMem = new Map();
    function series(body) {
        const key = JSON.stringify([body.plugin, body.stat || 'avg', Math.floor(body.start / 300), Math.floor(body.end / 300), body.targets.map(t => t.i + '\t' + t.p)]);
        const hit = seriesMem.get(key);
        if (hit && Date.now() - hit.at < 60000) return hit.p;
        const p = post('series', body);
        seriesMem.set(key, { at: Date.now(), p });
        p.catch(() => seriesMem.delete(key));
        if (seriesMem.size > 60) seriesMem.delete(seriesMem.keys().next().value);
        return p;
    }
    /** 받는 동안 보여 주는 자리 표시. 그래프가 놓일 칸 수와 크기를 그대로 잡아 둔다. */
    const SKEL_CHART = '<div class="mm-skel mm-skel-chart" role="status" aria-label="불러오는 중"></div>';
    function skelTiles(n, cols) {
        return `<div class="mm-skel mm-skel-line"></div><div ${gridAttr(cols, n)}>${
            Array.from({ length: Math.min(n, 24) }, () => `<article class="mm-graph"><div class="mm-skel mm-skel-line short"></div>${SKEL_CHART}</article>`).join('')}</div>`;
    }

    async function post(action, body = {}) {
        return parse(await fetch('api.php?action=' + encodeURIComponent(action), {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'MasterMunin' },
            body: JSON.stringify(body),
        }));
    }
    async function parse(res) {
        let json = null;
        try { json = await res.json(); } catch {}
        if (!json || !json.success) throw new Error(json?.message || `요청 실패 (HTTP ${res.status})`);
        return json;
    }

    function ago(ts) {
        if (!ts) return '-';
        const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
        if (s < 60) return '방금';
        if (s < 3600) return Math.floor(s / 60) + '분 전';
        if (s < 86400) return Math.floor(s / 3600) + '시간 전';
        return Math.floor(s / 86400) + '일 전';
    }

    const chip = (id, opts) => window.serverChip({ instance_id: id, instance_name: S.serverMap[id]?.name || id }, opts);
    const hostName = path => path.slice(path.lastIndexOf('/') + 1);
    const groupName = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const keyOf = t => t.i + '\t' + t.p;

    function serverOptions(selected, label = '전체 서버') {
        return `<option value="">${label}</option>` + S.servers.map(s =>
            `<option value="${esc(s.instance_id)}" ${s.instance_id === selected ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
    }
    const coKey = h => h.company.toLowerCase();
    /** 업체 선택 상자의 내용. hosts에 있는 업체만, 호스트 수와 함께 보여 준다. */
    function companyOptions(hosts, selected) {
        const map = new Map();
        hosts.forEach(h => { const k = coKey(h); const e = map.get(k) || { name: h.company, n: 0 }; e.n++; map.set(k, e); });
        return '<option value="">전체 업체</option>' + [...map].sort((a, b) => a[0].localeCompare(b[0])).map(([k, e]) =>
            `<option value="${esc(k)}" ${k === selected ? 'selected' : ''}>${esc(e.name)} (${e.n})</option>`).join('');
    }
    /**
     * 그래프 격자의 속성. 그래프 수(n)가 열 수보다 적으면 열 수를 줄여 남는 자리 없이 가로로 넓게 쓴다.
     * (3열인데 그래프가 하나면 한 줄 전체를 쓴다)
     */
    const gridAttr = (cols, n) => `class="mm-graphs" data-n="${n}" style="--mm-cols:${Math.max(1, Math.min(cols, n))}"`;
    /** 열 수를 바꿨을 때 이미 그려 둔 격자에 반영한다 */
    function applyCols(root, cols) {
        root?.querySelectorAll('.mm-graphs').forEach(g => g.style.setProperty('--mm-cols', Math.max(1, Math.min(cols, +g.dataset.n || cols))));
    }
    function colsSelect(current, id) {
        return `<select id="${id}" class="modal-input mm-select" title="한 줄에 놓을 그래프 수">${[1, 2, 3, 4].map(n =>
            `<option value="${n}" ${n === current ? 'selected' : ''}>${n}열</option>`).join('')}</select>`;
    }
    function searchBox(id, value, placeholder) {
        return `<div class="search-input-wrap"><input type="search" id="${id}" class="search-input" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="off"></div>`;
    }

    // ── 조회 기간 ─────────────────────────────────────────────────────────
    const toLocal = ts => new Date(ts * 1000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

    function rangeBounds() {
        if (S.range.from) return [S.range.from, S.range.to];
        const now = Math.floor(Date.now() / 1000);
        return [now - S.range.sec, now];
    }

    /**
     * 지금 기간에 맞는 Munin 그래프(PNG) 주소.
     * 일·주·월·년과 길이가 같으면 Munin이 미리 그려 둔 그림을 쓰고, 아니면 munin-cgi-graph에 그 기간을 그리게 한다.
     * 그 서버가 임의 기간을 못 그리면 가장 가까운 일·주·월·년 그림을 쓴다.
     */
    function graphUrl(i, p, g, opt = {}) {
        const q = { action: 'graph', i, p, g };
        // opt.bounds: 화면 조회 기간 대신 쓸 [시작, 끝] (크게 보기). opt.exact: 직접 지정한 기간이라 끝 시각이 고정이다.
        const [from, to] = opt.fixed ? [0, 0] : opt.bounds || rangeBounds();
        const exact = opt.bounds ? !!opt.exact : !!S.range.from;
        const span = to - from;
        if (opt.fixed) q.period = opt.fixed;
        else if (!exact && STATIC[span]) q.period = STATIC[span];
        else if (S.serverMap[i]?.cgi) Object.assign(q, { from, to, w: opt.w || 520, h: opt.h || 200 });
        else q.period = span <= 2 * 86400 ? 'day' : span <= 14 * 86400 ? 'week' : span <= 62 * 86400 ? 'month' : 'year';
        return 'api.php?' + new URLSearchParams(q);
    }
    /** 이 서버들 가운데 고른 기간을 그대로 못 그리는 서버 이름 */
    function approxServers(ids) {
        const [from, to] = rangeBounds();
        if (!S.range.from && STATIC[to - from]) return [];
        return [...new Set(ids)].filter(id => !S.serverMap[id]?.cgi).map(id => S.serverMap[id]?.name || id);
    }

    /** 기간 고르는 줄. 그래프를 보는 화면(그룹별 조회·지표 탐색·대시보드)의 도구 줄에 넣는다. */
    function rangeBarInner() {
        const custom = !!S.range.from || S.rangeEditing;
        let fromTo = '';
        if (custom) {
            const [from, to] = rangeBounds();
            fromTo = `<span class="mm-range-custom">
                <input type="datetime-local" class="modal-input" data-range-from aria-label="시작" value="${toLocal(from)}">
                <span class="text-sub">~</span>
                <input type="datetime-local" class="modal-input" data-range-to aria-label="끝" value="${toLocal(to)}">
                <button type="button" class="btn btn-primary btn-sm" data-range-apply>적용</button>
            </span>`;
        }
        return `${S.prevRange ? '<button type="button" class="btn btn-secondary btn-sm" data-range-back title="확대하기 전 조회 기간으로 돌아갑니다">← 이전 기간</button>' : ''}
            ${fromTo}
            <select class="modal-input mm-select" data-range-select title="조회 기간" aria-label="조회 기간">${RANGES.map(([sec, l]) =>
                `<option value="${sec}" ${!custom && S.range.sec === sec ? 'selected' : ''}>${l}</option>`).join('')}
                <option value="custom" ${custom ? 'selected' : ''}>직접 지정…</option></select>
            <select class="modal-input mm-select" data-auto-refresh title="자동 새로고침" aria-label="자동 새로고침">${[[0, '자동 새로고침 끔'], [60, '1분마다'], [300, '5분마다']].map(([v, l]) =>
                `<option value="${v}" ${S.auto === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    }
    const rangeBar = () => `<div class="mm-range" data-range-bar>${rangeBarInner()}</div>`;
    function renderRangeBar() {
        document.querySelectorAll('[data-range-bar]').forEach(el => { el.innerHTML = rangeBarInner(); });
    }
    function setRange(r, keepPrev = false) {
        S.prevRange = keepPrev ? (S.prevRange || S.range) : null;
        S.range = r;
        S.rangeEditing = false;
        store.set('range', r);
        renderRangeBar();
        redrawGraphs();
    }

    /** 차트에서 끌어 고른 구간으로 확대한다. "이전 기간"으로 되돌릴 수 있다. */
    function zoomRange(from, to) {
        from = Math.floor(from); to = Math.ceil(to);
        if (to - from < 600) return toast('구간이 너무 짧습니다', '10분 이상 끌어서 고르세요', 'warning');
        setRange({ from, to }, true);
    }

    /** 기간이 바뀌었거나 새로고침할 때 그래프만 다시 그린다. */
    function redrawGraphs() {
        if (S.tab === 'dashboard') drawWidgets();
        else if (S.tab === 'explore' && S.ex.result) runExplore();
        else if (S.tab === 'browse' && $('#brMain')) renderBrowseMain();
    }

    // ── 그래프 그리기 (지표 탐색과 대시보드가 같이 쓴다) ───────────────────
    /**
     * 그래프 한 칸. 값을 받을 수 있는 서버(export)는 직접 그리는 차트 칸을 만들고(watchTiles가 채운다),
     * 아닌 서버는 Munin이 그린 그림을 넣고 머리에 "CGI 미적용"을 적는다.
     * o.png: 차트 칸을 만들지 않고 Munin 그림으로 둔다. o.fixed: 조회 기간 대신 일·주·월·년 고정.
     */
    function graphCard(o) {
        const data = `data-i="${esc(o.i)}" data-p="${esc(o.p)}" data-g="${esc(o.g)}" data-t="${esc(o.title)}"`;
        const level = o.level && o.level !== 'ok' ? `data-level="${o.level}"` : '';
        const hasExport = !!S.serverMap[o.i]?.has_export;
        if (hasExport && !o.png) {
            return `<article class="mm-graph" ${level}>
                <div class="mm-graph-head${o.wrap ? ' is-wrap' : ''}">${o.head}<button type="button" class="mm-icon-btn" data-zoom ${data} title="상세 조회" aria-label="상세 조회">${ZOOM_ICON}</button></div>
                <div class="mm-tile-chart" data-own-tile ${data} ${o.fixed ? `data-fixed="${o.fixed}"` : ''}>${SKEL_CHART}</div>
            </article>`;
        }
        return `<article class="mm-graph" ${level}>
            <div class="mm-graph-head${o.wrap ? ' is-wrap' : ''}">${o.head}${hasExport ? ''
                : '<span class="mm-badge-off" title="이 Munin 서버에 export 스크립트(CGI)가 없어 Munin이 그린 그림으로 보여 줍니다">CGI 미적용</span>'}</div>
            <button type="button" class="mm-graph-img" data-zoom ${data} title="크게 보기">
                <img loading="lazy" alt="${esc(o.title)}" src="${esc(graphUrl(o.i, o.p, o.g, { fixed: o.fixed }))}">
            </button>
        </article>`;
    }

    // ── 직접 그리는 차트 칸 채우기 (개요·임계치 초과) ──
    // 화면에 들어온 칸만 채우고, 같은 Munin 서버·같은 지표의 값은 그 화면의 서버들을 한 번에 받아 나눠 쓴다.
    let tileCache = new Map(), tileQueue = [], tileActive = 0, tileWatch = null, tileRoot = null;
    const FIXED_SEC = { day: 86400, week: 7 * 86400, month: 31 * 86400, year: 365 * 86400 };

    function watchTiles(root) {
        tileWatch?.disconnect();
        tileCache = new Map();
        tileQueue = [];
        tileRoot = root;
        const tiles = root.querySelectorAll('[data-own-tile]');
        if (!tiles.length) return;
        tileWatch = new IntersectionObserver(entries => entries.forEach(e => {
            if (!e.isIntersecting) return;
            tileWatch.unobserve(e.target);
            fillTile(e.target);
        }), { rootMargin: '300px' });
        tiles.forEach(t => tileWatch.observe(t));
    }

    /** 원격 요청은 한 번에 3건까지만 보낸다 */
    function tileLimit(fn) {
        return new Promise((resolve, reject) => {
            tileQueue.push(() => fn().then(resolve, reject));
            tilePump();
        });
    }
    function tilePump() {
        while (tileActive < 3 && tileQueue.length) {
            tileActive++;
            tileQueue.shift()().finally(() => { tileActive--; tilePump(); });
        }
    }

    /** 이 화면에서 한 Munin 서버의 한 지표 값: path → series */
    function tileSeries(i, g, fixed) {
        const key = i + '\t' + g + '\t' + (fixed || '');
        if (!tileCache.has(key)) {
            const paths = [...new Set([...tileRoot.querySelectorAll('[data-own-tile]')]
                .filter(t => t.dataset.i === i && t.dataset.g === g && (t.dataset.fixed || '') === (fixed || '')).map(t => t.dataset.p))];
            const now = Math.floor(Date.now() / 1000);
            const [start, end] = fixed ? [now - FIXED_SEC[fixed], now] : rangeBounds();
            const chunks = [];
            for (let k = 0; k < paths.length; k += 60) chunks.push(paths.slice(k, k + 60));     // series는 한 번에 60대까지
            tileCache.set(key, Promise.all(chunks.map(c => tileLimit(() =>
                series({ plugin: g, targets: c.map(hp => ({ i, p: hp })), stat: 'avg', start, end }))))
                .then(rs => new Map(rs.flatMap(r => r.series).map(x => [x.path, x])))
                .catch(() => new Map()));
        }
        return tileCache.get(key);
    }

    async function fillTile(el) {
        const d = el.dataset;
        const x = (await tileSeries(d.i, d.g, d.fixed)).get(d.p);
        if (!el.isConnected) return;
        if (!x || !x.fields.length) {
            // export가 있는 서버인데 값이 없는 지표다 (Munin에 등록만 되고 수집된 적이 없는 경우 등). Munin 그림도 비어 있으므로 글로 알린다.
            el.innerHTML = `<div class="mm-chart-empty" title="${esc(x?.error || '')}">수집된 값이 없습니다</div>`;
            return;
        }
        const F = pickFields([x], '', true);
        const series = F.picked.map((name, slot) => ({ label: F.labelOf[name], slot, points: pointsOf(x.fields.find(f => f.name === name)) }));
        // 기간이 고정인 칸(임계치 초과)은 끌어서 확대하지 않는다
        // 그래프를 누르면 상세 조회가 열린다 (끌면 그 구간으로 확대)
        window.MMChart.render(el, { series, title: d.t, unit: x.vlabel, height: 200, legend: series.length > 1, hint: false,
            onZoom: d.fixed ? null : zoomRange, onClick: () => openGraph(d.i, d.p, d.g, d.t) });
    }

    // 이미지를 못 받으면 깨진 그림 대신 글자로 보여 준다
    document.addEventListener('error', ev => {
        const img = ev.target;
        if (img.tagName !== 'IMG' || !img.closest('.mm-graph-img, .mm-zoom-img')) return;
        const box = img.parentElement;
        box.classList.add('is-error');
        box.textContent = '그래프를 불러오지 못했습니다';
    }, true);

    function tilesHtml(r, cols) {
        const approx = approxServers(r.targets.map(t => t.i));
        return (approx.length ? `<div class="mm-note">고른 기간을 그대로 그리지 못하는 서버(${approx.map(esc).join(', ')})는 가장 가까운 일·주·월·년 그래프로 보여 줍니다.</div>` : '')
            + `<div ${gridAttr(cols, r.targets.length)}>${r.targets.map(t => graphCard({
                png: true, i: t.i, p: t.p, g: r.plugin, title: `${hostName(t.p)} · ${r.title}`,
                head: `${chip(t.i, { small: true })}<button class="mm-link mm-graph-title" data-host-i="${esc(t.i)}" data-host-p="${esc(t.p)}">${esc(hostName(t.p))}</button>
                    <span class="mm-graph-sub">${esc(groupName(t.p))}</span>`,
            })).join('')}</div>`;
    }

    const ZOOM_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>';
    const redraws = new WeakMap();     // 결과 상자 → 값(필드) 단추를 눌렀을 때 다시 그리는 함수

    /**
     * 값(필드) 고르기. list: 값을 받은 series들, chosen: "이름,이름", all: 고른 것이 없을 때 전부 켤지(아니면 첫 값만).
     * Munin 그래프에서 숨긴 필드(graph no)는 뒤로 보내고 기본 선택에서 뺀다.
     */
    function pickFields(list, chosen, all) {
        const MAX = window.MMChart.MAX_SERIES;
        const fields = [];
        list.forEach(s => s.fields.forEach(f => { if (!fields.some(x => x.name === f.name)) fields.push({ name: f.name, label: f.label, hidden: f.hidden }); }));
        fields.sort((a, b) => a.hidden - b.hidden);
        // 표시 이름이 겹치면(예: network의 down·up이 둘 다 "pps") 필드 이름을 붙여 구분한다
        const dup = new Set(fields.map(f => f.label).filter((l, k, all) => all.indexOf(l) !== k));
        const labelOf = Object.fromEntries(fields.map(f => [f.name, dup.has(f.label) ? `${f.label} (${f.name})` : f.label]));
        fields.forEach(f => { f.label = labelOf[f.name]; });
        const names = fields.map(f => f.name);
        const wanted = String(chosen || '').split(',').filter(n => names.includes(n));
        const shown = fields.filter(f => !f.hidden);
        const picked = wanted.length ? names.filter(n => wanted.includes(n))
            : all ? (shown.length ? shown : fields).slice(0, MAX).map(f => f.name) : [names[0]];
        return { fields, names, picked, labelOf };
    }
    /** 값 단추 줄. dots: 단추에 선 색을 같이 보여 준다 (범례를 겸한다). */
    function fieldChips(F, dots) {
        if (F.fields.length < 2) return '';
        const all = F.picked.length === F.names.length;
        return `<div class="mm-fields" role="group" aria-label="값">
            <span class="mm-fields-label">값</span>
            <button type="button" class="mm-chip-toggle ${all ? 'on' : ''}" data-field="*" aria-pressed="${all}">전체</button>
            ${F.fields.map(f => {
                const k = F.picked.indexOf(f.name);
                return `<button type="button" class="mm-chip-toggle ${k >= 0 ? 'on' : ''}" data-field="${esc(f.name)}" aria-pressed="${k >= 0}" title="${esc(f.name)}">${
                    dots && k >= 0 && k < window.MMChart.MAX_SERIES ? `<i style="background:var(--mm-s${k + 1})"></i>` : ''}${esc(f.label)}</button>`;
            }).join('')}
        </div>`;
    }
    /** 값 단추: 누르면 켜고 끈다 (하나는 남긴다). "전체"는 모두 켜거나 첫 값만 남긴다. */
    function bindFields(box, r, o, F) {
        redraws.set(box, name => {
            const next = name === '*' ? (F.picked.length === F.names.length ? [F.names[0]] : F.names)
                : F.picked.includes(name) ? F.picked.filter(n => n !== name) : F.names.filter(n => n === name || F.picked.includes(n));
            if (!next.length) return;
            const v = next.join(',');
            o.onField?.(v);
            drawResult(box, r, { ...o, field: v });
        });
    }
    const pointsOf = f => f.values.map((v, n) => [f.start + n * f.step, v]);

    /**
     * r: { plugin, title, targets, mode, data(series 응답. 값을 줄 서버가 없으면 null) }
     * o: { cols, field("이름,이름"), height, compact, onField(값), onZoom(from, to), bounds }
     */
    function drawResult(box, r, o) {
        if (r.mode === 'tile') return drawTiles(box, r, o);
        const d = r.data, MAX = window.MMChart.MAX_SERIES;
        const usable = d.series.filter(s => s.fields.length);
        const notes = [];
        if (d.no_export.length) {
            notes.push(`<b>${d.no_export.map(id => esc(S.serverMap[id]?.name || id)).join(', ')}</b>:
                export 스크립트를 올리지 않아 값을 가져올 수 없습니다 ("Munin 서버 관리"의 안내 참고).`);
        }
        d.errors.forEach(e => notes.push(`<b>${esc(S.serverMap[e.instance_id]?.name || e.instance_id)}</b>: ${esc(e.message)}`));
        d.series.filter(s => !s.fields.length).forEach(s => notes.push(`<b>${esc(hostName(s.path))}</b>: ${esc(s.error || '값이 없습니다')}`));
        const noteHtml = () => notes.map(n => `<div class="mm-note">${n}</div>`).join('');

        if (!usable.length) {
            // 값을 줄 수 있는 서버가 하나도 없으면 Munin 그래프를 나란히 놓는다
            box.innerHTML = noteHtml() + tilesHtml(r, o.cols);
            return;
        }
        // 고른 값이 없으면: 서버가 한 대면 그 그래프의 값 전부, 여러 대면 첫 값 하나
        const F = pickFields(usable, o.field, usable.length === 1);

        // 선 하나 = 서버 × 값. 이름은 구분에 필요한 것만 쓴다.
        const multiHost = usable.length > 1, multiField = F.picked.length > 1;
        const lines = [];
        usable.forEach(s => F.picked.forEach(name => {
            const f = s.fields.find(x => x.name === name);
            if (!f) return;
            lines.push({
                label: multiHost && multiField ? `${hostName(s.path)} · ${F.labelOf[name]}` : multiField ? F.labelOf[name] : hostName(s.path),
                points: pointsOf(f),
            });
        }));
        if (lines.length > MAX) {
            notes.push(`한 그래프에는 색으로 구분할 수 있는 <b>${MAX}개 선</b>까지만 그립니다
                (지금 서버 ${usable.length}대 × 값 ${F.picked.length}개 = ${lines.length}개). 서버나 값을 줄이거나 "서버별로 나란히"로 보세요.`);
        }
        const series = lines.slice(0, MAX).map((l, slot) => ({ ...l, slot }));

        box.innerHTML = `${noteHtml()}
            ${o.compact ? '' : `<div class="mm-result-head"><h3>${esc(r.title)}</h3><span class="text-sub text-xs font-mono">${esc(r.plugin)}</span></div>`}
            ${fieldChips(F, false)}
            <div data-chart></div>
            <details class="mm-table-toggle"><summary>표로 보기</summary><div class="mm-table-wrap">${window.MMChart.table(series)}</div></details>`;
        window.MMChart.render($('[data-chart]', box), { series, unit: usable[0].vlabel, title: r.title, height: o.height, onZoom: o.onZoom || zoomRange });
        bindFields(box, r, o, F);
    }

    /**
     * 서버별로 나란히: 값을 받을 수 있는 서버는 직접 그린 차트로, 아닌 서버는 Munin이 그린 그림으로 놓는다.
     * 색은 값(필드)마다 고정이라 어느 칸에서나 같은 값이 같은 색이다. 값 단추가 범례를 겸한다.
     */
    function drawTiles(box, r, o) {
        const MAX = window.MMChart.MAX_SERIES;
        const got = new Map((r.data?.series || []).filter(s => s.fields.length).map(s => [s.instance_id + '\t' + s.path, s]));
        if (!got.size) {
            box.innerHTML = tilesHtml(r, o.cols);
            return;
        }
        const F = pickFields([...got.values()], o.field, true);
        const drawn = F.picked.slice(0, MAX);
        const rest = r.targets.filter(t => !got.has(keyOf(t)));
        const approx = approxServers(rest.map(t => t.i));
        const unit = [...got.values()][0].vlabel;
        box.innerHTML = (F.picked.length > MAX ? `<div class="mm-note">한 그래프에는 색으로 구분할 수 있는 <b>${MAX}개 값</b>까지만 그립니다. 나머지는 값 단추에서 바꿔 보세요.</div>` : '')
            + (approx.length ? `<div class="mm-note">고른 기간을 그대로 그리지 못하는 서버(${approx.map(esc).join(', ')})는 가장 가까운 일·주·월·년 그래프로 보여 줍니다.</div>` : '')
            + (F.fields.length > 1 ? fieldChips(F, true) : '')
            + `<div ${gridAttr(o.cols, r.targets.length)}>${r.targets.map((t, k) => {
                const title = `${hostName(t.p)} · ${r.title}`;
                const head = `${chip(t.i, { small: true })}<button class="mm-link mm-graph-title" data-host-i="${esc(t.i)}" data-host-p="${esc(t.p)}" title="${esc(t.p)}">${esc(hostName(t.p))}</button>`;
                if (!got.has(keyOf(t))) {
                    // export가 없는 서버만 Munin 그림으로 둔다. 있는 서버인데 값이 없으면 글로 알린다.
                    if (!S.serverMap[t.i]?.has_export) return graphCard({ png: true, i: t.i, p: t.p, g: r.plugin, title, head });
                    return `<article class="mm-graph"><div class="mm-graph-head">${head}</div>
                        <div class="mm-tile-chart"><div class="mm-chart-empty">수집된 값이 없습니다</div></div></article>`;
                }
                return `<article class="mm-graph">
                    <div class="mm-graph-head">${head}
                        <button type="button" class="mm-icon-btn" data-zoom data-i="${esc(t.i)}" data-p="${esc(t.p)}" data-g="${esc(r.plugin)}" data-t="${esc(title)}" title="상세 조회" aria-label="상세 조회">${ZOOM_ICON}</button></div>
                    <div class="mm-tile-chart" data-tile="${k}"></div>
                </article>`;
            }).join('')}</div>`
            + (unit ? `<div class="mm-tile-unit">단위: ${esc(unit)} · 차트를 끌면 그 구간으로 확대합니다</div>` : '');
        r.targets.forEach((t, k) => {
            const s = got.get(keyOf(t)), el = s && $(`[data-tile="${k}"]`, box);
            if (!el) return;
            const series = drawn.map((name, slot) => {
                const f = s.fields.find(x => x.name === name);
                return f && { label: F.labelOf[name], slot, points: pointsOf(f) };
            }).filter(Boolean);
            window.MMChart.render(el, { series, title: `${hostName(t.p)} · ${r.title}`, height: o.tileHeight || 200, legend: false, onZoom: o.onZoom || zoomRange,
                onClick: () => openGraph(t.i, t.p, r.plugin, `${hostName(t.p)} · ${r.title}`) });
        });
        bindFields(box, r, o, F);
    }

    /** 위젯·탐색 한 건의 데이터를 가져와 그린다. */
    async function loadAndDraw(box, spec, o) {
        const r = { plugin: spec.plugin, title: spec.title, targets: spec.targets, mode: spec.mode, data: null };
        // 나란히 보기도 값을 줄 수 있는 서버가 있으면 값을 받아 직접 그린다
        if (r.mode === 'overlay' || spec.targets.some(t => S.serverMap[t.i]?.has_export)) {
            if (!box.querySelector('[data-chart], [data-tile]')) {
                box.innerHTML = r.mode === 'overlay' ? `<div class="mm-skel mm-skel-chart" style="height:${o.height || 300}px" role="status" aria-label="불러오는 중"></div>`
                    : skelTiles(spec.targets.length, o.cols);
            }
            const [start, end] = o.bounds || rangeBounds();
            try {
                r.data = await series({ plugin: spec.plugin, targets: spec.targets, stat: spec.stat, start, end });
            } catch (e) {
                if (r.mode === 'overlay') {
                    box.innerHTML = `<div class="mm-empty">값을 가져오지 못했습니다: ${esc(e.message)}</div>`;
                    return null;
                }
            }
        }
        if (box.isConnected) drawResult(box, r, o);
        return r;
    }

    // ── 탭 전환 ───────────────────────────────────────────────────────────
    function go(tab, args = {}, push = true) {
        // 예전 주소(#tab=host, #tab=hosts)도 개요로 연다
        if (tab === 'host') tab = 'browse';
        if (!TITLES[tab]) tab = 'status';
        if (tab === 'browse' && args.p && !args.grp) args = { ...args, grp: groupName(args.p) };
        S.tab = tab;
        S.args = args;
        document.querySelectorAll('.tab-view').forEach(v => { v.hidden = v.id !== 'view-' + tab; });
        document.querySelectorAll('.nav-item[data-tab]').forEach(b =>
            b.classList.toggle('active', b.dataset.tab === tab));
        $('#currentViewTitle').textContent = TITLES[tab];
        if (push) {
            const hash = '#' + new URLSearchParams({ tab, ...args });
            if (location.hash !== hash) history.pushState(null, '', hash);
        }
        load(false);
        window.scrollTo(0, 0);
    }

    function fromHash() {
        const p = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
        const tab = p.tab || 'status';
        delete p.tab;
        go(tab, p, false);
    }

    const LOADERS = { status: loadStatus, hosts: loadHostList, browse: loadBrowse, dashboard: loadDashboard, explore: loadExplore, problems: loadProblems, servers: loadServers };

    async function load(silent) {
        const tab = S.tab, el = view(tab);
        if (!silent && !el.dataset.loaded) el.innerHTML = '<div class="toss-card mm-empty">불러오는 중…</div>';
        try {
            await LOADERS[tab](silent);
            el.dataset.loaded = '1';
        } catch (e) {
            if (!silent) el.innerHTML = `<div class="toss-card mm-empty">불러오지 못했습니다: ${esc(e.message)}</div>`;
        }
    }

    /** 서버 목록과 수집 상태 (모든 화면이 쓴다) */
    async function loadOverview() {
        const d = await api('overview');
        S.servers = d.servers;
        S.serverMap = Object.fromEntries(d.servers.map(s => [s.instance_id, s]));
        MN.instances = d.servers;
        window.MNChip.setKnown(d.servers);
        const c = d.collector, el = $('#collectorStatusText');
        el.textContent = c ? `수집 ${ago(c.finished_at)}` + (d.totals.failing ? ` · 실패 ${d.totals.failing}대` : '') : '수집 기록 없음';
        el.closest('.daemon-pill').title = c ? `마지막 수집: ${new Date(c.finished_at * 1000).toLocaleString()} (${(c.duration_ms / 1000).toFixed(1)}초)` : '';
        return d;
    }

    // ── 현황: 모니터링 서버와 호스트가 제대로 수집되고 그래프가 나오는지 한눈에 본다 ──
    // 서버의 그래프 상태: ok 정상 · nodata 최근 1시간 값 없음 · nograph Munin에 그래프 목록 없음 · unknown 확인할 방법 없음
    const DATA_LABEL = { ok: '정상', nodata: '데이터 미수신', nograph: '그래프 미생성', unknown: 'CGI 미적용' };
    const DATA_PILL = { ok: 'pill-ok', nodata: 'pill-warn', nograph: 'pill-warn', unknown: 'pill-stale' };
    const DATA_TIP = {
        ok: '최근 1시간 안에 값이 들어왔습니다',
        nodata: '최근 1시간 동안 들어온 값이 없습니다 (munin-node 통신 확인)',
        nograph: 'Munin에 이 서버의 그래프 목록이 없습니다',
        unknown: '이 Munin 서버에 export 스크립트가 없어 확인할 수 없습니다',
    };
    const isBad = h => h.data === 'nodata' || h.data === 'nograph';

    async function loadStatus(silent) {
        const [, d] = await Promise.all([loadOverview(), api('hosts')]);
        S.hosts = d.hosts;
        S.hostsAt = Date.now();
        const el = view('status');
        const srv = S.servers, bad = S.hosts.filter(isBad);
        const failing = srv.filter(x => !x.ok || x.stale || !x.has_data), stuck = srv.filter(x => x.munin_stale && x.ok);
        const unknown = S.hosts.filter(h => h.data === 'unknown').length;
        const sum = k => srv.reduce((n, x) => n + (x[k] || 0), 0);
        const card = (title, value, sub, cls = '', attr = '') => `<button type="button" class="stat-card mm-stat ${cls}" ${attr}>
            <div class="stat-header"><span>${title}</span></div><div class="stat-value">${value}</div><div class="mm-stat-sub">${sub}</div></button>`;
        const lv = (x, k) => !x.has_data ? '-' : x[k] > 0
            ? `<button class="mm-link lv-${k}" data-go-problems="${esc(x.instance_id)}" data-level="${k}">${num(x[k])}</button>` : '<span class="is-zero">0</span>';
        el.innerHTML = `<div class="stats-grid">
                ${card('모니터링 서버', num(srv.length), failing.length ? `통신 실패 ${failing.length}대` : '모두 정상 통신', failing.length ? 'is-crit' : '', 'data-go="servers"')}
                ${card('서버', num(S.hosts.length), `그룹 ${num(sum('groups'))}개`, '', 'data-go-list=""')}
                ${card('그래프 비정상', num(bad.length), bad.length ? '데이터 미수신 · 그래프 미생성' : '모두 정상 수신', bad.length ? 'is-warn' : '', 'data-go-list="bad"')}
                ${card('CGI 미적용', num(unknown), 'export CGI가 없어 값 확인을 못 하는 서버', '', 'data-go-list="unknown"')}
                ${card('Critical', num(sum('critical')), 'Munin 임계치 초과', sum('critical') ? 'is-crit' : '', 'data-go-problems="" data-level="critical"')}
                ${card('Warning', num(sum('warning')), 'Munin 임계치 초과', sum('warning') ? 'is-warn' : '', 'data-go-problems="" data-level="warning"')}
            </div>
            ${failing.length || stuck.length ? `<div class="mm-note">
                ${failing.length ? `<b>통신이 안 되는 모니터링 서버 ${failing.length}대</b>: ${failing.map(x => `${esc(x.name)} (${esc(x.error || '수집 실패')})`).join(', ')}<br>` : ''}
                ${stuck.length ? `<b>Munin 갱신이 멈춘 모니터링 서버 ${stuck.length}대</b>: ${stuck.map(x => `${esc(x.name)} (${ago(x.generated_at)})`).join(', ')}` : ''}
            </div>` : ''}
            <section class="toss-card">
                <div class="toss-card-header"><h2 class="toss-card-title">모니터링 서버 ${srv.length}대</h2>
                    <span class="text-sub text-xs">숫자를 누르면 해당 서버 목록으로 갑니다. "그래프 비정상"은 export가 있는 서버만 확인합니다.</span></div>
                <div class="toss-table-wrap"><table class="toss-table">
                    <thead><tr><th>모니터링 서버</th><th>통신</th><th title="원격 Munin이 화면을 마지막으로 만든 시각">Munin 갱신</th>
                        <th class="mm-num">서버</th><th class="mm-num">그래프 비정상</th><th class="mm-num">Crit</th><th class="mm-num">Warn</th><th>비고</th></tr></thead>
                    <tbody>${srv.map(x => `<tr class="${x.has_data ? '' : 'mn-stale'}">
                        <td>${x.has_data ? `<button type="button" class="mm-chip-btn" data-go-browse="${esc(x.instance_id)}" title="이 모니터링 서버의 그룹 보기">${window.serverChip(x, { withName: true })}</button>`
                            : window.serverChip(x, { withName: true })}</td>
                        <td>${collectPill(x)}${x.error ? `<div class="text-sub text-xs" style="margin-top:3px">${esc(x.error)}</div>` : ''}</td>
                        <td>${!x.generated_at ? '-' : x.munin_stale ? `<span class="pill pill-warn" title="원격 Munin이 화면을 갱신하지 못하고 있습니다 (munin-cron 확인 필요)">${ago(x.generated_at)}</span>` : ago(x.generated_at)}</td>
                        <td class="mm-num">${x.has_data ? `<button class="mm-link" data-go-hosts="${esc(x.instance_id)}">${num(x.hosts)}</button>` : '-'}</td>
                        <td class="mm-num">${x.nodata === null ? '<span class="text-sub">CGI 미적용</span>' : x.nodata > 0
                            ? `<button class="mm-link lv-warning" data-go-list="bad" data-i="${esc(x.instance_id)}">${num(x.nodata)}</button>` : '<span class="is-zero">0</span>'}</td>
                        <td class="mm-num">${lv(x, 'critical')}</td><td class="mm-num">${lv(x, 'warning')}</td>
                        <td>${x.has_data ? flags(x) : ''}</td>
                    </tr>`).join('')}</tbody>
                </table></div>
            </section>`;
    }

    // ── 서버 목록: 조건에 맞는 서버를 표로 보고, 누르면 그 서버의 그래프 화면으로 간다 ──
    const HL_STATES = [['', '전체'], ['bad', '그래프 비정상'], ['problem', '임계치 초과'], ['unknown', 'CGI 미적용']];
    const HL_PAGE = 100;
    const hlMatch = (h, state) => !state || (state === 'bad' ? isBad(h) : state === 'unknown' ? h.data === 'unknown' : h.critical + h.warning + h.unknown > 0);

    async function loadHostList(silent) {
        const [, d] = await Promise.all([loadOverview(), api('hosts')]);
        S.hosts = d.hosts;
        S.hostsAt = Date.now();
        const f = S.hl, el = view('hosts');
        // 주소(#tab=hosts&i=..&state=..)로 들어오면 그 조건으로 맞춘다
        if (!silent) Object.assign(f, { i: S.args.i || '', state: S.args.state || '', page: 0 });
        if (!$('#hlTable', el)) {
            el.innerHTML = `<div class="filter-bar">
                    <div class="segmented-control" id="hlStates"></div>
                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                        <select id="hlServer" class="modal-input mm-select" aria-label="모니터링 서버"></select>
                        ${searchBox('hlSearch', f.q, '그룹·서버 이름 검색')}
                    </div>
                </div><div id="hlTable"></div>`;
        }
        if (!silent) $('#hlSearch', el).value = f.q;
        renderHostList();
    }

    function renderHostList() {
        const f = S.hl, el = view('hosts'), q = f.q.toLowerCase();
        const pool = S.hosts.filter(h => (!f.i || h.instance_id === f.i) && (!q || (h.host + ' ' + h.group).toLowerCase().includes(q)));
        $('#hlStates', el).innerHTML = HL_STATES.map(([k, l]) =>
            `<button class="segment-btn ${f.state === k ? 'active' : ''}" data-hl-state="${k}">${l} ${num(pool.filter(h => hlMatch(h, k)).length)}</button>`).join('');
        $('#hlServer', el).innerHTML = serverOptions(f.i, '전체 모니터링 서버');
        const list = pool.filter(h => hlMatch(h, f.state));
        const pages = Math.max(1, Math.ceil(list.length / HL_PAGE));
        f.page = Math.min(f.page, pages - 1);
        const levels = h => ['critical', 'warning', 'unknown'].filter(lv => h[lv] > 0)
            .map(lv => `<span class="pill ${LEVEL_PILL[lv]}">${LEVEL_LABEL[lv]} ${h[lv]}</span>`).join(' ')
            + (h.data === 'nodata' && (h.critical > 0 || h.warning > 0 || h.unknown > 0) ? ' ' + LAST_PILL : '');
        $('#hlTable', el).innerHTML = `<section class="toss-card">
            <div class="toss-card-header"><h2 class="toss-card-title">서버 ${num(list.length)}대</h2>
                <span class="text-sub text-xs">서버를 누르면 그 서버의 그래프 화면으로 갑니다</span></div>
            <div class="toss-table-wrap"><table class="toss-table">
                <thead><tr><th>모니터링 서버</th><th>그룹</th><th>서버</th><th>그래프 상태</th><th>임계치</th></tr></thead>
                <tbody>${list.slice(f.page * HL_PAGE, (f.page + 1) * HL_PAGE).map(h => `<tr>
                    <td>${chip(h.instance_id)}</td>
                    <td><button class="mm-link" data-br-grp="${esc(h.group)}" data-i="${esc(h.instance_id)}" title="이 그룹의 그래프 보기">${esc(h.group)}</button></td>
                    <td><button class="mm-link font-semibold" data-host-i="${esc(h.instance_id)}" data-host-p="${esc(h.path)}" title="${esc(h.host)}">${esc(h.server)}</button></td>
                    <td><span class="pill ${DATA_PILL[h.data]}" title="${DATA_TIP[h.data]}">${DATA_LABEL[h.data]}</span></td>
                    <td>${levels(h)}</td>
                </tr>`).join('') || '<tr><td colspan="5" class="mm-empty">조건에 맞는 서버가 없습니다.</td></tr>'}</tbody>
            </table></div>
            ${pages > 1 ? `<div class="mm-pager">
                <button class="btn btn-secondary btn-sm" data-hl-page="${f.page - 1}" ${f.page === 0 ? 'disabled' : ''}>이전</button>
                <span>${f.page + 1} / ${pages}</span>
                <button class="btn btn-secondary btn-sm" data-hl-page="${f.page + 1}" ${f.page >= pages - 1 ? 'disabled' : ''}>다음</button>
            </div>` : ''}
        </section>`;
    }

    // ── 대시보드 ──────────────────────────────────────────────────────────
    const currentDash = () => S.dashboards.find(d => d.id === S.dashId) || S.dashboards[0] || null;

    async function loadDashboard(silent) {
        if (silent && view('dashboard').dataset.loaded) return;
        const [, d] = await Promise.all([loadOverview(), api('dashboards')]);
        S.dashboards = d.dashboards;
        renderDashboard();
    }

    function renderDashboard() {
        const el = view('dashboard'), dash = currentDash();
        if (!dash) {
            el.innerHTML = `<section class="toss-card mm-welcome">
                <h3>대시보드가 아직 없습니다</h3>
                <p>자주 보는 그래프를 모아 두는 곳입니다.<br>"지표 탐색"에서 지표와 서버를 골라 그래프를 만든 뒤 "대시보드에 추가"를 누르세요.</p>
                <button class="btn btn-primary" data-go="explore">지표 탐색으로 가기</button>
                <button class="btn btn-secondary" data-dash-new>빈 대시보드 만들기</button>
            </section>`;
            return;
        }
        S.dashId = dash.id;
        store.set('dash', dash.id);
        const n = dash.widgets.length;
        el.innerHTML = `<div class="mm-dash-bar">
                <select id="dashSelect" class="modal-input mm-select" aria-label="대시보드">${S.dashboards.map(d =>
                    `<option value="${esc(d.id)}" ${d.id === dash.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
                <button class="btn btn-secondary btn-sm" data-dash-new>새 대시보드</button>
                <button class="btn btn-secondary btn-sm" data-dash-rename>이름 변경</button>
                <button class="btn btn-secondary btn-sm" data-dash-delete>삭제</button>
                <span class="mm-spacer"></span>
                ${rangeBar()}
                <button class="btn btn-primary btn-sm" data-go="explore">그래프 추가</button>
            </div>
            ${n ? `<div class="mm-widgets">${dash.widgets.map(w => `<section class="toss-card mm-widget ${w.wide ? 'is-wide' : ''}" data-widget="${esc(w.id)}">
                <div class="mm-widget-head">
                    <span class="mm-grip" draggable="true" title="끌어서 순서 바꾸기" aria-hidden="true"><svg viewBox="0 0 10 16" width="10" height="16"><g fill="currentColor"><circle cx="2.5" cy="3" r="1.3"/><circle cx="7.5" cy="3" r="1.3"/><circle cx="2.5" cy="8" r="1.3"/><circle cx="7.5" cy="8" r="1.3"/><circle cx="2.5" cy="13" r="1.3"/><circle cx="7.5" cy="13" r="1.3"/></g></svg></span>
                    <h3 title="${esc(w.title)}">${esc(w.title)}</h3>
                    <span class="mm-widget-meta"><span class="font-mono">${esc(w.plugin)}</span> · ${w.targets.length}대${w.mode === 'overlay' ? ' · ' + STATS[w.stat || 'avg'] : ''}</span>
                    <div class="mm-widget-tools">
                        <button class="mm-icon-btn" data-w-wide title="한 줄 전체 / 반 줄">${w.wide ? '좁게' : '넓게'}</button>
                        <button class="mm-icon-btn" data-w-open title="지표 탐색에서 열어 고치기">편집</button>
                        <button class="mm-icon-btn" data-w-move="0" title="대시보드에서 빼기">삭제</button>
                    </div>
                </div>
                <div class="mm-widget-body"></div>
            </section>`).join('')}</div>`
            : `<section class="toss-card mm-welcome"><h3>그래프가 없습니다</h3>
                <p>"지표 탐색"에서 그래프를 만든 뒤 "대시보드에 추가"를 누르면 여기에 놓입니다.</p>
                <button class="btn btn-primary" data-go="explore">지표 탐색으로 가기</button></section>`}`;
        drawWidgets();
    }

    function drawWidgets() {
        const dash = currentDash();
        if (!dash) return;
        dash.widgets.forEach(w => {
            const body = $(`[data-widget="${w.id}"] .mm-widget-body`);
            if (!body) return;
            loadAndDraw(body, w, {
                cols: w.wide ? 4 : 2, field: w.field, height: 250, compact: true,
                // 값을 바꾸면 그 선택도 위젯에 저장한다
                onField: name => { w.field = name; post('widget_save', { dashboard_id: dash.id, widget: w }).catch(() => {}); },
            });
        });
    }

    async function reloadDashboards() {
        S.dashboards = (await api('dashboards')).dashboards;
        renderDashboard();
    }

    // ── 지표 탐색 ─────────────────────────────────────────────────────────
    async function loadExplore(silent) {
        if (silent && view('explore').dataset.loaded) return;
        const [, pl, hs] = await Promise.all([loadOverview(), api('plugins'), S.hosts ? null : api('hosts')]);
        S.plugins = pl.plugins;
        if (hs) S.hosts = hs.hosts;
        const x = S.ex;
        // 값을 줄 수 있는 서버(export)가 있으면 겹쳐 보기를 먼저 보여 준다
        if (!x.mode) x.mode = S.servers.some(s => s.has_export) ? 'overlay' : 'tile';
        view('explore').innerHTML = `<section class="toss-card">
                <div class="mm-compare-form">
                    <div>
                        <label class="mm-label" for="exPluginSearch">1. 지표</label>
                        ${searchBox('exPluginSearch', x.pluginQ, '이름·제목 검색 (예: load, cpu, memory)')}
                        <div class="mm-plugin-list" id="exPlugins"></div>
                    </div>
                    <div>
                        <label class="mm-label">2. 서버 <span id="exSelCount" class="text-sub"></span></label>
                        <div class="mm-host-tools">
                            <select id="exServer" class="modal-input mm-select" aria-label="모니터링 서버"></select>
                            <select id="exCompany" class="modal-input mm-select" aria-label="업체"></select>
                            ${searchBox('exHostSearch', x.q, '서버 이름 검색')}
                            <button class="btn btn-secondary btn-sm" data-ex-all="1">보이는 것 전체 선택</button>
                            <button class="btn btn-secondary btn-sm" data-ex-all="0">선택 해제</button>
                        </div>
                        <div class="mm-host-list" id="exHosts"></div>
                    </div>
                </div>
                <div class="mm-compare-actions">
                    <span class="mm-label" style="font-size:12px;font-weight:700;color:var(--toss-text-sub)">3. 보기</span>
                    <div class="segmented-control">
                        <button class="segment-btn" data-ex-mode="overlay" title="여러 호스트의 값을 한 그래프에 겹쳐 그립니다 (export를 올린 서버)">한 그래프에 겹쳐서</button>
                        <button class="segment-btn" data-ex-mode="tile" title="호스트별 Munin 그래프를 나란히 놓습니다">서버별로 나란히</button>
                    </div>
                    <label class="text-sub text-xs" id="exStatWrap">통계
                        <select id="exStat" class="modal-input mm-select">${Object.entries(STATS).map(([k, l]) =>
                            `<option value="${k}" ${k === x.stat ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
                    <span id="exColsWrap">${colsSelect(x.cols, 'exCols')}</span>
                    <span class="mm-spacer"></span>
                    ${rangeBar()}
                    <button class="btn btn-primary btn-sm" data-ex-add>대시보드에 추가</button>
                </div>
            </section>
            <div id="exResult"></div>`;
        renderExPlugins();
        renderExHosts();
        renderExControls();
        if (x.plugin && !x.hostSet) await pickPlugin(x.plugin, true);
        $('#exPlugins .active')?.scrollIntoView({ block: 'nearest' });
        if (x.plugin && x.selected.size) runExplore();
        else $('#exResult').innerHTML = EX_HINT;
    }

    const EX_HINT = '<div class="toss-card mm-empty">지표와 서버를 고르면 그래프가 바로 나옵니다.</div>';
    /** 고른 것이 바뀌면 잠깐 기다렸다가 다시 그린다 (연달아 고를 때 매번 요청하지 않게). */
    let exTimer = 0;
    function exAuto() {
        clearTimeout(exTimer);
        exTimer = setTimeout(() => {
            if (S.tab !== 'explore' || !$('#exResult')) return;
            if (S.ex.plugin && S.ex.selected.size) runExplore();
            else { S.ex.result = null; $('#exResult').innerHTML = EX_HINT; }
        }, 350);
    }

    function renderExPlugins() {
        const x = S.ex, q = x.pluginQ.toLowerCase();
        const list = S.plugins.filter(p => !q || (p.n + ' ' + p.t + ' ' + p.c).toLowerCase().includes(q)).slice(0, 300);
        $('#exPlugins').innerHTML = list.length ? list.map(p => `<button type="button" class="${p.n === x.plugin ? 'active' : ''}" data-ex-plugin="${esc(p.n)}">
            <span class="mm-pl-name">${esc(p.n)}</span><span class="mm-pl-title">${esc(p.t)}</span><span class="mm-pl-count">${num(p.count)}대</span></button>`).join('')
            : '<div class="mm-empty">맞는 지표가 없습니다.</div>';
    }

    function exVisibleHosts() {
        const x = S.ex, q = x.q.toLowerCase();
        if (!x.hostSet) return [];
        return S.hosts.filter(h => x.hostSet.has(h.instance_id + '\t' + h.path) && (!x.i || h.instance_id === x.i)
            && (!x.co || coKey(h) === x.co) && (!q || h.host.toLowerCase().includes(q)));
    }

    function renderExHosts() {
        const x = S.ex, box = $('#exHosts');
        $('#exServer').innerHTML = serverOptions(x.i, '전체 모니터링 서버');
        // 업체 목록은 이 지표가 있고 고른 모니터링 서버에 속한 서버로 만든다
        const pool = S.hosts.filter(h => (!x.hostSet || x.hostSet.has(h.instance_id + '\t' + h.path)) && (!x.i || h.instance_id === x.i));
        if (x.co && !pool.some(h => coKey(h) === x.co)) x.co = '';
        $('#exCompany').innerHTML = companyOptions(pool, x.co);
        $('#exSelCount').textContent = x.selected.size ? `· ${x.selected.size}대 선택` : '';
        if (!x.plugin) { box.innerHTML = '<div class="mm-empty">먼저 왼쪽에서 지표를 고르세요.</div>'; return; }
        if (!x.hostSet) { box.innerHTML = '<div class="mm-empty">불러오는 중…</div>'; return; }
        const list = exVisibleHosts();
        box.innerHTML = list.length ? list.slice(0, 500).map(h => {
            const key = h.instance_id + '\t' + h.path;
            return `<label><input type="checkbox" class="custom-checkbox" data-ex-host="${esc(key)}" ${x.selected.has(key) ? 'checked' : ''}>
                ${chip(h.instance_id, { small: true })}<span title="${esc(h.host)}">${esc(h.server)}</span><span class="mm-hl-group">${esc(h.company)}</span></label>`;
        }).join('') + (list.length > 500 ? `<div class="mm-empty">${num(list.length - 500)}대가 더 있습니다. 검색으로 좁히세요.</div>` : '')
            : '<div class="mm-empty">조건에 맞는 서버가 없습니다.</div>';
    }

    function renderExControls() {
        const x = S.ex;
        document.querySelectorAll('[data-ex-mode]').forEach(b => b.classList.toggle('active', b.dataset.exMode === x.mode));
        $('#exColsWrap').hidden = x.mode !== 'tile';
        $('#exStatWrap').hidden = x.mode !== 'overlay';
    }

    async function pickPlugin(name, keep) {
        const x = S.ex;
        x.plugin = name;
        x.hostSet = null;
        if (!keep) x.field = '';
        renderExPlugins();
        renderExHosts();
        const d = await api('plugin_hosts', { g: name });
        if (x.plugin !== name) return;
        x.hostSet = new Set(d.hosts);
        // 이 지표가 없는 호스트는 선택에서 뺀다
        x.selected = new Set([...x.selected].filter(k => x.hostSet.has(k)));
        renderExHosts();
        if (!keep) exAuto();
    }

    const exTargets = () => [...S.ex.selected].map(k => { const [i, p] = k.split('\t'); return { i, p }; });
    const pluginTitle = n => S.plugins?.find(p => p.n === n)?.t || n;

    function exSpec() {
        const x = S.ex, targets = exTargets();
        if (!x.plugin) { toast('지표를 고르세요', '', 'warning'); return null; }
        if (!targets.length) { toast('서버를 한 대 이상 고르세요', '', 'warning'); return null; }
        if (x.mode === 'overlay' && targets.length > 60) toast('겹쳐 보기는 60대까지 값을 가져옵니다', '', 'warning');
        return { plugin: x.plugin, title: pluginTitle(x.plugin), targets, mode: x.mode, stat: x.stat, field: x.field };
    }

    async function runExplore() {
        const spec = exSpec(), x = S.ex;
        if (!spec) return;
        x.result = spec;
        const box = $('#exResult');
        if (!box.firstElementChild?.classList.contains('mm-chart-card')) box.innerHTML = '<section class="toss-card mm-chart-card"></section>';
        await loadAndDraw(box.firstElementChild, spec, { cols: x.cols, field: x.field, onField: name => { x.field = name; } });
    }

    /** 대시보드 위젯이나 그래프 하나를 지표 탐색에서 연다. */
    function openInExplore(w) {
        Object.assign(S.ex, { plugin: w.plugin, hostSet: null, selected: new Set(w.targets.map(keyOf)), mode: w.mode, stat: w.stat || 'avg',
            field: w.field || '', i: '', co: '', q: '', pluginQ: '', result: null });
        delete view('explore').dataset.loaded;
        go('explore');
    }

    function openAddToDashboard() {
        const spec = exSpec();
        if (!spec) return;
        const hosts = spec.targets.length === 1 ? hostName(spec.targets[0].p) : `${spec.targets.length}대`;
        $('#dashModal .modal-card').innerHTML = `
            <h3 class="modal-title" id="dashModalTitle">대시보드에 추가</h3>
            <form id="dashForm" class="mm-form-grid" style="margin-top:14px">
                <div class="full"><label class="modal-form-label" for="dfTitle">그래프 제목</label>
                    <input id="dfTitle" name="title" class="modal-input" maxlength="80" required value="${esc(`${spec.title} · ${hosts}`)}"></div>
                <div class="full"><label class="modal-form-label" for="dfDash">대시보드</label>
                    <select id="dfDash" name="dashboard" class="modal-input">
                        ${S.dashboards.map(d => `<option value="${esc(d.id)}" ${d.id === S.dashId ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
                        <option value="" ${S.dashboards.length ? '' : 'selected'}>새 대시보드 만들기…</option>
                    </select></div>
                <div class="full" id="dfNewWrap" ${S.dashboards.length ? 'hidden' : ''}><label class="modal-form-label" for="dfNew">새 대시보드 이름</label>
                    <input id="dfNew" name="new_name" class="modal-input" maxlength="60" placeholder="예: 웹 서버 부하"></div>
                <div class="full"><label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
                    <input type="checkbox" name="wide" class="custom-checkbox" ${spec.mode === 'tile' && spec.targets.length > 2 ? 'checked' : ''}><span>한 줄 전체 폭으로</span></label></div>
                <div class="full text-sub text-xs">기간은 저장하지 않습니다. 대시보드 위의 기간 선택이 모든 그래프에 함께 적용됩니다.</div>
            </form>
            <div class="mm-modal-buttons">
                <button class="btn btn-secondary" data-close-modal>취소</button>
                <button class="btn btn-primary" data-dash-add-save>추가</button>
            </div>`;
        $('#dashModal').classList.add('show');
        $('#dfTitle').select();
    }

    // ── 개요: Munin 첫 화면처럼 모니터링 서버 → 그룹 → 서버를 따라 내려가며 본다 ──
    let brIdx = null, brIdxOf = null;
    /** instance_id → (그룹 → 호스트 목록) */
    function brIndex() {
        if (brIdxOf !== S.hosts) {
            brIdx = new Map();
            S.hosts.forEach(h => {
                let groups = brIdx.get(h.instance_id);
                if (!groups) brIdx.set(h.instance_id, groups = new Map());
                let list = groups.get(h.group);
                if (!list) groups.set(h.group, list = []);
                list.push(h);
            });
            brIdxOf = S.hosts;
        }
        return brIdx;
    }

    async function loadBrowse() {
        const b = S.br, el = view('browse');
        if (!S.hosts || !S.servers.length || !(Date.now() - S.hostsAt < 60000)) {
            const [, d] = await Promise.all([loadOverview(), api('hosts')]);
            S.hosts = d.hosts;
            S.hostsAt = Date.now();
        }
        if (!$('#brTree', el)) {
            el.innerHTML = `<div class="mm-browse">
                <aside class="toss-card mm-tree-card">
                    <div class="mm-tree-tools">${searchBox('brSearch', b.q, '그룹·서버 이름 검색')}</div>
                    <div class="mm-tree" id="brTree"></div>
                </aside>
                <div id="brMain" class="mm-browse-main"></div>
            </div>`;
        }
        const { i, grp } = S.args;
        if (i) b.open.add(i);
        if (i && grp) b.open.add(i + '\t' + grp);
        renderTree();
        $('#brTree .active')?.scrollIntoView({ block: 'nearest' });
        await loadBrowseMain();
    }

    const lvDot = (crit, warn) => crit ? '<i class="mm-lv crit" title="Critical 임계치 초과"></i>' : warn ? '<i class="mm-lv warn" title="Warning 임계치 초과"></i>' : '';

    function renderTree() {
        const b = S.br, q = b.q.trim().toLowerCase(), a = S.args, idx = brIndex();
        const LIMIT = 800;          // 한 번에 그리는 서버 줄 수
        let drawn = 0, cut = 0;
        const html = S.servers.map(s => {
            const groups = idx.get(s.instance_id);
            if (!groups) return '';
            const sOpen = q ? true : b.open.has(s.instance_id);
            let rows = '', total = 0;
            for (const [g, hosts] of groups) {
                const gHit = q && g.toLowerCase().includes(q);
                const list = !q || gHit ? hosts : hosts.filter(h => h.host.toLowerCase().includes(q));
                if (!list.length) continue;
                total += list.length;
                if (!sOpen) continue;
                const key = s.instance_id + '\t' + g;
                // 검색 중에는 서버 이름이 맞은 그룹을 펼쳐 보여 준다
                const gOpen = b.open.has(key) || (q && !gHit);
                rows += `<button type="button" class="mm-tree-row lv2 ${gOpen ? 'is-open' : ''} ${a.i === s.instance_id && a.grp === g && !a.p ? 'active' : ''}"
                    data-br-grp="${esc(g)}" data-i="${esc(s.instance_id)}" aria-expanded="${!!gOpen}">
                    <span class="mm-caret"></span><span class="mm-tree-name" title="${esc(g)}">${esc(g)}</span>
                    ${lvDot(list.some(h => h.critical), list.some(h => h.warning))}<span class="mm-tree-count">${list.length}</span></button>`;
                if (!gOpen) continue;
                for (const h of list) {
                    if (drawn >= LIMIT) { cut++; continue; }
                    drawn++;
                    rows += `<button type="button" class="mm-tree-row lv3 ${a.i === s.instance_id && a.p === h.path ? 'active' : ''}"
                        data-host-i="${esc(s.instance_id)}" data-host-p="${esc(h.path)}">
                        <span class="mm-tree-name" title="${esc(h.host)}">${esc(h.server)}</span>${lvDot(h.critical, h.warning)}</button>`;
                }
            }
            if (!total) return '';
            return `<button type="button" class="mm-tree-row lv1 ${sOpen ? 'is-open' : ''}" data-br-srv="${esc(s.instance_id)}" aria-expanded="${sOpen}">
                <span class="mm-caret"></span>
                <span class="mm-tree-srv">${chip(s.instance_id, { small: true })}${
                    // 단추에 이미 같은 이름이 적혀 있으면 한 번만 보여 준다. 짧은 이름을 따로 정한 서버만 단추 밑에 원래 이름을 적는다.
                    s.short_name && s.short_name !== s.name ? `<span class="mm-tree-sub">${esc(s.name)}</span>` : ''}</span>
                <span class="mm-tree-count">${num(total)}</span></button>${rows}`;
        }).join('');
        $('#brTree').innerHTML = (html || `<div class="mm-empty">${q ? '맞는 그룹이나 서버가 없습니다.' : '수집된 서버가 없습니다.'}</div>`)
            + (cut ? `<div class="mm-tree-more">${num(cut)}대가 더 있습니다. 검색으로 좁히세요.</div>` : '');
    }

    /** 고른 그룹·서버의 그래프 목록을 받아 온다. */
    async function loadBrowseMain() {
        const b = S.br, { i, grp, p } = S.args, main = $('#brMain');
        const key = p ? 'h\t' + i + '\t' + p : grp ? 'g\t' + i + '\t' + grp : '';
        if (key && b.key !== key) {
            main.innerHTML = '<div class="toss-card mm-empty">불러오는 중…</div>';
            let data;
            try {
                data = p ? await api('host', { i, p }) : await api('group', { i, grp });
            } catch (e) {
                main.innerHTML = `<div class="toss-card mm-empty">불러오지 못했습니다: ${esc(e.message)}</div>`;
                return;
            }
            // 기다리는 사이 다른 것을 골랐으면 버린다
            const now = S.args.p ? 'h\t' + S.args.i + '\t' + S.args.p : S.args.grp ? 'g\t' + S.args.i + '\t' + S.args.grp : '';
            if (S.tab !== 'browse' || now !== key) return;
            b.data = data;
        }
        b.key = key;
        renderBrowseMain();
    }

    function renderBrowseMain() {
        const main = $('#brMain'), a = S.args;
        if (a.p) renderBrowseHost(main);
        else if (a.grp) renderBrowseGroup(main);
        else renderBrowseIndex(main);
        watchTiles(main);
    }

    /** 아무것도 고르지 않았을 때: 모니터링 서버별 그룹 목록 (Munin Overview) */
    function renderBrowseIndex(main) {
        const idx = brIndex(), only = S.args.i;
        const cards = S.servers.filter(s => idx.has(s.instance_id) && (!only || s.instance_id === only)).map(s => {
            const groups = [...idx.get(s.instance_id)];
            return `<section class="toss-card">
                <div class="toss-card-header">
                    <h2 class="toss-card-title">${window.serverChip(s, { withName: true })}</h2>
                    <span class="text-sub text-xs">그룹 ${groups.length} · 서버 ${num(groups.reduce((n, g) => n + g[1].length, 0))}대</span>
                </div>
                <div class="mm-index-groups">${groups.map(([g, hosts]) => `<button type="button" class="mm-group-pill" data-br-grp="${esc(g)}" data-i="${esc(s.instance_id)}">
                    ${lvDot(hosts.some(h => h.critical), hosts.some(h => h.warning))}<span>${esc(g)}</span><b>${hosts.length}</b></button>`).join('')}</div>
            </section>`;
        }).join('');
        main.innerHTML = (only ? '<div class="mm-host-head"><button class="btn btn-secondary btn-sm" data-go="browse">← 전체 모니터링 서버</button></div>' : '')
            + (cards || '<div class="toss-card mm-empty">수집된 서버가 없습니다. "Munin 서버 관리"에서 서버를 등록하세요.</div>');
    }

    function brHead(extra) {
        const { i, grp, p } = S.args;
        return `<div class="mm-host-head">
            ${chip(i)}
            ${p ? `<button class="mm-link" data-br-grp="${esc(grp)}" data-i="${esc(i)}" title="이 그룹 전체 보기">${esc(grp)}</button>
                    <span class="text-sub">›</span><h3>${esc(hostName(p))}</h3>` : `<h3>${esc(grp)}</h3>`}
            ${extra}
        </div>
        <div class="mm-range-row">${rangeBar()}</div>`;
    }
    function catBar(cats, current, withAll) {
        const btn = (c, label, n) => `<button type="button" class="mm-chip-toggle ${c === current ? 'on' : ''}" data-br-cat="${esc(c)}" aria-pressed="${c === current}">${esc(label)}${n ? ` <span class="mm-chip-n">${n}</span>` : ''}</button>`;
        return `<div class="mm-fields" role="group" aria-label="지표 분류"><span class="mm-fields-label">분류</span>
            ${withAll ? btn('', '전체', 0) : ''}${cats.map(([c, n]) => btn(c, c, n)).join('')}</div>`;
    }
    const approxNote = i => approxServers([i]).length
        ? '<div class="mm-note">이 서버는 임의 기간 그래프를 그리지 못해, 고른 기간에 가장 가까운 일·주·월·년 그래프를 보여 줍니다.</div>' : '';

    /** 그룹 화면: 한 분류의 그래프를 지표별(서버를 나란히) 또는 서버별(지표를 나란히)로 본다. */
    function renderBrowseGroup(main) {
        const b = S.br, { i } = S.args;
        const hosts = Object.entries(b.data.hosts);
        const catN = new Map(), seen = new Set();
        hosts.forEach(([, pls]) => pls.forEach(pl => {
            if (seen.has(pl.n)) return;
            seen.add(pl.n);
            catN.set(pl.c, (catN.get(pl.c) || 0) + 1);
        }));
        const cats = [...catN].sort((x, y) => x[0].localeCompare(y[0]));
        const cat = catN.has(b.cat) ? b.cat : catN.has('system') ? 'system' : cats[0]?.[0] || '';
        const grid = cards => `<div ${gridAttr(b.cols, cards.length)}>${cards.join('')}</div>`;
        let body;
        if (!cats.length) {
            body = '<div class="toss-card mm-empty">이 그룹의 그래프 목록이 아직 없습니다. 수집이 끝나면 나옵니다.</div>';
        } else if (b.by === 'host') {
            body = hosts.map(([p, pls]) => {
                const list = pls.filter(pl => pl.c === cat);
                return !list.length ? '' : `<h4 class="mm-section-title">
                        <button class="mm-link" data-host-i="${esc(i)}" data-host-p="${esc(p)}" title="이 서버의 그래프 전체 보기">${esc(hostName(p))}</button>
                        <span class="text-sub">${list.length}</span></h4>
                    ${grid(list.map(pl => graphCard({
                        i, p, g: pl.n, title: `${hostName(p)} · ${pl.t}`, level: pl.s,
                        head: `<span class="mm-graph-title">${esc(pl.t)}</span><span class="mm-graph-sub font-mono">${esc(pl.n)}</span>`,
                    })))}`;
            }).join('');
        } else {
            const byPl = new Map();
            hosts.forEach(([p, pls]) => pls.forEach(pl => {
                if (pl.c !== cat) return;
                let e = byPl.get(pl.n);
                if (!e) byPl.set(pl.n, e = { n: pl.n, t: pl.t, list: [] });
                e.list.push({ p, s: pl.s });
            }));
            body = [...byPl.values()].map(e => `<h4 class="mm-section-title">${esc(e.t)}
                    <span class="text-sub font-mono">${esc(e.n)}</span> <span class="text-sub">${e.list.length}대</span>
                    ${e.list.length > 1 ? `<button class="mm-link mm-section-act" data-br-compare="${esc(e.n)}" title="이 그룹 서버들의 값을 한 그래프에 겹쳐 봅니다">겹쳐 보기 →</button>` : ''}</h4>
                ${grid(e.list.map(x => graphCard({
                    i, p: x.p, g: e.n, title: `${hostName(x.p)} · ${e.t}`, level: x.s,
                    head: `<button class="mm-link mm-graph-title" data-host-i="${esc(i)}" data-host-p="${esc(x.p)}" title="이 서버의 그래프 전체 보기">${esc(hostName(x.p))}</button>`,
                })))}`).join('');
        }
        main.innerHTML = brHead(`<span class="text-sub text-xs">서버 ${hosts.length}대</span>
                <span style="flex:1"></span>
                <div class="segmented-control">
                    <button class="segment-btn ${b.by === 'plugin' ? 'active' : ''}" data-br-by="plugin" title="지표마다 서버들의 그래프를 나란히">지표별</button>
                    <button class="segment-btn ${b.by === 'host' ? 'active' : ''}" data-br-by="host" title="서버마다 그래프를 나란히">서버별</button>
                </div>
                ${colsSelect(b.cols, 'brCols')}`)
            + (cats.length ? catBar(cats, cat, false) : '') + approxNote(i) + body;
    }

    /** 서버 한 대의 그래프 전체 */
    function renderBrowseHost(main) {
        const b = S.br, { i, p } = S.args, d = b.data;
        const byCat = {};
        d.plugins.forEach(pl => (byCat[pl.c] ||= []).push(pl));
        const cats = Object.entries(byCat).map(([c, list]) => [c, list.length]);
        const cat = byCat[b.hcat] ? b.hcat : '';
        main.innerHTML = brHead(`<span style="flex:1"></span>
                ${colsSelect(b.cols, 'brCols')}
                <a class="btn btn-secondary btn-sm" href="${esc(d.munin_url)}" target="_blank" rel="noopener noreferrer">원본 Munin 열기</a>`)
            + (cats.length > 1 ? catBar(cats, cat, true) : '') + approxNote(i)
            + (d.plugins.length ? (cat ? [[cat, byCat[cat]]] : Object.entries(byCat)).map(([c, list]) => `
                <h4 class="mm-section-title">${esc(c)} <span class="text-sub">${list.length}</span></h4>
                <div ${gridAttr(b.cols, list.length)}>${list.map(pl => graphCard({
                    i, p, g: pl.n, title: `${hostName(p)} · ${pl.t}`, level: pl.s,
                    head: `<span class="mm-graph-title">${esc(pl.t)}</span><span class="mm-graph-sub font-mono">${esc(pl.n)}</span>`,
                })).join('')}</div>`).join('')
            : '<div class="toss-card mm-empty">이 서버의 그래프 목록이 아직 없습니다.</div>');
    }

    // ── 그래프 크게 보기 ──────────────────────────────────────────────────
    const Z = {};

    function openGraph(i, p, g, title) {
        // range: 이 창에서만 쓰는 기간 (null이면 화면 조회 기간). raw: Munin이 그린 원본 그림으로 본다.
        Object.assign(Z, { i, p, g, title, range: null, editing: false, field: '', raw: !S.serverMap[i]?.has_export });
        $('#graphModal .modal-card').innerHTML = `
            <div class="mm-modal-head">
                <div><h3 class="modal-title" id="graphModalTitle">${esc(title)}</h3>
                    <div class="text-sub text-xs" style="margin-top:4px">${chip(i, { small: true })} ${esc(p)} · <span class="font-mono">${esc(g)}</span></div></div>
                <button class="btn btn-secondary btn-sm" data-close-modal>닫기</button>
            </div>
            <div class="mm-modal-tools">
                <select id="zRange" class="modal-input mm-select" aria-label="이 그래프의 기간" title="이 그래프의 기간"></select>
                <span id="zCustom" class="mm-range-custom" hidden>
                    <input type="datetime-local" id="zFrom" class="modal-input" aria-label="시작">
                    <span class="text-sub">~</span>
                    <input type="datetime-local" id="zTo" class="modal-input" aria-label="끝">
                    <button type="button" class="btn btn-primary btn-sm" id="zApply">적용</button>
                </span>
                <span style="flex:1"></span>
                ${S.serverMap[i]?.has_export ? '<button class="btn btn-secondary btn-sm" data-zoom-raw></button>' : ''}
                <button class="btn btn-secondary btn-sm" data-zoom-explore>지표 탐색에서 열기</button>
                <button class="btn btn-secondary btn-sm" data-host-i="${esc(i)}" data-host-p="${esc(p)}">서버 그래프 전체</button>
            </div>
            <div class="mm-zoom-body"></div>`;
        drawZoom();
        $('#graphModal').classList.add('show');
    }
    function zoomBounds() {
        const r = Z.range || S.range;
        if (r.from) return [r.from, r.to];
        const now = Math.floor(Date.now() / 1000);
        return [now - r.sec, now];
    }
    /** 기간 고르는 줄만 맞춘다 */
    function syncZoomTools() {
        const custom = Z.editing || !!Z.range?.from;
        $('#zRange').innerHTML = `<option value="" ${!custom && !Z.range ? 'selected' : ''}>화면 조회 기간과 같게</option>`
            + RANGES.map(([sec, l]) => `<option value="${sec}" ${!custom && Z.range?.sec === sec ? 'selected' : ''}>${l}</option>`).join('')
            + `<option value="custom" ${custom ? 'selected' : ''}>직접 지정…</option>`;
        $('#zCustom').hidden = !custom;
        if (custom) {
            const [from, to] = zoomBounds();
            $('#zFrom').value = toLocal(from);
            $('#zTo').value = toLocal(to);
        }
        const raw = $('#graphModal [data-zoom-raw]');
        if (raw) raw.textContent = Z.raw ? '직접 그린 그래프로' : 'Munin 원본 그래프로';
    }
    function drawZoom() {
        syncZoomTools();
        const body = $('#graphModal .mm-zoom-body'), bounds = zoomBounds(), exact = !!(Z.range || S.range).from;
        if (Z.raw) {
            const approx = !S.serverMap[Z.i]?.cgi && (exact || !STATIC[bounds[1] - bounds[0]]);
            body.className = 'mm-zoom-body';
            body.innerHTML = (approx ? '<div class="mm-note" style="margin-top:12px">이 서버는 임의 기간 그래프를 그리지 못해, 고른 기간에 가장 가까운 일·주·월·년 그래프를 보여 줍니다.</div>' : '')
                + `<div class="mm-zoom-img"><img alt="${esc(Z.title)}" src="${esc(graphUrl(Z.i, Z.p, Z.g, { bounds, exact, w: 900, h: 320 }))}"></div>`;
            return;
        }
        body.className = 'mm-zoom-body mm-chart-card';
        loadAndDraw(body, { plugin: Z.g, title: Z.title, targets: [{ i: Z.i, p: Z.p }], mode: 'overlay', stat: 'avg' }, {
            compact: true, height: 380, field: Z.field, bounds,
            onField: v => { Z.field = v; },
            // 끌어서 고른 구간은 이 창의 기간만 바꾼다
            onZoom: (from, to) => {
                if (to - from < 600) return toast('구간이 너무 짧습니다', '10분 이상 끌어서 고르세요', 'warning');
                Z.range = { from: Math.floor(from), to: Math.ceil(to) };
                Z.editing = false;
                drawZoom();
            },
        });
    }

    // ── 임계치 초과 ───────────────────────────────────────────────────────
    async function loadProblems(silent) {
        const [, d] = await Promise.all([loadOverview(), api('problems')]);
        // 1분마다 조용히 다시 읽을 때 목록이 그대로면 그래프를 다시 받지 않는다
        if (silent && $('#problemsList') && JSON.stringify(d.problems) === JSON.stringify(S.problems)) return;
        S.problems = d.problems;
        if (S.args.level !== undefined) S.problemsFilter.level = S.args.level;
        if (S.args.i !== undefined) S.problemsFilter.i = S.args.i;
        const f = S.problemsFilter, el = view('problems');
        const count = lv => S.problems.filter(p => (!lv || p.level === lv) && (!f.i || p.instance_id === f.i)).length;
        if (!$('#problemsList', el)) {
            el.innerHTML = `<div class="filter-bar">
                    <div class="segmented-control" id="problemsLevel"></div>
                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                        <select id="problemsServer" class="modal-input mm-select"></select>
                        ${searchBox('problemsSearch', f.q, '호스트·그래프 검색')}
                    </div>
                </div><div id="problemsList"></div>`;
        }
        $('#problemsLevel', el).innerHTML = [['', '전체'], ['critical', 'Critical'], ['warning', 'Warning'], ['unknown', 'Unknown']].map(([k, l]) =>
            `<button class="segment-btn ${f.level === k ? 'active' : ''}" data-problems-level="${k}">${l} ${count(k)}</button>`).join('');
        $('#problemsServer', el).innerHTML = serverOptions(f.i);
        const q = f.q.toLowerCase();
        const list = S.problems.filter(p => (!f.level || p.level === f.level) && (!f.i || p.instance_id === f.i)
            && (!q || (p.host + ' ' + p.title + ' ' + p.plugin + ' ' + p.group).toLowerCase().includes(q)));
        $('#problemsList', el).innerHTML = list.length
            ? `<div class="mm-graphs" style="--mm-cols:3">${list.map(p => graphCard({
                i: p.instance_id, p: p.path, g: p.plugin, title: `${p.host} · ${p.title}`, level: p.level, fixed: 'day', wrap: true,
                head: `<span class="pill ${LEVEL_PILL[p.level]}">${LEVEL_LABEL[p.level]}</span>${p.stale ? LAST_PILL : ''}${chip(p.instance_id, { small: true })}
                    <button class="mm-link mm-graph-title" data-host-i="${esc(p.instance_id)}" data-host-p="${esc(p.path)}" title="이 호스트의 그래프 전체 보기">${esc(p.host)}</button>
                    <span class="mm-graph-sub">${esc(p.title)}</span>`,
            })).join('')}</div>`
            : `<div class="toss-card mm-empty">${S.problems.length ? '조건에 맞는 항목이 없습니다.' : 'Munin 임계치를 넘은 그래프가 없습니다.'}</div>`;
        watchTiles($('#problemsList', el));
    }

    // ── Munin 서버 관리 ───────────────────────────────────────────────────
    // 원격 Munin 서버에서 CGI 파일에 키를 넣는 명령 (root로 그대로 붙여 넣는다)
    const CGI_SETUP = [
        'cd /var/www/cgi-bin',
        'KEY=$(openssl rand -hex 24)',
        String.raw`sed -i -e 's/\r$//' -e "s/^my \$KEY *= *'[^']*'/my \$KEY   = '$KEY'/" mastermunin-export.cgi`,
        'chown root:root mastermunin-export.cgi; chmod 755 mastermunin-export.cgi',
        'perl -c mastermunin-export.cgi && echo "키: $KEY"',
    ];
    /** 복사 단추가 달린 명령 상자. */
    function cmdBox(lines) {
        return `<div class="mm-cmd"><pre>${esc(lines.join('\n'))}</pre><button type="button" class="btn btn-secondary btn-sm" data-copy>복사</button></div>`;
    }
    /** http 주소에서는 navigator.clipboard가 없으므로 예전 방식으로도 복사한다. */
    async function copyText(text) {
        try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* 아래로 */ }
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(ta); ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        ta.remove();
        return ok;
    }
    function collectPill(s) {
        if (!s.enabled) return '<span class="pill pill-stale">사용 안 함</span>';
        if (!s.has_data) return '<span class="pill pill-stale">수집 실패</span>';
        if (s.stale) return `<span class="pill pill-stale">수집 불가 · ${ago(s.fetched_at)}</span>`;
        if (!s.ok) return '<span class="pill pill-warn">최근 실패</span>';
        return `<span class="pill pill-ok">${ago(s.fetched_at)}</span>`;
    }
    /** 안 되는 것만 짧게 적는다. 다 되면 비워 둔다. */
    function flags(s) {
        const out = [];
        if (!s.cgi) out.push('<span class="mm-flag" title="munin-cgi-graph가 응답하지 않아 일·주·월·년 그래프만 볼 수 있습니다">기간 지정 불가</span>');
        if (!s.has_export) out.push('<span class="mm-flag" title="export 스크립트를 등록하지 않아 Munin이 그린 그림으로만 봅니다 (아래 안내)">CGI 미적용</span>');
        return out.length ? `<span class="mm-flags">${out.join('')}</span>` : '';
    }

    async function loadServers(silent) {
        if (silent) return;
        const d = await api('instances');
        S.adminServers = d.servers;
        window.MNChip.setKnown(d.servers);
        MN.instances = d.servers;
        const lv = (s, k) => !s.has_data ? '-' : s[k] > 0
            ? `<button class="mm-link lv-${k}" data-go-problems="${esc(s.instance_id)}" data-level="${k}">${num(s[k])}</button>` : '<span class="is-zero">0</span>';
        view('servers').innerHTML = `<section class="toss-card">
                <div class="toss-card-header">
                    <h2 class="toss-card-title">Munin 서버 ${d.servers.length}대</h2>
                    <button class="btn btn-primary btn-sm" data-server-edit="">서버 추가</button>
                </div>
                <div class="toss-table-wrap"><table class="toss-table">
                    <thead><tr><th>서버</th><th>주소</th><th class="mm-num">호스트</th><th>버전</th>
                        <th title="원격 Munin이 화면을 마지막으로 만든 시각">Munin 갱신</th><th>비고</th>
                        <th class="mm-num" title="Munin 임계치 초과">Crit</th><th class="mm-num">Warn</th><th>수집</th><th></th></tr></thead>
                    <tbody>${d.servers.length ? d.servers.map(s => `<tr class="${s.enabled && s.has_data ? '' : 'mn-stale'}">
                        <td>${window.serverChip(s, { withName: true })}</td>
                        <td class="mm-url">${esc(s.base_url)}</td>
                        <td class="mm-num">${s.has_data ? `<button class="mm-link" data-go-hosts="${esc(s.instance_id)}">${num(s.hosts)}</button>` : '-'}</td>
                        <td>${esc(s.version || '-')}</td>
                        <td>${!s.generated_at ? '-' : s.munin_stale
                            ? `<span class="pill pill-warn" title="원격 Munin이 화면을 갱신하지 못하고 있습니다 (munin-cron 확인 필요)">${ago(s.generated_at)}</span>` : ago(s.generated_at)}</td>
                        <td>${s.has_data ? flags(s) : ''}</td>
                        <td class="mm-num">${lv(s, 'critical')}</td><td class="mm-num">${lv(s, 'warning')}</td>
                        <td>${collectPill(s)}${s.error ? `<div class="text-sub text-xs" style="margin-top:3px">${esc(s.error)}</div>` : ''}</td>
                        <td><div class="mm-actions">
                            <button class="btn btn-secondary btn-sm" data-server-collect="${esc(s.instance_id)}">지금 수집</button>
                            <button class="btn btn-secondary btn-sm" data-server-edit="${esc(s.instance_id)}">수정</button>
                            <button class="btn btn-secondary btn-sm mm-del" data-server-remove="${esc(s.instance_id)}" data-name="${esc(s.name)}">삭제</button>
                        </div></td>
                    </tr>`).join('') : '<tr><td colspan="10" class="mm-empty">등록된 서버가 없습니다. "서버 추가"를 누르세요.</td></tr>'}</tbody>
                </table></div>
            </section>
            <section class="toss-card">
                <div class="toss-card-header"><h2 class="toss-card-title">CGI 배포 방법</h2>
                    <a class="btn btn-primary btn-sm" href="api.php?action=export_script" download="mastermunin-export.cgi">CGI 파일 내려받기</a></div>
                <div class="mm-guide">
                    Munin에는 숫자 값을 내주는 API가 없어서, 원격 Munin 서버에 CGI 파일 하나를 올려야 자체 그래프·겹쳐 보기·기간 확대를 쓸 수 있습니다.
                    올리지 않은 서버는 "CGI 미적용"으로 표시되고 Munin이 그린 그림으로만 보입니다. 파일은 값을 읽기만 하고 Munin 설정이나 데이터는 바꾸지 않습니다.
                    <ol>
                        <li><b>내려받기</b> — 위 "CGI 파일 내려받기"로 <code>mastermunin-export.cgi</code>를 받습니다.</li>
                        <li><b>올리기</b> — Munin 서버의 CGI 디렉터리에 그대로 올립니다 (SFTP 등).
                            CentOS·Rocky는 <code>/var/www/cgi-bin/</code>, Debian·Ubuntu는 <code>/usr/lib/cgi-bin/</code>입니다.</li>
                        <li><b>키 넣기</b> — Munin 서버에서 root로 아래를 그대로 붙여 넣습니다. 키를 새로 만들어 파일에 넣고 마지막 줄에 그 키를 보여 줍니다.
                            ${cmdBox(CGI_SETUP)}
                            <span class="text-sub">Debian·Ubuntu는 첫 줄의 경로만 <code>/usr/lib/cgi-bin</code>으로 바꿉니다. 다시 실행하면 키가 새 값으로 바뀝니다.
                            여러 서버에 같은 키를 쓰려면 둘째 줄을 <code>KEY=쓰던키</code>로 바꿔 실행합니다.</span></li>
                        <li><b>콘솔에 등록</b> — 이 화면에서 그 서버의 "수정"을 눌러 export 주소와 방금 나온 키를 넣고 "연결 테스트"를 누른 뒤 저장합니다.
                            주소는 Munin 주소의 <code>/munin</code> 자리를 바꾼 <code>http://서버주소:포트/cgi-bin/mastermunin-export.cgi</code>입니다.</li>
                    </ol>
                    <details class="mm-guide-more"><summary>연결 테스트가 실패할 때</summary>
                        <ul>
                            <li><b>404</b> — CGI 디렉터리가 다른 곳입니다. 아래 명령에 나온 경로로 파일을 옮깁니다. ${cmdBox(["grep -rn ScriptAlias /etc/httpd/ /etc/apache2/ 2>/dev/null"])}</li>
                            <li><b>500</b> — 문법이나 모듈 문제입니다. ${cmdBox(["perl -c /var/www/cgi-bin/mastermunin-export.cgi", "perl -MRRDs -e 'print qq(RRDs OK\\n)'"])}
                                RRDs가 없으면 <code>yum install rrdtool-perl</code> (Debian·Ubuntu는 <code>apt install librrds-perl</code>).</li>
                            <li><b>503</b> — 키가 아직 <code>CHANGE_ME</code>입니다. 3번을 실행합니다.</li>
                            <li><b>403 (키가 다릅니다)</b> — 콘솔에 넣은 키와 파일의 키가 다릅니다. 아래 명령으로 파일의 키를 확인합니다. ${cmdBox(["grep -n '^my \\$KEY' /var/www/cgi-bin/mastermunin-export.cgi"])}</li>
                            <li><b>값이 비어 나옴</b> — Munin 데이터가 <code>/var/lib/munin</code>이 아닌 곳에 있으면 파일의 <code>$DBDIR</code>를 그 경로로 바꿉니다.</li>
                        </ul>
                    </details>
                </div>
            </section>`;
    }

    function openServerModal(id) {
        const s = S.adminServers.find(x => x.instance_id === id) || null;
        const v = k => esc(s?.[k] ?? '');
        $('#serverModal .modal-card').innerHTML = `
            <h3 class="modal-title" id="serverModalTitle">${s ? 'Munin 서버 수정' : 'Munin 서버 추가'}</h3>
            <form id="serverForm" class="mm-form-grid" autocomplete="off" style="margin-top:14px">
                <input type="hidden" name="instance_id" value="${v('instance_id')}">
                <div><label class="modal-form-label" for="sfName">표시 이름</label>
                    <input id="sfName" name="name" class="modal-input" required maxlength="100" value="${v('name')}" placeholder="예: KT 운영 1"></div>
                <div><label class="modal-form-label" for="sfShort">짧은 이름 (칩)</label>
                    <input id="sfShort" name="short_name" class="modal-input" maxlength="20" value="${v('short_name')}" placeholder="비우면 표시 이름"></div>
                <div class="full"><label class="modal-form-label" for="sfUrl">Munin 주소</label>
                    <input id="sfUrl" name="base_url" class="modal-input font-mono" required value="${v('base_url')}" placeholder="http://서버주소:포트/munin">
                    <small>브라우저에서 Munin 첫 화면(Overview)이 열리는 주소입니다.</small></div>
                <div><label class="modal-form-label" for="sfUser">계정</label>
                    <input id="sfUser" name="username" class="modal-input" value="${s ? v('username') : 'muninadmin'}"></div>
                <div><label class="modal-form-label" for="sfPass">비밀번호</label>
                    <input id="sfPass" name="password" type="password" class="modal-input" autocomplete="new-password" placeholder="${s?.has_password ? '바꿀 때만 입력' : ''}"></div>
                <div class="mm-form-sep">겹쳐 보기 (선택)</div>
                <div class="full"><label class="modal-form-label" for="sfExport">export 주소</label>
                    <input id="sfExport" name="export_url" class="modal-input font-mono" value="${v('export_url')}" placeholder="http://서버주소:포트/cgi-bin/mastermunin-export.cgi"></div>
                <div class="full"><label class="modal-form-label" for="sfKey">export 키</label>
                    <input id="sfKey" name="export_key" type="password" class="modal-input" autocomplete="new-password" placeholder="${s?.has_export ? '바꿀 때만 입력' : '스크립트의 $KEY 값'}"></div>
                <div class="mm-form-sep">고급 (선택)</div>
                <div class="full"><label class="modal-form-label" for="sfCgi">그래프 CGI 주소</label>
                    <input id="sfCgi" name="cgi_url" class="modal-input font-mono" value="${v('cgi_url')}" placeholder="비우면 http://서버주소:포트/munin-cgi/munin-cgi-graph">
                    <small>임의 기간 그래프에 쓰는 주소입니다. 기본 위치와 다를 때만 넣습니다.</small></div>
                <div class="full"><label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
                    <input type="checkbox" name="enabled" class="custom-checkbox" ${!s || s.enabled ? 'checked' : ''}><span>사용 (수집하고 화면에 표시)</span></label></div>
                <div class="mm-test-result" id="serverTestResult" role="status"></div>
            </form>
            <div class="mm-modal-buttons">
                ${s ? '<button class="btn btn-danger btn-sm" data-server-delete>삭제</button>' : ''}
                <span class="mm-spacer"></span>
                <button class="btn btn-secondary" data-server-test>연결 테스트</button>
                <button class="btn btn-secondary" data-close-modal>취소</button>
                <button class="btn btn-primary" data-server-save>저장</button>
            </div>`;
        $('#serverModal').classList.add('show');
        $('#sfName').focus();
    }

    function serverFormData() {
        const f = $('#serverForm');
        const d = Object.fromEntries(new FormData(f));
        d.enabled = f.elements.enabled.checked;
        return d;
    }

    async function withBusy(btn, fn) {
        const label = btn.textContent;
        btn.disabled = true;
        btn.textContent = '처리 중…';
        try { await fn(); }
        catch (e) { toast('실패', e.message, 'error'); }
        finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
    }
    const guard = p => p.catch(e => toast('실패', e.message, 'error'));

    /**
     * 지우는 단추는 두 번 눌러야 동작한다. 처음 누르면 "한 번 더 눌러 삭제"로 바뀌고 4초 뒤 원래대로 돌아간다.
     * @returns 두 번째로 누른 것이면 true
     */
    function confirmed(btn) {
        if (btn.dataset.armed) {
            clearTimeout(+btn.dataset.armed);
            delete btn.dataset.armed;
            btn.textContent = btn.dataset.label;
            return true;
        }
        btn.dataset.label = btn.textContent;
        btn.textContent = '한 번 더 눌러 삭제';
        btn.classList.add('is-armed');
        btn.dataset.armed = setTimeout(() => {
            if (!btn.isConnected) return;
            delete btn.dataset.armed;
            btn.textContent = btn.dataset.label;
            btn.classList.remove('is-armed');
        }, 4000);
        return false;
    }
    async function removeServer(id, name) {
        await post('instance_delete', { instance_id: id });
        closeModals();
        toast('삭제했습니다', name);
        await loadServers();
        loadOverview().catch(() => {});
    }

    // ── 이벤트 ────────────────────────────────────────────────────────────
    function closeModals() {
        document.querySelectorAll('.modal-overlay.show').forEach(m => m.classList.remove('show'));
    }

    // 창 안에서 누른 채 끌다가(입력 칸의 글자를 끌어 고를 때 등) 바깥에서 놓으면 바깥을 누른 것으로 처리돼 창이 닫혔다.
    // 누르기 시작한 곳도 바깥일 때만 닫는다.
    let pressedOnOverlay = false;
    document.addEventListener('mousedown', ev => { pressedOnOverlay = ev.target.classList?.contains('modal-overlay') || false; }, true);

    document.addEventListener('click', ev => {
        if (ev.target.classList.contains('modal-overlay')) {
            if (pressedOnOverlay) closeModals();
            return;
        }
        // 값이 없는 칸도 누르면 상세 조회가 열린다
        const blank = ev.target.closest?.('[data-own-tile] .mm-chart-empty')?.closest('[data-own-tile]');
        if (blank) return openGraph(blank.dataset.i, blank.dataset.p, blank.dataset.g, blank.dataset.t);
        const t = ev.target.closest('button, a, [data-go]');
        if (!t) return;
        const d = t.dataset;

        if (t.matches('.nav-item[data-tab]')) { if (d.tab === 'hosts') S.hl.q = ''; return go(d.tab); }
        if (t.id === 'refreshBtn') {
            // 그래프 화면은 그래프를 다시 받고, 나머지는 목록을 다시 읽는다. 끝나면 알려 준다.
            const graphs = RANGE_TABS.includes(S.tab) && view(S.tab).dataset.loaded;
            t.disabled = true;
            seriesMem.clear();
            return Promise.resolve(graphs ? (redrawGraphs(), loadOverview()) : load(false))
                .then(() => toast('새로고침했습니다', `${TITLES[S.tab]} · ${new Date().toLocaleTimeString()}`),
                    e => toast('새로고침 실패', e.message, 'error'))
                .finally(() => { t.disabled = false; });
        }
        if ('copy' in d) {
            return copyText(t.parentElement.querySelector('pre').textContent)
                .then(ok => ok ? toast('복사했습니다', '서버 터미널에 붙여 넣으세요') : toast('복사하지 못했습니다', '명령을 직접 선택해 복사하세요', 'error'));
        }
        if ('rangeApply' in d) {
            const bar = t.closest('[data-range-bar]');
            const from = Math.floor(new Date($('[data-range-from]', bar).value).getTime() / 1000), to = Math.floor(new Date($('[data-range-to]', bar).value).getTime() / 1000);
            if (!(from > 0 && to > from)) return toast('기간을 확인하세요', '시작이 끝보다 앞이어야 합니다', 'warning');
            return setRange({ from, to });
        }
        if ('closeModal' in d) return closeModals();
        if ('go' in d) return go(d.go);
        if ('goProblems' in d) { S.problemsFilter.q = ''; return go('problems', { i: d.goProblems, level: d.level || '' }); }
        if ('goBrowse' in d) return go('browse', { i: d.goBrowse });
        if ('goHosts' in d) { S.hl.q = ''; return go('hosts', { i: d.goHosts }); }
        if ('hostI' in d) { closeModals(); return go('browse', { i: d.hostI, grp: groupName(d.hostP), p: d.hostP }); }
        if ('rangeBack' in d) return setRange(S.prevRange);
        if ('field' in d) return redraws.get(t.closest('.mm-widget-body, .mm-chart-card'))?.(d.field);

        // 현황 → 서버 목록
        if ('goList' in d) { S.hl.q = ''; return go('hosts', { ...(d.i ? { i: d.i } : {}), ...(d.goList ? { state: d.goList } : {}) }); }
        if ('hlState' in d) { Object.assign(S.hl, { state: d.hlState, page: 0 }); return renderHostList(); }
        if ('hlPage' in d) { S.hl.page = +d.hlPage; renderHostList(); return window.scrollTo(0, 0); }

        // 개요
        if ('brSrv' in d) { S.br.open[S.br.open.has(d.brSrv) ? 'delete' : 'add'](d.brSrv); return renderTree(); }
        if ('brGrp' in d) {
            const key = d.i + '\t' + d.brGrp, b = S.br;
            // 이미 보고 있는 그룹을 트리에서 다시 누르면 접고 편다
            if (t.closest('#brTree') && S.args.i === d.i && S.args.grp === d.brGrp && !S.args.p) {
                b.open[b.open.has(key) ? 'delete' : 'add'](key);
                return renderTree();
            }
            b.open.add(key);
            return go('browse', { i: d.i, grp: d.brGrp });
        }
        if ('brCat' in d) {
            if (S.args.p) S.br.hcat = d.brCat;
            else { S.br.cat = d.brCat; store.set('br_cat', d.brCat); }
            return renderBrowseMain();
        }
        if ('brBy' in d) { S.br.by = d.brBy; store.set('br_by', d.brBy); return renderBrowseMain(); }
        if ('brCompare' in d) {
            const i = S.args.i;
            const targets = Object.entries(S.br.data.hosts).filter(([, pls]) => pls.some(pl => pl.n === d.brCompare)).map(([p]) => ({ i, p }));
            return openInExplore({ plugin: d.brCompare, targets, mode: S.serverMap[i]?.has_export ? 'overlay' : 'tile' });
        }
        if ('zoom' in d) return openGraph(d.i, d.p, d.g, d.t);
        if ('zoomRaw' in d) { Z.raw = !Z.raw; return drawZoom(); }
        if (t.id === 'zApply') {
            const from = Math.floor(new Date($('#zFrom').value).getTime() / 1000), to = Math.floor(new Date($('#zTo').value).getTime() / 1000);
            if (!(from > 0 && to > from)) return toast('기간을 확인하세요', '시작이 끝보다 앞이어야 합니다', 'warning');
            Z.range = { from, to };
            Z.editing = false;
            return drawZoom();
        }
        if ('zoomExplore' in d) {
            closeModals();
            return openInExplore({ plugin: Z.g, targets: [{ i: Z.i, p: Z.p }], field: Z.field, mode: S.serverMap[Z.i]?.has_export ? 'overlay' : 'tile' });
        }

        // 대시보드
        if ('dashNew' in d) {
            const name = prompt('새 대시보드 이름');
            if (!name) return;
            return guard(post('dashboard_save', { name }).then(r => { S.dashId = r.dashboard.id; return reloadDashboards(); }));
        }
        if ('dashRename' in d) {
            const dash = currentDash(), name = prompt('대시보드 이름', dash.name);
            if (!name || name === dash.name) return;
            return guard(post('dashboard_save', { id: dash.id, name }).then(reloadDashboards));
        }
        if ('dashDelete' in d) {
            const dash = currentDash();
            if (!confirm(`대시보드 "${dash.name}"을(를) 삭제할까요?\n안에 있는 그래프 ${dash.widgets.length}개도 함께 지웁니다.`)) return;
            return guard(post('dashboard_delete', { id: dash.id }).then(() => { S.dashId = ''; return reloadDashboards(); }));
        }
        const wEl = t.closest('[data-widget]');
        if (wEl && ('wOpen' in d || 'wWide' in d || 'wMove' in d)) {
            // 삭제(move=0)만 남았다. 순서는 끌어서 바꾼다.
            const dash = currentDash(), w = dash.widgets.find(x => x.id === wEl.dataset.widget);
            if ('wOpen' in d) return openInExplore(w);
            if ('wWide' in d) { w.wide = !w.wide; return guard(post('widget_save', { dashboard_id: dash.id, widget: w }).then(renderDashboard)); }
            if (d.wMove === '0' && !confirm(`"${w.title}" 그래프를 대시보드에서 뺄까요?`)) return;
            return guard(post('widget_move', { dashboard_id: dash.id, widget_id: w.id, move: +d.wMove }).then(reloadDashboards));
        }
        if ('dashAddSave' in d) {
            const f = $('#dashForm');
            if (!f.reportValidity()) return;
            const spec = exSpec();
            return withBusy(t, async () => {
                let dashId = f.elements.dashboard.value;
                if (!dashId) dashId = (await post('dashboard_save', { name: f.elements.new_name.value.trim() || '내 대시보드' })).dashboard.id;
                await post('widget_save', { dashboard_id: dashId, widget: { ...spec, title: f.elements.title.value.trim(), wide: f.elements.wide.checked } });
                S.dashId = dashId;
                store.set('dash', dashId);
                S.dashboards = (await api('dashboards')).dashboards;
                delete view('dashboard').dataset.loaded;
                closeModals();
                toast('대시보드에 추가했습니다', S.dashboards.find(x => x.id === dashId)?.name || '');
            });
        }

        // 지표 탐색
        if ('exPlugin' in d) return pickPlugin(d.exPlugin, false);
        if ('exAll' in d) {
            exVisibleHosts().forEach(h => S.ex.selected[d.exAll === '1' ? 'add' : 'delete'](h.instance_id + '\t' + h.path));
            exAuto();
            return renderExHosts();
        }
        if ('exMode' in d) { S.ex.mode = d.exMode; renderExControls(); if (S.ex.result) runExplore(); return; }
        if ('exAdd' in d) return guard((async () => { S.dashboards = (await api('dashboards')).dashboards; openAddToDashboard(); })());

        // 임계치 초과
        if ('problemsLevel' in d) { S.problemsFilter.level = d.problemsLevel; S.args = {}; return loadProblems(); }

        // 서버 관리
        if ('serverEdit' in d) return openServerModal(d.serverEdit);
        if ('serverCollect' in d) return withBusy(t, async () => {
            const r = await post('instance_collect', { instance_id: d.serverCollect });
            toast('수집 완료', r.message);
            await loadServers();
        });
        if ('serverTest' in d) return withBusy(t, async () => {
            const r = await post('instance_test', serverFormData());
            const line = (label, x) => x ? `<div class="${x.ok ? 'ok' : 'fail'}">${label}: ${x.ok ? '성공' : '실패'} — ${esc(x.message)} (${x.ms}ms)</div>` : '';
            $('#serverTestResult').innerHTML = line('Munin', r.munin) + line('export', r.export);
        });
        if ('serverSave' in d) {
            if (!$('#serverForm').reportValidity()) return;
            return withBusy(t, async () => {
                const r = await post('instance_save', serverFormData());
                closeModals();
                toast('저장했습니다', r.message, r.collect && !r.collect.ok ? 'warning' : 'success');
                await loadServers();
            });
        }
        if ('serverDelete' in d) {
            if (!confirmed(t)) return;
            const data = serverFormData();
            return withBusy(t, () => removeServer(data.instance_id, data.name));
        }
        if ('serverRemove' in d) {
            if (!confirmed(t)) return;
            return withBusy(t, () => removeServer(d.serverRemove, d.name));
        }
    });

    document.addEventListener('change', ev => {
        const t = ev.target;
        if ('rangeSelect' in t.dataset) {
            if (t.value === 'custom') { S.rangeEditing = true; renderRangeBar(); }
            else setRange({ sec: +t.value });
        }
        else if (t.id === 'zRange') {
            if (t.value === 'custom') { Z.editing = true; syncZoomTools(); }
            else { Z.range = t.value ? { sec: +t.value } : null; Z.editing = false; drawZoom(); }
        }
        else if ('autoRefresh' in t.dataset) { S.auto = +t.value; store.set('auto', S.auto); startAuto(); renderRangeBar(); }
        else if (t.id === 'dashSelect') { S.dashId = t.value; renderDashboard(); }
        else if (t.id === 'dfDash') { $('#dfNewWrap').hidden = t.value !== ''; }
        else if (t.id === 'problemsServer') { S.problemsFilter.i = t.value; S.args = {}; loadProblems(); }
        else if (t.id === 'hlServer') { Object.assign(S.hl, { i: t.value, page: 0 }); renderHostList(); }
        else if (t.id === 'brCols') { S.br.cols = +t.value; store.set('br_cols', S.br.cols); applyCols($('#brMain'), S.br.cols); }
        else if (t.id === 'exServer') { S.ex.i = t.value; renderExHosts(); }
        else if (t.id === 'exCompany') { S.ex.co = t.value; renderExHosts(); }
        else if (t.id === 'exCols') { S.ex.cols = +t.value; applyCols($('#exResult'), S.ex.cols); }
        else if (t.id === 'exStat') { S.ex.stat = t.value; if (S.ex.result) runExplore(); }
        else if (t.dataset.exHost !== undefined) {
            S.ex.selected[t.checked ? 'add' : 'delete'](t.dataset.exHost);
            $('#exSelCount').textContent = S.ex.selected.size ? `· ${S.ex.selected.size}대 선택` : '';
            exAuto();
        }
    });

    let typing = 0;
    document.addEventListener('input', ev => {
        const t = ev.target;
        const later = fn => { clearTimeout(typing); typing = setTimeout(fn, 150); };
        if (t.id === 'problemsSearch') { S.problemsFilter.q = t.value; later(filterProblemCards); }
        else if (t.id === 'brSearch') { S.br.q = t.value; later(renderTree); }
        else if (t.id === 'hlSearch') { S.hl.q = t.value; S.hl.page = 0; later(renderHostList); }
        else if (t.id === 'exPluginSearch') { S.ex.pluginQ = t.value; later(renderExPlugins); }
        else if (t.id === 'exHostSearch') { S.ex.q = t.value; later(renderExHosts); }
    });
    // 검색어만 바뀌었을 때는 그림을 다시 받지 않고 카드만 가린다
    function filterProblemCards() {
        const f = S.problemsFilter, q = f.q.toLowerCase();
        const shown = new Set(S.problems.filter(p => (!f.level || p.level === f.level) && (!f.i || p.instance_id === f.i)
            && (!q || (p.host + ' ' + p.title + ' ' + p.plugin + ' ' + p.group).toLowerCase().includes(q)))
            .map(p => p.instance_id + '\t' + p.path + '\t' + p.plugin));
        document.querySelectorAll('#problemsList .mm-graph').forEach(c => {
            const b = c.querySelector('[data-zoom]');
            c.hidden = !shown.has(b.dataset.i + '\t' + b.dataset.p + '\t' + b.dataset.g);
        });
    }

    // 대시보드 그래프는 머리의 손잡이(⠿)를 끌어 다른 그래프 자리에 놓으면 순서가 바뀐다
    let dragId = '';
    const cardOf = ev => (ev.target.nodeType === 1 ? ev.target : ev.target.parentElement)?.closest('[data-widget]');
    const clearDrop = () => document.querySelectorAll('.mm-widget.drop-before, .mm-widget.drop-after').forEach(c => c.classList.remove('drop-before', 'drop-after'));
    document.addEventListener('dragstart', ev => {
        if (!ev.target.classList?.contains('mm-grip')) return;
        const card = cardOf(ev);
        dragId = card.dataset.widget;
        card.classList.add('is-dragging');
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', dragId);
        ev.dataTransfer.setDragImage(card, 24, 20);
    });
    document.addEventListener('dragover', ev => {
        const card = dragId && cardOf(ev);
        if (!card) return;
        ev.preventDefault();
        clearDrop();
        if (card.dataset.widget === dragId) return;
        const r = card.getBoundingClientRect();
        // 한 줄 전체를 쓰는 그래프는 위·아래로, 반 줄짜리는 왼쪽·오른쪽으로 나눠 놓을 자리를 정한다
        const after = card.classList.contains('is-wide') ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
        card.classList.add(after ? 'drop-after' : 'drop-before');
    });
    document.addEventListener('drop', ev => {
        const card = dragId && cardOf(ev);
        if (!card) return;
        ev.preventDefault();
        const dash = currentDash(), target = card.dataset.widget, after = card.classList.contains('drop-after');
        if (target !== dragId) {
            const ids = dash.widgets.map(w => w.id).filter(id => id !== dragId);
            ids.splice(ids.indexOf(target) + (after ? 1 : 0), 0, dragId);
            dash.widgets = ids.map(id => dash.widgets.find(w => w.id === id));
            guard(post('widget_order', { dashboard_id: dash.id, ids }));
            dragId = '';
            renderDashboard();
        }
    });
    document.addEventListener('dragend', () => {
        dragId = '';
        clearDrop();
        document.querySelector('.mm-widget.is-dragging')?.classList.remove('is-dragging');
    });

    document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeModals(); });
    window.addEventListener('popstate', fromHash);
    let resizing = 0;
    window.addEventListener('resize', () => {
        clearTimeout(resizing);
        resizing = setTimeout(() => { if (S.tab === 'dashboard' || (S.tab === 'explore' && S.ex.result)) redrawGraphs(); }, 250);
    });

    // 자동 새로고침: 그래프 화면은 고른 주기로, 나머지는 1분마다 조용히 다시 읽는다
    let autoTimer = 0;
    function startAuto() {
        clearInterval(autoTimer);
        if (S.auto > 0) autoTimer = setInterval(() => {
            // 직접 지정한 기간은 끝 시각이 고정이라 다시 그릴 것이 없다
            if (document.hidden || document.querySelector('.modal-overlay.show') || S.range.from) return;
            if (RANGE_TABS.includes(S.tab)) redrawGraphs();
        }, S.auto * 1000);
    }
    setInterval(() => {
        if (document.hidden || document.querySelector('.modal-overlay.show')) return;
        if (['problems', 'status', 'hosts'].includes(S.tab) && !document.activeElement?.matches('input, select')) load(true);
        else loadOverview().catch(() => {});
    }, 60000);

    startAuto();
    fromHash();
})();
