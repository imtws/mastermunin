<?php

/**
 * 원격 Munin의 HTML을 읽어 스냅샷으로 저장한다.
 *
 * 매번: 첫 화면(호스트 목록) + problems.html (서버당 요청 2건)
 * 가끔: 호스트 페이지 전체(플러그인 목록). 새로 생긴 호스트는 바로 받는다.
 */
class Collector {
    private InstanceRepository $repo;
    private SnapshotStore $store;

    public function __construct(?InstanceRepository $repo = null, ?SnapshotStore $store = null) {
        $this->repo = $repo ?? new InstanceRepository();
        $this->store = $store ?? new SnapshotStore();
    }

    /** 동시에 두 번 돌지 않게 잠근다. 이미 실행 중이면 null. */
    public static function acquireLock() {
        AtomicFile::ensureDir(AppConfig::dataDir());
        $fh = fopen(AppConfig::dataDir() . '/collector.lock', 'c');
        if ($fh === false) throw new RuntimeException('수집기 잠금 파일을 열 수 없습니다.');
        if (!flock($fh, LOCK_EX | LOCK_NB)) {
            fclose($fh);
            return null;
        }
        return $fh;
    }

    /**
     * @param string[]|null $only 이 인스턴스만 (사용 여부 무관). null이면 사용 중인 것 전체.
     * @return array<string,array> instance_id => 요약
     */
    public function run(?array $only = null, bool $forcePlugins = false): array {
        $list = $only === null ? $this->repo->enabled() : array_intersect_key($this->repo->all(), array_flip($only));
        $summary = [];
        foreach ($list as $id => $inst) {
            $summary[$id] = $this->collectOne($inst, $forcePlugins);
        }
        return $summary;
    }

    public function collectOne(array $inst, bool $forcePlugins = false): array {
        $id = $inst['instance_id'];
        $started = microtime(true);
        $now = time();
        $prev = $this->store->read($id) ?? [];
        $snap = $prev + ['instance_id' => $id, 'fetched_at' => 0, 'hosts' => [], 'problems' => [], 'version' => '', 'generated_at' => 0, 'cgi' => null];
        $snap['attempted_at'] = $now;
        $pluginsRefreshed = 0;

        try {
            $client = new MuninClient($inst);
            $res = $client->get($client->baseUrl() . '/');
            if (!$res['ok']) throw new RuntimeException($res['error']);
            $ov = MuninHtmlParser::overview($res['body']);
            if ($ov['version'] === '' && !$ov['hosts']) {
                // Munin이 화면 파일을 다시 쓰는 순간에 읽으면 내용이 비어 있다. 잠깐 뒤 한 번 더 읽는다.
                sleep(3);
                $res = $client->get($client->baseUrl() . '/');
                if (!$res['ok']) throw new RuntimeException($res['error']);
                $ov = MuninHtmlParser::overview($res['body']);
            }
            if ($ov['version'] === '' && !$ov['hosts']) {
                throw new RuntimeException('Munin 화면이 아닙니다 (주소를 확인하세요)');
            }

            $pr = $client->get($client->pageUrl('problems.html'));
            $snap['problems'] = $pr['ok'] ? MuninHtmlParser::problems($pr['body']) : [];
            $snap['problems_error'] = $pr['ok'] ? '' : $pr['error'];

            $snap['version'] = $ov['version'];
            $snap['generated_at'] = $ov['generated_at'];
            $snap['hosts'] = $ov['hosts'];
            $snap['fetched_at'] = $now;
            $snap['ok'] = true;
            $snap['error'] = '';

            [$pluginsRefreshed, $cgi] = $this->refreshPlugins($client, $id, $ov['hosts'], $forcePlugins, $snap['cgi'] === null);
            if ($cgi !== null) $snap['cgi'] = $cgi;
            $snap['health'] = $this->checkData($inst, $client, $ov['hosts']);
        } catch (Throwable $e) {
            $snap['ok'] = false;
            $snap['error'] = $e->getMessage();
        }

        $snap['duration_ms'] = (int)round((microtime(true) - $started) * 1000);
        $this->store->write($id, $snap);
        return ['ok' => $snap['ok'], 'error' => $snap['error'], 'duration_ms' => $snap['duration_ms'],
            'hosts' => count($snap['hosts']), 'plugins_refreshed' => $pluginsRefreshed];
    }

    /**
     * 호스트 페이지를 읽어 플러그인 목록을 갱신한다.
     * @return array{0:int, 1:?bool} [받은 호스트 수, 임의 기간 그래프(CGI) 사용 가능 여부(확인 안 했으면 null)]
     */
    private function refreshPlugins(MuninClient $client, string $id, array $hosts, bool $force, bool $probeCgi): array {
        $now = time();
        $data = $this->store->readPlugins($id) ?? ['fetched_at' => 0, 'hosts' => []];
        $known = is_array($data['hosts'] ?? null) ? $data['hosts'] : [];
        $paths = array_column($hosts, 'path');
        $expired = $force || ($now - (int)($data['fetched_at'] ?? 0)) > (int)AppConfig::get('plugins_refresh_sec');

        $want = $expired ? $paths : array_values(array_diff($paths, array_keys($known)));
        $cgi = null;
        if ($want) {
            $urls = [];
            foreach ($want as $p) $urls[$p] = $client->pageUrl($p . '/index.html');
            $viaCgi = null;
            foreach ($client->getMany($urls) as $p => $res) {
                // 실패한 호스트는 이전 목록을 그대로 둔다 (없으면 빈 목록으로 두고 다음에 다시 받는다)
                if (!$res['ok']) continue;
                $known[$p] = MuninHtmlParser::hostPlugins($res['body']);
                if ($viaCgi === null && $known[$p]) $viaCgi = MuninHtmlParser::graphsViaCgi($res['body']);
            }
            if ($viaCgi !== null) $this->store->setGraphsViaCgi($id, $viaCgi);
            // 없어진 호스트는 지운다
            $known = array_intersect_key($known, array_flip($paths));
            if ($expired) $data['fetched_at'] = $now;
            $data['hosts'] = $known;
            $this->store->writePlugins($id, $data);
        }
        if ($probeCgi || $expired) {
            $cgi = $this->probeCgi($client, $known);
        }
        return [count($want), $cgi];
    }

    /**
     * 호스트마다 최근 1시간에 값이 하나라도 들어왔는지 export로 확인한다.
     * 호스트당 지표 하나(load·cpu처럼 흔한 것)만 보고, 같은 지표끼리 60대씩 묶어 요청한다.
     * @return array{at:int, nodata:array<string,string>}|null path => 'nodata'(값 없음)|'nograph'(그래프 목록 없음).
     *         export가 없거나 확인에 실패하면 null (알 수 없음).
     */
    private function checkData(array $inst, MuninClient $client, array $hosts): ?array {
        if (empty($inst['export_url'])) return null;
        $known = $this->store->readPlugins($inst['instance_id'])['hosts'] ?? [];
        $prefer = ['load', 'cpu', 'memory', 'uptime', 'processes', 'df'];
        $byPlugin = [];
        $nodata = [];
        foreach ($hosts as $h) {
            $names = array_column($known[$h['path']] ?? [], 'n');
            if (!$names) {
                $nodata[$h['path']] = 'nograph';
                continue;
            }
            $common = array_values(array_intersect($prefer, $names));
            $byPlugin[$common[0] ?? $names[0]][] = $h['path'];
        }
        $now = time();
        $key = InstanceRepository::exportKey($inst);
        foreach ($byPlugin as $plugin => $paths) {
            foreach (array_chunk($paths, 60) as $chunk) {
                $res = $client->post($inst['export_url'], [
                    'action' => 'fetch', 'key' => $key, 'plugin' => (string)$plugin, 'hosts' => implode("\n", $chunk),
                    'start' => $now - 3600, 'end' => $now, 'cf' => 'AVERAGE',
                ], 30);
                $json = json_decode($res['body'], true);
                if (!is_array($json) || empty($json['ok'])) return null;
                $alive = [];
                foreach ($json['series'] ?? [] as $s) {
                    foreach ($s['fields'] ?? [] as $f) {
                        foreach ($f['values'] ?? [] as $v) {
                            if ($v !== null) {
                                $alive[(string)($s['host'] ?? '')] = true;
                                break 2;
                            }
                        }
                    }
                }
                foreach ($chunk as $p) {
                    if (!isset($alive[$p])) $nodata[$p] = 'nodata';
                }
            }
        }
        return ['at' => $now, 'nodata' => $nodata];
    }

    /** munin-cgi-graph가 임의 기간 그래프를 그려 주는지 실제 그래프 하나로 확인한다. */
    private function probeCgi(MuninClient $client, array $known): ?bool {
        foreach ($known as $path => $plugins) {
            if (!$plugins) continue;
            $now = time();
            $res = $client->get($client->zoomGraphUrl($path, $plugins[0]['n'], $now - 7200, $now, 300, 100), 20);
            return $res['ok'] && str_starts_with($res['body'], "\x89PNG");
        }
        return null;
    }
}
