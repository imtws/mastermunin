<?php

/**
 * api.php?action=... 의 모든 처리.
 * 조회는 수집 스냅샷만 읽고, 그래프(graph)·겹쳐 보기 데이터(series)·서버 관리만 원격에 요청한다.
 */
class ApiController {
    private const READ = ['overview', 'hosts', 'host', 'group', 'problems', 'plugins', 'plugin_hosts', 'graph', 'dashboards', 'instances', 'export_script'];
    private const WRITE = ['series', 'dashboard_save', 'dashboard_delete', 'widget_save', 'widget_move', 'widget_order', 'instance_save', 'instance_delete', 'instance_test', 'instance_collect'];

    private array $in;

    public function dispatch(): void {
        $action = (string)($_GET['action'] ?? '');
        try {
            if (in_array($action, self::READ, true)) {
                $this->in = $_GET;
            } elseif (in_array($action, self::WRITE, true)) {
                if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') Response::error('POST로 보내야 합니다.', 405);
                Auth::requireAjax();
                $body = json_decode((string)file_get_contents('php://input'), true);
                $this->in = is_array($body) ? $body : [];
            } else {
                Response::error('알 수 없는 API 액션입니다: ' . $action, 404);
            }
            $this->{'do' . str_replace('_', '', ucwords($action, '_'))}();
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 400);
        } catch (Throwable $e) {
            Response::error('내부 오류: ' . $e->getMessage(), 500);
        }
    }

    private function str(string $key): string {
        $v = $this->in[$key] ?? '';
        return is_scalar($v) ? trim((string)$v) : '';
    }

    // ── 조회 ────────────────────────────────────────────────────────────────

    private function doOverview(): void {
        $servers = (new Catalog())->serverSummaries();
        $totals = ['servers' => count($servers), 'failing' => 0, 'hosts' => 0, 'groups' => 0, 'critical' => 0, 'warning' => 0, 'unknown' => 0];
        foreach ($servers as $s) {
            if (!$s['ok'] || $s['stale']) $totals['failing']++;
            foreach (['hosts', 'groups', 'critical', 'warning', 'unknown'] as $k) $totals[$k] += $s[$k];
        }
        Response::success([
            'servers' => $servers,
            'totals' => $totals,
            'collector' => AtomicFile::readJson(AppConfig::dataDir() . '/collector-status.json'),
            'now' => time(),
        ]);
    }

    private function doHosts(): void {
        Response::success(['hosts' => (new Catalog())->hosts()]);
    }

    private function doProblems(): void {
        Response::success(['problems' => (new Catalog())->problems()]);
    }

    private function doHost(): void {
        $id = $this->str('i');
        $path = $this->str('p');
        $plugins = (new Catalog())->hostPlugins($id, $path);
        if ($plugins === null) Response::error('호스트를 찾을 수 없습니다. 수집이 끝난 뒤 다시 시도하세요.', 404);
        $inst = (new InstanceRepository())->find($id);
        Response::success([
            'plugins' => $plugins,
            'munin_url' => rtrim($inst['base_url'], '/') . '/' . MuninClient::encodePath($path) . '/index.html',
        ]);
    }

    private function doGroup(): void {
        $hosts = (new Catalog())->groupPlugins($this->str('i'), $this->str('grp'));
        if (!$hosts) Response::error('그룹을 찾을 수 없습니다.', 404);
        Response::success(['hosts' => $hosts]);
    }

    private function doPlugins(): void {
        Response::success(['plugins' => (new Catalog())->plugins()]);
    }

    private function doPluginHosts(): void {
        Response::success(['hosts' => (new Catalog())->pluginHosts($this->str('g'))]);
    }

    /** 그래프 PNG를 원격에서 받아 그대로 보낸다 (짧게 캐시). */
    private function doGraph(): void {
        $id = $this->str('i');
        $path = $this->str('p');
        $plugin = $this->str('g');
        $inst = (new Catalog())->instances()[$id] ?? null;
        if ($inst === null || !MuninHtmlParser::isSafePath($path) || !MuninHtmlParser::isSafePath($plugin) || str_contains($plugin, '/')) {
            $this->graphError(404, '그래프를 찾을 수 없습니다');
        }
        $client = new MuninClient($inst);
        $from = (int)$this->str('from');
        $to = (int)$this->str('to');
        if ($from > 0 && $to > $from) {
            // 캐시가 맞도록 분 단위로 맞춘다
            $from -= $from % 60;
            $to -= $to % 60;
            $w = min(1600, max(200, (int)$this->str('w') ?: 800));
            $h = min(900, max(100, (int)$this->str('h') ?: 300));
            $url = $client->zoomGraphUrl($path, $plugin, $from, $to, $w, $h);
            $ttl = (int)AppConfig::get('zoom_cache_sec');
        } else {
            $period = $this->str('period');
            if (!in_array($period, ['day', 'week', 'month', 'year'], true)) $period = 'day';
            $url = $client->staticGraphUrl($path, $plugin, $period, (new SnapshotStore())->graphsViaCgi($id));
            $ttl = (int)AppConfig::get('graph_cache_sec');
        }

        $cache = AppConfig::dataDir() . '/cache/' . sha1($id . "\n" . $url) . '.png';
        $mtime = @filemtime($cache);
        if ($mtime === false || time() - $mtime > $ttl) {
            $res = $client->get($url, 30);
            if (!$res['ok'] || !str_starts_with($res['body'], "\x89PNG")) {
                $this->graphError(502, $res['error'] !== '' ? $res['error'] : '그래프가 아닌 응답');
            }
            AtomicFile::write($cache, $res['body']);
            $mtime = time();
        }
        header('Content-Type: image/png');
        header('Content-Length: ' . filesize($cache));
        header('Cache-Control: private, max-age=' . max(0, $ttl - (time() - $mtime)));
        readfile($cache);
        exit;
    }

    private function graphError(int $code, string $message): void {
        http_response_code($code);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        echo $message, "\n";
        exit;
    }

    // ── 겹쳐 보기 데이터 (원격 export CGI) ───────────────────────────────────

    private function doSeries(): void {
        $plugin = $this->str('plugin');
        $end = (int)($this->in['end'] ?? 0) ?: time();
        $start = (int)($this->in['start'] ?? 0) ?: $end - 86400;
        if ($plugin === '' || $start >= $end) throw new InvalidArgumentException('플러그인과 기간을 확인하세요.');
        $cf = ['max' => 'MAX', 'min' => 'MIN'][$this->str('stat')] ?? 'AVERAGE';

        $byInstance = [];
        foreach ((array)($this->in['targets'] ?? []) as $t) {
            $i = (string)($t['i'] ?? '');
            $p = (string)($t['p'] ?? '');
            if (MuninHtmlParser::isSafePath($p)) $byInstance[$i][] = $p;
        }
        $instances = (new Catalog())->instances();
        $series = [];
        $noExport = [];
        $errors = [];
        foreach ($byInstance as $id => $paths) {
            $inst = $instances[$id] ?? null;
            if ($inst === null) continue;
            if (empty($inst['export_url'])) {
                $noExport[] = $id;
                continue;
            }
            $paths = array_slice($paths, 0, 60);
            // Munin은 5분마다 값을 쌓으므로, 같은 조회는 잠깐 디스크에 두고 다시 쓴다 (원격을 다시 읽지 않는다).
            // 기간은 5분 단위로 묶어 본다. 지금까지 보는 조회는 짧게, 지난 기간만 보는 조회는 길게 둔다.
            $sorted = $paths;
            sort($sorted);
            $cache = AppConfig::dataDir() . '/cache/series-' . sha1(implode("\n", [$id, $inst['export_url'], $plugin, $cf,
                intdiv($start, 300), intdiv($end, 300), implode("\n", $sorted)])) . '.json';
            $ttl = $end >= time() - 600 ? (int)AppConfig::get('series_cache_sec') : 3600;
            $mtime = $ttl > 0 ? @filemtime($cache) : false;
            $json = $mtime !== false && time() - $mtime <= $ttl ? json_decode((string)@file_get_contents($cache), true) : null;
            if (!is_array($json) || empty($json['ok'])) {
                $res = (new MuninClient($inst))->post($inst['export_url'], [
                    'action' => 'fetch',
                    'key' => InstanceRepository::exportKey($inst),
                    'plugin' => $plugin,
                    'hosts' => implode("\n", $paths),
                    'start' => $start,
                    'end' => $end,
                    'cf' => $cf,
                ], 30);
                $json = json_decode($res['body'], true);
                if (!is_array($json) || empty($json['ok'])) {
                    $errors[] = ['instance_id' => $id, 'message' => is_array($json) ? (string)($json['error'] ?? '오류') : ($res['error'] ?: 'export 응답을 읽을 수 없음')];
                    continue;
                }
                if ($ttl > 0) {
                    AtomicFile::write($cache, $res['body']);
                    if (random_int(1, 40) === 1) self::pruneSeriesCache();
                }
            }
            foreach ($json['series'] ?? [] as $s) {
                $series[] = self::normalizeSeries($id, $s);
            }
        }
        Response::success(['series' => $series, 'no_export' => $noExport, 'errors' => $errors, 'start' => $start, 'end' => $end]);
    }

    /** RRD 값(초당)을 Munin 그래프와 같은 단위로 바꾼다: graph_period, 단순 cdef(필드,N,* 또는 /). */
    /** 오래된 값 캐시 파일을 지운다 (가끔 한 번씩만 돈다). */
    private static function pruneSeriesCache(): void {
        foreach (glob(AppConfig::dataDir() . '/cache/series-*.json') ?: [] as $f) {
            if (time() - (int)@filemtime($f) > 3600) @unlink($f);
        }
    }

    private static function normalizeSeries(string $id, array $s): array {
        $mult = match ($s['period'] ?? 'second') { 'minute' => 60, 'hour' => 3600, default => 1 };
        $fields = [];
        // Munin은 up.negative=down 처럼 짝을 지어, down은 graph no로 두고 up의 아래쪽(음수)으로 그린다.
        // 그런 필드는 숨긴 값이 아니라 그래프에 실제로 나오는 값이므로 hidden으로 보지 않는다.
        $mirrored = [];
        foreach ($s['fields'] ?? [] as $f) {
            if (($f['negative'] ?? '') === '') continue;
            // 짝의 표시 이름은 위쪽 필드 것 하나뿐이라(예: if_의 "bps") 필드 이름을 앞에 붙여 구분한다: "down (bps)", "up (bps)"
            $unit = (string)($f['label'] ?? $f['name']);
            $mirrored[(string)$f['negative']] = (string)$f['negative'] . " ($unit)";
            $mirrored[(string)$f['name']] = (string)$f['name'] . " ($unit)";
        }
        $paired = [];
        foreach ($s['fields'] ?? [] as $f) {
            if (($f['negative'] ?? '') !== '') $paired[(string)$f['negative']] = true;
        }
        foreach ($s['fields'] ?? [] as $f) {
            $k = strtoupper((string)($f['type'] ?? 'GAUGE')) === 'GAUGE' ? 1 : $mult;
            if (preg_match('~^[A-Za-z0-9_]+,([0-9.]+),([*/])$~', (string)($f['cdef'] ?? ''), $m) && (float)$m[1] > 0) {
                $k = $m[2] === '*' ? $k * (float)$m[1] : $k / (float)$m[1];
            }
            $values = $f['values'] ?? [];
            if ($k != 1) {
                foreach ($values as $n => $v) {
                    if ($v !== null) $values[$n] = $v * $k;
                }
            }
            $fields[] = [
                'name' => (string)$f['name'],
                'label' => $mirrored[(string)$f['name']] ?? (string)($f['label'] ?? $f['name']),
                'hidden' => ($f['graph'] ?? 'yes') === 'no' && !isset($paired[(string)$f['name']]),
                'start' => (int)$f['start'],
                'step' => (int)$f['step'],
                'values' => $values,
            ];
        }
        return [
            'instance_id' => $id,
            'path' => (string)($s['host'] ?? ''),
            'title' => (string)($s['title'] ?? ''),
            'vlabel' => str_replace('${graph_period}', (string)($s['period'] ?? 'second'), (string)($s['vlabel'] ?? '')),
            'error' => (string)($s['error'] ?? ''),
            'fields' => $fields,
        ];
    }

    // ── 대시보드 ────────────────────────────────────────────────────────────

    private function doDashboards(): void {
        Response::success(['dashboards' => (new DashboardStore())->all()]);
    }

    private function doDashboardSave(): void {
        Response::success(['dashboard' => (new DashboardStore())->saveDashboard($this->str('id'), $this->str('name'))]);
    }

    private function doDashboardDelete(): void {
        (new DashboardStore())->deleteDashboard($this->str('id'));
        Response::success();
    }

    private function doWidgetSave(): void {
        $w = is_array($this->in['widget'] ?? null) ? $this->in['widget'] : [];
        Response::success(['widget' => (new DashboardStore())->saveWidget($this->str('dashboard_id'), $w)]);
    }

    private function doWidgetMove(): void {
        (new DashboardStore())->moveWidget($this->str('dashboard_id'), $this->str('widget_id'), (int)($this->in['move'] ?? 0));
        Response::success();
    }

    private function doWidgetOrder(): void {
        $ids = array_values(array_filter((array)($this->in['ids'] ?? []), 'is_string'));
        (new DashboardStore())->orderWidgets($this->str('dashboard_id'), $ids);
        Response::success();
    }

    // ── 서버 관리 ───────────────────────────────────────────────────────────

    /** 원격 Munin 서버에 올릴 export CGI 파일을 내려 준다 (키는 CHANGE_ME 그대로). */
    private function doExportScript(): void {
        $file = dirname(__DIR__, 2) . '/tools/remote-export/mastermunin-export.cgi';
        if (!is_file($file)) Response::error('스크립트 파일이 없습니다.', 404);
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; filename="mastermunin-export.cgi"');
        header('Content-Length: ' . filesize($file));
        header('Cache-Control: no-store');
        readfile($file);
        exit;
    }

    private function doInstances(): void {
        Response::success(['servers' => (new Catalog())->serverSummaries(true)]);
    }

    private function doInstanceSave(): void {
        $repo = new InstanceRepository();
        $id = $this->str('instance_id');
        $existing = $id !== '' && $repo->find($id) !== null;
        $row = $repo->save($this->in, $existing ? $id : null);
        // 저장하자마자 한 번 수집해서 화면에 바로 나오게 한다
        $result = !empty($row['enabled']) ? (new Collector($repo))->collectOne($row, true) : null;
        Response::success(['server' => InstanceRepository::publicView($row), 'collect' => $result],
            $result === null || $result['ok'] ? '저장했습니다.' : '저장했지만 수집에 실패했습니다: ' . $result['error']);
    }

    private function doInstanceDelete(): void {
        $id = $this->str('instance_id');
        if (!(new InstanceRepository())->delete($id)) Response::error('서버를 찾을 수 없습니다.', 404);
        (new SnapshotStore())->remove($id);
        Response::success([], '삭제했습니다.');
    }

    private function doInstanceCollect(): void {
        $inst = (new InstanceRepository())->find($this->str('instance_id'));
        if ($inst === null) Response::error('서버를 찾을 수 없습니다.', 404);
        $r = (new Collector())->collectOne($inst, true);
        $r['ok'] ? Response::success(['collect' => $r], "수집했습니다 (호스트 {$r['hosts']}대).") : Response::error('수집 실패: ' . $r['error'], 502);
    }

    /** 저장하기 전에 접속을 확인한다. 비밀번호·키를 비우면 저장된 값을 쓴다. */
    private function doInstanceTest(): void {
        $repo = new InstanceRepository();
        $saved = $repo->find($this->str('instance_id')) ?? [];
        $box = null;
        $inst = [
            'base_url' => rtrim($this->str('base_url'), '/'),
            'username' => $this->str('username'),
            'cgi_url' => $this->str('cgi_url'),
            'password_enc' => $saved['password_enc'] ?? '',
        ];
        if (!preg_match('~^https?://~i', $inst['base_url'])) throw new InvalidArgumentException('Munin 주소를 입력하세요.');
        if ((string)($this->in['password'] ?? '') !== '') {
            $inst['password_enc'] = ($box ??= new SecretBox())->encrypt((string)$this->in['password']);
        }
        $client = new MuninClient($inst);
        $res = $client->get($client->baseUrl() . '/');
        $out = ['munin' => ['ok' => false, 'message' => $res['error'], 'ms' => $res['ms']], 'export' => null];
        if ($res['ok']) {
            $ov = MuninHtmlParser::overview($res['body']);
            $out['munin'] = $ov['version'] === '' && !$ov['hosts']
                ? ['ok' => false, 'message' => 'Munin 화면이 아닙니다 (주소를 확인하세요)', 'ms' => $res['ms']]
                : ['ok' => true, 'message' => 'Munin ' . $ov['version'] . ', 호스트 ' . count($ov['hosts']) . '대', 'ms' => $res['ms']];
        }
        $exportUrl = $this->str('export_url');
        if ($exportUrl !== '') {
            $key = (string)($this->in['export_key'] ?? '');
            if ($key === '' && !empty($saved['export_key_enc'])) $key = InstanceRepository::exportKey($saved);
            $er = $client->post($exportUrl, ['action' => 'ping', 'key' => $key]);
            $json = json_decode($er['body'], true);
            $out['export'] = is_array($json) && !empty($json['ok'])
                ? ['ok' => true, 'message' => 'export 연결됨 (Munin ' . ($json['munin'] ?? '?') . ', RRDs ' . ($json['rrds'] ?? '?') . ')', 'ms' => $er['ms']]
                : ['ok' => false, 'message' => is_array($json) ? (string)($json['error'] ?? '오류') : ($er['error'] ?: 'export 응답을 읽을 수 없음'), 'ms' => $er['ms']];
        }
        Response::success($out);
    }
}
