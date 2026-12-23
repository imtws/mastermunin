<?php

/**
 * 화면에 줄 데이터를 스냅샷에서 만든다 (원격 요청 없음).
 */
class Catalog {
    private InstanceRepository $repo;
    private SnapshotStore $store;
    private ?array $instances = null;

    public function __construct() {
        $this->repo = new InstanceRepository();
        $this->store = new SnapshotStore();
    }

    /** 사용 중인 서버 (instance_id => record) */
    public function instances(): array {
        return $this->instances ??= $this->repo->enabled();
    }

    /** 서버별 요약 (관리 화면은 사용 안 함 서버도 포함) */
    public function serverSummaries(bool $includeDisabled = false): array {
        $now = time();
        $staleAfter = (int)AppConfig::get('stale_after_sec');
        $out = [];
        foreach ($includeDisabled ? $this->repo->all() : $this->instances() as $id => $inst) {
            $snap = $this->store->read($id) ?? [];
            $levels = array_count_values(array_column($snap['problems'] ?? [], 'level'));
            $hosts = $snap['hosts'] ?? [];
            $fetched = (int)($snap['fetched_at'] ?? 0);
            $generated = (int)($snap['generated_at'] ?? 0);
            $out[] = InstanceRepository::publicView($inst) + [
                'has_data' => $fetched > 0,
                'ok' => (bool)($snap['ok'] ?? false),
                'error' => (string)($snap['error'] ?? ($fetched ? '' : '아직 수집하지 않았습니다')),
                'fetched_at' => $fetched,
                'attempted_at' => (int)($snap['attempted_at'] ?? 0),
                'stale' => $fetched > 0 && ($now - $fetched) > $staleAfter,
                'duration_ms' => (int)($snap['duration_ms'] ?? 0),
                'version' => (string)($snap['version'] ?? ''),
                'generated_at' => $generated,
                // 원격 Munin 자체가 화면을 갱신하지 못하고 있다 (munin-cron 멈춤 등)
                'munin_stale' => $generated > 0 && ($now - $generated) > $staleAfter,
                'cgi' => $snap['cgi'] ?? null,
                'hosts' => count($hosts),
                'groups' => count(array_unique(array_column($hosts, 'group'))),
                // 최근 값이 안 들어오는 호스트 수. export가 없어 확인할 수 없으면 null.
                'nodata' => is_array($snap['health'] ?? null) ? count($snap['health']['nodata']) : null,
                'critical' => $levels['critical'] ?? 0,
                'warning' => $levels['warning'] ?? 0,
                'unknown' => $levels['unknown'] ?? 0,
            ];
        }
        return $out;
    }

    /** 전체 호스트 목록 (문제 건수 포함) */
    public function hosts(): array {
        $out = [];
        foreach ($this->instances() as $id => $inst) {
            $snap = $this->store->read($id);
            if (!$snap) continue;
            $health = is_array($snap['health'] ?? null) ? $snap['health'] : null;
            $prob = [];
            foreach ($snap['problems'] ?? [] as $p) {
                $prob[$p['path']][$p['level']] = ($prob[$p['path']][$p['level']] ?? 0) + 1;
            }
            foreach ($snap['hosts'] ?? [] as $h) {
                [$server, $company] = self::splitHost($h['host'], $h['group']);
                $out[] = [
                    'instance_id' => $id,
                    'path' => $h['path'],
                    'group' => $h['group'],
                    'host' => $h['host'],
                    'server' => $server,
                    'company' => $company,
                    'cats' => $h['cats'],
                    // ok: 값이 들어온다, nodata: 최근 1시간 값 없음, nograph: 그래프 목록 없음, unknown: 확인할 방법 없음(export 없음)
                    'data' => $health === null ? 'unknown' : ($health['nodata'][$h['path']] ?? 'ok'),
                    'critical' => $prob[$h['path']]['critical'] ?? 0,
                    'warning' => $prob[$h['path']]['warning'] ?? 0,
                    'unknown' => $prob[$h['path']]['unknown'] ?? 0,
                ];
            }
        }
        return $out;
    }

    /**
     * 호스트 이름 "서버명.업체명"을 [서버명, 업체명]으로 나눈다.
     * 점이 없으면(localhost 등) 이름 전체가 서버명이고, 업체명은 Munin 그룹의 맨 위 이름을 쓴다.
     */
    public static function splitHost(string $host, string $group): array {
        $dot = strrpos($host, '.');
        if ($dot !== false && $dot > 0 && $dot < strlen($host) - 1) {
            return [substr($host, 0, $dot), substr($host, $dot + 1)];
        }
        return [$host, explode('/', $group)[0]];
    }

    public function problems(): array {
        $out = [];
        foreach ($this->instances() as $id => $inst) {
            $snap = $this->store->read($id);
            // Munin은 값이 끊겨도 마지막 판정을 problems에 남겨 둔다. 최근 값이 없는 서버의 항목은 따로 표시한다.
            $nodata = $snap['health']['nodata'] ?? [];
            foreach (($snap['problems'] ?? []) as $p) {
                $slash = strrpos($p['path'], '/');
                $out[] = ['instance_id' => $id, 'group' => $slash === false ? '' : substr($p['path'], 0, $slash),
                    'stale' => ($nodata[$p['path']] ?? '') === 'nodata'] + $p;
            }
        }
        $rank = ['critical' => 0, 'warning' => 1, 'unknown' => 2];
        usort($out, static fn($a, $b) => [$rank[$a['level']] ?? 9, $a['instance_id'], $a['path']] <=> [$rank[$b['level']] ?? 9, $b['instance_id'], $b['path']]);
        return $out;
    }

    /** 한 호스트의 플러그인 목록. 스냅샷에 없으면 null. */
    public function hostPlugins(string $id, string $path): ?array {
        if (!isset($this->instances()[$id])) return null;
        $data = $this->store->readPlugins($id);
        return $data['hosts'][$path] ?? null;
    }

    /**
     * 한 Munin 그룹에 속한 호스트와 그 플러그인 목록 (Munin의 그룹 화면에 해당).
     * @return array<string,array>|null path => plugins. 서버를 모르면 null.
     */
    public function groupPlugins(string $id, string $group): ?array {
        if (!isset($this->instances()[$id])) return null;
        $plugins = $this->store->readPlugins($id)['hosts'] ?? [];
        $out = [];
        foreach (($this->store->read($id)['hosts'] ?? []) as $h) {
            if ($h['group'] === $group) $out[$h['path']] = $plugins[$h['path']] ?? [];
        }
        return $out;
    }

    /**
     * 플러그인 종류 목록: 어느 플러그인을 몇 대가 쓰는지.
     * @return array<int,array{n:string,t:string,c:string,count:int}>
     */
    public function plugins(): array {
        $agg = [];
        foreach ($this->instances() as $id => $inst) {
            foreach (($this->store->readPlugins($id)['hosts'] ?? []) as $plugins) {
                foreach ($plugins as $p) {
                    $a = &$agg[$p['n']];
                    $a ??= ['n' => $p['n'], 't' => $p['t'], 'c' => $p['c'], 'count' => 0];
                    $a['count']++;
                    unset($a);
                }
            }
        }
        usort($agg, static fn($a, $b) => [$b['count'], $a['n']] <=> [$a['count'], $b['n']]);
        return $agg;
    }

    /** 이 플러그인이 있는 호스트: ["instance_id\tpath", ...] */
    public function pluginHosts(string $plugin): array {
        $out = [];
        foreach ($this->instances() as $id => $inst) {
            foreach (($this->store->readPlugins($id)['hosts'] ?? []) as $path => $plugins) {
                foreach ($plugins as $p) {
                    if ($p['n'] === $plugin) {
                        $out[] = $id . "\t" . $path;
                        break;
                    }
                }
            }
        }
        return $out;
    }
}
