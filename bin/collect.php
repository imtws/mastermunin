<?php
/**
 * MasterMunin 수집기 (5분마다 실행, 웹 프로세스와 같은 계정으로)
 *
 *   php bin/collect.php                 사용 중인 서버 전체 수집 (출력 없음)
 *   php bin/collect.php -v              결과 요약 출력
 *   php bin/collect.php --instance=ID   해당 서버만 (여러 번 지정 가능)
 *   php bin/collect.php --force-plugins 호스트별 플러그인 목록도 지금 다시 수집
 *
 * 종료 코드: 0 = 전부 성공, 1 = 일부 실패, 2 = 실행 오류, 3 = 이미 실행 중
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/bootstrap.php';
ini_set('memory_limit', '512M');

$opts = getopt('v', ['instance:', 'force-plugins']);
$verbose = isset($opts['v']);
$only = isset($opts['instance']) ? (array)$opts['instance'] : null;

try {
    $lock = Collector::acquireLock();
    if ($lock === null) {
        if ($verbose) fwrite(STDERR, "이전 수집이 아직 실행 중이라 건너뜁니다.\n");
        exit(3);
    }
    $started = microtime(true);
    $summary = (new Collector())->run($only, isset($opts['force-plugins']));
} catch (Throwable $e) {
    fwrite(STDERR, '수집기 오류: ' . $e->getMessage() . "\n");
    exit(2);
}

// 오래된 그래프 캐시를 지운다
$cutoff = time() - 3600;
foreach (glob(AppConfig::dataDir() . '/cache/*.png') ?: [] as $f) {
    if (@filemtime($f) < $cutoff) @unlink($f);
}

$failed = count(array_filter($summary, static fn($r) => !$r['ok']));
if ($only === null) {
    AtomicFile::writeJson(AppConfig::dataDir() . '/collector-status.json', [
        'started_at' => (int)$started,
        'finished_at' => time(),
        'duration_ms' => (int)round((microtime(true) - $started) * 1000),
        'instances' => count($summary),
        'failed' => $failed,
    ]);
}

if ($verbose) {
    foreach ($summary as $id => $r) {
        $line = sprintf('%-28s %-4s %6dms  호스트 %4d', $id, $r['ok'] ? 'OK' : 'FAIL', $r['duration_ms'], $r['hosts']);
        if ($r['plugins_refreshed']) $line .= '  플러그인 목록 갱신 ' . $r['plugins_refreshed'] . '대';
        if (!$r['ok']) $line .= '  ' . $r['error'];
        echo $line, "\n";
    }
    printf("서버 %d대, 실패 %d대, %.1f초\n", count($summary), $failed, microtime(true) - $started);
}
exit($failed > 0 ? 1 : 0);
