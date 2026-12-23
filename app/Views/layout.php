<?php
/** @var string $authUser */
$e = static fn($v) => htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
// 파일이 바뀌면 브라우저 캐시를 새로 받게 한다
$ver = static fn(string $rel) => $rel . '?v=' . (@filemtime(MM_ROOT . '/' . $rel) ?: 0);
$icon = [
    'dashboard' => '<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>',
    'problems' => '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>',
    'hosts' => '<rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line>',
    'compare' => '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline>',
    'servers' => '<rect x="2" y="3" width="20" height="14" rx="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line>',
];
$icon['explore'] = $icon['compare'];
$icon['browse'] = '<path d="M3 6h7l2 3h9v10a1 1 0 0 1-1 1H3z"></path>';
$icon['status'] = $icon['dashboard'];
$icon['dashboard'] = '<path d="M3 3v18h18"></path><path d="M7 15l4-5 3 3 5-7"></path>';
$nav = [
    '조회' => ['status' => '현황', 'hosts' => '서버 목록', 'browse' => '그룹별 조회', 'explore' => '지표 탐색', 'dashboard' => '대시보드'],
    '상태' => ['problems' => '임계치 초과'],
    '관리' => ['servers' => 'Munin 서버 관리'],
];
?>
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>MasterMunin</title>
    <link rel="icon" type="image/svg+xml" href="assets/img/favicon.svg">
    <script>
        try { if (localStorage.getItem('viewnagios_theme') === 'dark') document.documentElement.dataset.theme = 'dark'; } catch {}
    </script>
<?php foreach (['variables', 'base', 'layout', 'dashboard', 'tables', 'drawers'] as $m): ?>
    <link rel="stylesheet" href="<?= $e($ver("assets/css/modules/{$m}.css")) ?>">
<?php endforeach; ?>
<?php foreach (['viewnagios', 'master', 'munin'] as $m): ?>
    <link rel="stylesheet" href="<?= $e($ver("assets/css/{$m}.css")) ?>">
<?php endforeach; ?>
</head>
<body class="masternagios mastermunin">

<div class="app-container">
    <aside class="sidebar">
        <div class="sidebar-brand">
            <div class="brand-logo">M</div>
            <div class="brand-text"><h1>MasterMunin</h1></div>
        </div>
        <nav class="sidebar-nav">
<?php $first = true; foreach ($nav as $section => $items): ?>
            <div class="nav-section-title"<?= $first ? '' : ' style="margin-top: 14px;"' ?>><?= $e($section) ?></div>
<?php foreach ($items as $tab => $label): ?>
            <button class="nav-item" data-tab="<?= $tab ?>">
                <div class="nav-item-content">
                    <svg class="svg-icon" viewBox="0 0 24 24"><?= $icon[$tab] ?></svg>
                    <span><?= $e($label) ?></span>
                </div>
            </button>
<?php endforeach; $first = false; endforeach; ?>
        </nav>
        <div class="sidebar-footer">
            <div class="daemon-pill">
                <div class="pulse-dot"></div>
                <span id="collectorStatusText">수집 상태 확인 중…</span>
            </div>
        </div>
    </aside>

    <main class="main-area">
        <header class="top-bar">
            <div class="top-bar-title"><h2 id="currentViewTitle">현황</h2></div>
            <div class="top-bar-actions">
                <button type="button" id="themeToggle" class="btn btn-secondary btn-sm theme-toggle" aria-label="다크 모드" aria-pressed="false" title="다크 모드 전환">
                    <svg class="svg-icon theme-moon" aria-hidden="true" viewBox="0 0 24 24"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/></svg>
                    <svg class="svg-icon theme-sun" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>
                </button>
                <button class="btn btn-secondary btn-sm" id="refreshBtn" title="지금 다시 불러오기" aria-label="지금 다시 불러오기">
                    <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
                </button>
                <div class="user-badge"><span class="user-name"><?= $e($authUser) ?></span></div>
            </div>
        </header>

        <div class="content-body">
<?php foreach (['status', 'hosts', 'browse', 'dashboard', 'explore', 'problems', 'servers'] as $tab): ?>
            <div id="view-<?= $tab ?>" class="tab-view" hidden></div>
<?php endforeach; ?>
        </div>
    </main>
</div>

<!-- 그래프 크게 보기 -->
<div id="graphModal" class="modal-overlay">
    <div class="modal-card mm-graph-modal" role="dialog" aria-modal="true" aria-labelledby="graphModalTitle"></div>
</div>
<!-- 대시보드에 추가 -->
<div id="dashModal" class="modal-overlay">
    <div class="modal-card mm-server-modal" role="dialog" aria-modal="true" aria-labelledby="dashModalTitle"></div>
</div>
<!-- 서버 등록·수정 -->
<div id="serverModal" class="modal-overlay">
    <div class="modal-card mm-server-modal" role="dialog" aria-modal="true" aria-labelledby="serverModalTitle"></div>
</div>

<script src="<?= $e($ver('assets/js/theme.js')) ?>"></script>
<script src="<?= $e($ver('assets/js/toast.js')) ?>"></script>
<script src="<?= $e($ver('assets/js/chip.js')) ?>"></script>
<script src="<?= $e($ver('assets/js/chart.js')) ?>"></script>
<script src="<?= $e($ver('assets/js/app.js')) ?>"></script>
</body>
</html>
