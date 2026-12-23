<?php

/**
 * 사용자 대시보드: data/dashboards.json
 *
 * 대시보드 = 이름 + 위젯 목록. 위젯 = 지표(플러그인) 하나 + 호스트 목록 + 보기 방식.
 * 기간은 저장하지 않는다. 화면 위의 기간 선택이 모든 위젯에 함께 적용된다.
 */
class DashboardStore {
    private const MAX_WIDGETS = 40;

    private string $file;

    public function __construct() {
        $this->file = AppConfig::dataDir() . '/dashboards.json';
    }

    public function all(): array {
        $data = AtomicFile::readJson($this->file);
        return array_values(array_filter($data['dashboards'] ?? [], 'is_array'));
    }

    /** 새로 만들거나 이름을 바꾼다. */
    public function saveDashboard(string $id, string $name): array {
        $name = trim($name);
        if ($name === '' || mb_strlen($name) > 60) throw new InvalidArgumentException('대시보드 이름은 1~60자로 입력하세요.');
        return $this->update(function (array &$list) use ($id, $name) {
            foreach ($list as &$d) {
                if ($d['id'] === $id) {
                    $d['name'] = $name;
                    return $d;
                }
            }
            unset($d);
            $list[] = $new = ['id' => bin2hex(random_bytes(6)), 'name' => $name, 'widgets' => [], 'created_at' => time()];
            return $new;
        });
    }

    public function deleteDashboard(string $id): void {
        $this->update(function (array &$list) use ($id) {
            $list = array_values(array_filter($list, static fn($d) => $d['id'] !== $id));
        });
    }

    /** 위젯을 추가하거나(위젯 id 없음) 고친다. */
    public function saveWidget(string $dashboardId, array $input): array {
        $widget = self::normalizeWidget($input);
        return $this->update(function (array &$list) use ($dashboardId, $widget) {
            foreach ($list as &$d) {
                if ($d['id'] !== $dashboardId) continue;
                foreach ($d['widgets'] as $k => $w) {
                    if ($w['id'] === $widget['id']) {
                        $d['widgets'][$k] = $widget;
                        return $widget;
                    }
                }
                if (count($d['widgets']) >= self::MAX_WIDGETS) {
                    throw new InvalidArgumentException('한 대시보드에는 그래프를 ' . self::MAX_WIDGETS . '개까지 넣을 수 있습니다.');
                }
                $d['widgets'][] = $widget;
                return $widget;
            }
            throw new InvalidArgumentException('대시보드를 찾을 수 없습니다.');
        });
    }

    /** $move: -1 앞으로, 1 뒤로, 0 삭제 */
    public function moveWidget(string $dashboardId, string $widgetId, int $move): void {
        $this->update(function (array &$list) use ($dashboardId, $widgetId, $move) {
            foreach ($list as &$d) {
                if ($d['id'] !== $dashboardId) continue;
                $idx = array_search($widgetId, array_column($d['widgets'], 'id'), true);
                if ($idx === false) return;
                if ($move === 0) {
                    array_splice($d['widgets'], $idx, 1);
                } else {
                    $to = $idx + $move;
                    if ($to < 0 || $to >= count($d['widgets'])) return;
                    [$d['widgets'][$idx], $d['widgets'][$to]] = [$d['widgets'][$to], $d['widgets'][$idx]];
                }
                return;
            }
        });
    }

    /** 위젯을 $ids 순서로 다시 놓는다. 목록에 없는 위젯은 뒤에 그대로 둔다. */
    public function orderWidgets(string $dashboardId, array $ids): void {
        $this->update(function (array &$list) use ($dashboardId, $ids) {
            foreach ($list as &$d) {
                if ($d['id'] !== $dashboardId) continue;
                $rank = array_flip($ids);
                $n = count($ids);
                $keyed = [];
                foreach ($d['widgets'] as $k => $w) $keyed[] = [$rank[$w['id']] ?? $n + $k, $w];
                usort($keyed, static fn($a, $b) => $a[0] <=> $b[0]);
                $d['widgets'] = array_column($keyed, 1);
                return;
            }
        });
    }

    private static function normalizeWidget(array $in): array {
        $plugin = trim((string)($in['plugin'] ?? ''));
        if ($plugin === '' || !MuninHtmlParser::isSafePath($plugin) || str_contains($plugin, '/')) {
            throw new InvalidArgumentException('지표를 고르세요.');
        }
        $targets = [];
        foreach ((array)($in['targets'] ?? []) as $t) {
            $i = (string)($t['i'] ?? '');
            $p = (string)($t['p'] ?? '');
            if (InstanceRepository::isValidId($i) && MuninHtmlParser::isSafePath($p)) $targets[] = ['i' => $i, 'p' => $p];
        }
        if (!$targets) throw new InvalidArgumentException('호스트를 한 대 이상 고르세요.');
        if (count($targets) > 60) throw new InvalidArgumentException('한 그래프에는 호스트를 60대까지 넣을 수 있습니다.');
        $title = trim((string)($in['title'] ?? ''));
        return [
            'id' => preg_match('/^[a-f0-9]{12}$/', (string)($in['id'] ?? '')) ? $in['id'] : bin2hex(random_bytes(6)),
            'title' => $title !== '' ? mb_substr($title, 0, 80) : $plugin,
            'plugin' => $plugin,
            'targets' => $targets,
            'mode' => ($in['mode'] ?? '') === 'tile' ? 'tile' : 'overlay',
            'field' => substr((string)($in['field'] ?? ''), 0, 600),
            'stat' => in_array($in['stat'] ?? '', ['max', 'min'], true) ? $in['stat'] : 'avg',
            'wide' => !empty($in['wide']),
        ];
    }

    private function update(callable $fn) {
        AtomicFile::ensureDir(dirname($this->file));
        $fh = fopen($this->file . '.lock', 'c');
        if ($fh === false) throw new RuntimeException('잠금 파일을 열 수 없습니다.');
        try {
            flock($fh, LOCK_EX);
            $list = $this->all();
            $result = $fn($list);
            AtomicFile::writeJson($this->file, ['dashboards' => array_values($list)], 0640, true);
            return $result;
        } finally {
            flock($fh, LOCK_UN);
            fclose($fh);
        }
    }
}
