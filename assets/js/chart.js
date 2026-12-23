/* =========================================================================
 * 겹쳐 보기 선 그래프 (SVG, 외부 라이브러리 없음)
 *
 *   MMChart.render(el, { series: [{ label, slot, points: [[t, v|null], ...] }], unit, onZoom(from, to) })
 *
 * slot(0~7)은 색 자리다. 호스트마다 고정해서 필드나 기간을 바꿔도 같은 색을 쓴다.
 * 색은 munin.css의 --mm-s1 ~ --mm-s8 (라이트·다크 각각 지정).
 * ========================================================================= */
(function () {
    const NS = 'http://www.w3.org/2000/svg';
    const MAX_SERIES = 8;

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    /** 1234567 → 1.23M */
    function fmt(v) {
        if (v === null || v === undefined || Number.isNaN(v)) return '-';
        const a = Math.abs(v);
        if (a >= 1e12) return +(v / 1e12).toFixed(2) + 'T';
        if (a >= 1e9) return +(v / 1e9).toFixed(2) + 'G';
        if (a >= 1e6) return +(v / 1e6).toFixed(2) + 'M';
        if (a >= 1e3) return +(v / 1e3).toFixed(2) + 'k';
        if (a >= 100 || a === 0) return v.toFixed(0);
        if (a >= 1) return String(+v.toFixed(2));      // 80.00이 아니라 80
        return String(+v.toPrecision(2));
    }

    /** 보기 좋은 눈금 간격 */
    function niceStep(range, count) {
        const raw = range / count;
        const mag = Math.pow(10, Math.floor(Math.log10(raw)));
        const n = raw / mag;
        return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
    }

    const pad2 = n => String(n).padStart(2, '0');
    function timeLabel(t, span) {
        const d = new Date(t * 1000);
        if (span <= 2 * 86400) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
        if (span <= 90 * 86400) return `${d.getMonth() + 1}/${d.getDate()}`;
        return `${d.getFullYear() % 100}/${d.getMonth() + 1}`;
    }
    function fullTime(t) {
        const d = new Date(t * 1000);
        return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }

    function render(el, opts) {
        const series = (opts.series || []).slice(0, MAX_SERIES);
        const all = series.flatMap(s => s.points);
        const vals = all.map(p => p[1]).filter(v => v !== null);
        if (!vals.length) {
            el.innerHTML = '<div class="mm-chart-empty">이 기간에 값이 없습니다.</div>';
            return;
        }
        const W = Math.max(360, el.clientWidth || 900), H = opts.height || 340;
        const hint = opts.onZoom && opts.hint !== false;      // 좁은 칸에서는 안내 글을 뺀다
        const m = { l: 58, r: 16, t: 12, b: 28 };
        const pw = W - m.l - m.r, ph = H - m.t - m.b;

        const t0 = Math.min(...all.map(p => p[0])), t1 = Math.max(...all.map(p => p[0]));
        const span = Math.max(1, t1 - t0);
        // y축은 0에서 시작한다 (음수가 있으면 그만큼 내린다)
        let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
        if (hi === lo) hi = lo + 1;
        const step = niceStep(hi - lo, 5);
        lo = Math.floor(lo / step) * step;
        hi = Math.ceil(hi / step) * step;

        const x = t => m.l + (t - t0) / span * pw;
        const y = v => m.t + (1 - (v - lo) / (hi - lo)) * ph;

        let svg = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opts.title || '겹쳐 보기 그래프')}">`;
        for (let v = lo; v <= hi + step / 2; v += step) {
            const yy = y(v).toFixed(1);
            svg += `<line class="mm-grid${Math.abs(v) < step / 1e6 ? ' mm-zero' : ''}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`
                + `<text class="mm-tick" x="${m.l - 8}" y="${yy}" text-anchor="end" dominant-baseline="middle">${fmt(Math.abs(v) < step / 1e6 ? 0 : v)}</text>`;
        }
        const xticks = Math.max(2, Math.min(8, Math.floor(pw / 110)));
        for (let i = 0; i <= xticks; i++) {
            const t = t0 + span * i / xticks;
            svg += `<text class="mm-tick" x="${x(t).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === xticks ? 'end' : 'middle'}">${timeLabel(t, span)}</text>`;
        }
        series.forEach(s => {
            let d = '', pen = false;
            for (const [t, v] of s.points) {
                if (v === null) { pen = false; continue; }    // 값이 없는 구간은 선을 끊는다
                d += (pen ? 'L' : 'M') + x(t).toFixed(1) + ' ' + y(v).toFixed(1);
                pen = true;
            }
            svg += `<path class="mm-line" d="${d}" style="stroke:var(--mm-s${s.slot + 1})"/>`;
        });
        svg += `<line class="mm-cross" y1="${m.t}" y2="${m.t + ph}" x1="0" x2="0" style="display:none"/>`
            + series.map(s => `<circle class="mm-dot" r="4" style="fill:var(--mm-s${s.slot + 1});display:none"/>`).join('')
            + `<rect class="mm-sel" y="${m.t}" height="${ph}" x="0" width="0" style="display:none"/>`
            + `<rect class="mm-hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;

        // legend: false 이면 범례를 그리지 않는다 (나란히 놓은 차트는 위의 값 단추가 범례다)
        el.innerHTML = (opts.legend === false ? '' : `<div class="mm-legend">${series.map(s =>
            `<span class="mm-legend-item"><i style="background:var(--mm-s${s.slot + 1})"></i>${esc(s.label)}</span>`).join('')}
            <span class="mm-legend-unit">${hint ? '끌어서 구간 확대' : ''}${hint && opts.unit ? ' · ' : ''}${esc(opts.unit || '')}</span></div>`)
            + `<div class="mm-plot">${svg}<div class="mm-tip" hidden></div></div>`;

        // ── 마우스를 올리면 그 시각의 값을 모두 보여 준다 ──
        const plot = el.querySelector('.mm-plot'), node = plot.querySelector('svg');
        const cross = node.querySelector('.mm-cross'), dots = [...node.querySelectorAll('.mm-dot')], tip = plot.querySelector('.mm-tip');
        const times = [...new Set(all.map(p => p[0]))].sort((a, b) => a - b);
        const lookup = series.map(s => new Map(s.points));

        function hide() {
            // SVG 요소는 hidden 속성이 듣지 않아 display로 숨긴다
            cross.style.display = 'none';
            dots.forEach(d => { d.style.display = 'none'; });
            tip.hidden = true;
        }
        node.addEventListener('mouseleave', hide);
        node.addEventListener('mousemove', ev => {
            const box = node.getBoundingClientRect();
            const px = (ev.clientX - box.left) * (W / box.width);
            if (px < m.l || px > W - m.r) return hide();
            const t = t0 + (px - m.l) / pw * span;
            let lo2 = 0, hi2 = times.length - 1;
            while (hi2 - lo2 > 1) { const mid = (lo2 + hi2) >> 1; if (times[mid] < t) lo2 = mid; else hi2 = mid; }
            const near = Math.abs(times[lo2] - t) <= Math.abs(times[hi2] - t) ? times[lo2] : times[hi2];
            const cx = x(near);
            cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.display = '';
            const rows = series.map((s, i) => {
                const v = lookup[i].get(near);
                if (v === null || v === undefined) dots[i].style.display = 'none';
                else { dots[i].setAttribute('cx', cx); dots[i].setAttribute('cy', y(v)); dots[i].style.display = ''; }
                return { s, v: v ?? null };
            }).sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity));
            tip.innerHTML = `<div class="mm-tip-time">${fullTime(near)}</div>` + rows.map(r =>
                `<div class="mm-tip-row"><i style="background:var(--mm-s${r.s.slot + 1})"></i><span>${esc(r.s.label)}</span><b>${fmt(r.v)}</b></div>`).join('');
            tip.hidden = false;
            const left = cx / W * box.width;
            tip.style.left = (left > box.width / 2 ? left - tip.offsetWidth - 14 : left + 14) + 'px';
            tip.style.top = '10px';
        });

        // ── 끌어서 구간을 고르면 그 기간으로 확대한다 ──
        if (opts.onZoom) {
            const sel = node.querySelector('.mm-sel');
            const pxOf = ev => {
                const box = node.getBoundingClientRect();
                return Math.min(W - m.r, Math.max(m.l, (ev.clientX - box.left) * (W / box.width)));
            };
            node.style.cursor = 'crosshair';
            node.addEventListener('mousedown', ev => {
                if (ev.button !== 0) return;
                ev.preventDefault();
                const from = pxOf(ev);
                const move = e => {
                    const to = pxOf(e);
                    sel.setAttribute('x', Math.min(from, to));
                    sel.setAttribute('width', Math.abs(to - from));
                    sel.style.display = '';
                };
                const up = e => {
                    window.removeEventListener('mousemove', move);
                    window.removeEventListener('mouseup', up);
                    sel.style.display = 'none';
                    const to = pxOf(e);
                    if (Math.abs(to - from) < 6) { opts.onClick?.(); return; }      // 끌지 않고 그냥 누른 것
                    const tOf = px => t0 + (px - m.l) / pw * span;
                    opts.onZoom(tOf(Math.min(from, to)), tOf(Math.max(from, to)));
                };
                window.addEventListener('mousemove', move);
                window.addEventListener('mouseup', up);
            });
        } else if (opts.onClick) {
            node.style.cursor = 'pointer';
            node.addEventListener('click', () => opts.onClick());
        }
    }

    /** 같은 데이터를 표로 (접근성·복사용) */
    function table(series) {
        const s = series.slice(0, MAX_SERIES);
        const times = [...new Set(s.flatMap(x => x.points.map(p => p[0])))].sort((a, b) => b - a);
        const maps = s.map(x => new Map(x.points));
        return `<table class="toss-table mm-data-table"><thead><tr><th>시각</th>${s.map(x => `<th class="mn-mx-num">${esc(x.label)}</th>`).join('')}</tr></thead><tbody>`
            + times.map(t => `<tr><td>${fullTime(t)}</td>${maps.map(mp => `<td class="mn-mx-num">${fmt(mp.get(t) ?? null)}</td>`).join('')}</tr>`).join('')
            + '</tbody></table>';
    }

    window.MMChart = { render, table, fmt, MAX_SERIES };
})();
