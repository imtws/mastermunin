<?php

/**
 * 원격 Munin 서버 목록 저장소: data/instances.json (0600)
 *
 * 저장 항목: instance_id, name, base_url, username, password_enc, enabled,
 *            cgi_url(임의 기간 그래프용, 비우면 자동), export_url, export_key_enc(겹쳐 보기용),
 *            color, short_name, created_at, updated_at
 * 비밀번호와 export 키는 SecretBox로 암호화한 값만 저장하고 화면에는 내보내지 않는다.
 */
class InstanceRepository {
    private string $file;
    private string $lockFile;

    public function __construct(?string $dataDir = null) {
        $dataDir ??= AppConfig::dataDir();
        $this->file = $dataDir . '/instances.json';
        $this->lockFile = $dataDir . '/instances.lock';
    }

    /** @return array<string, array> instance_id => record */
    public function all(): array {
        $data = AtomicFile::readJson($this->file);
        $out = [];
        foreach (is_array($data['instances'] ?? null) ? $data['instances'] : [] as $row) {
            if (is_array($row) && self::isValidId((string)($row['instance_id'] ?? ''))) {
                $out[$row['instance_id']] = $row;
            }
        }
        return $out;
    }

    public function find(string $id): ?array {
        return $this->all()[$id] ?? null;
    }

    /** @return array<string, array> */
    public function enabled(): array {
        return array_filter($this->all(), static fn($r) => !empty($r['enabled']));
    }

    public static function isValidId(string $id): bool {
        return (bool)preg_match('/^[a-z0-9][a-z0-9_-]{1,40}$/', $id);
    }

    public static function publicView(array $row): array {
        $row['has_password'] = !empty($row['password_enc']);
        $row['has_export'] = !empty($row['export_url']);
        unset($row['password_enc'], $row['export_key_enc']);
        return $row;
    }

    /**
     * 입력값을 검증해 저장한다. 비밀번호·export 키가 빈 값이면 기존 값을 유지한다.
     * @throws InvalidArgumentException
     */
    public function save(array $input, ?string $existingId = null): array {
        $str = static fn($k) => trim((string)($input[$k] ?? ''));
        $errors = [];

        $name = $str('name');
        $baseUrl = rtrim($str('base_url'), '/');
        $username = $str('username');
        $password = (string)($input['password'] ?? '');
        $cgiUrl = rtrim($str('cgi_url'), '/');
        $exportUrl = $str('export_url');
        $exportKey = (string)($input['export_key'] ?? '');
        $color = strtolower($str('color'));
        $shortName = $str('short_name');

        if ($name === '' || mb_strlen($name) > 100) $errors[] = '표시 이름은 1~100자로 입력하세요.';
        foreach (['Munin 주소' => $baseUrl, '그래프 CGI 주소' => $cgiUrl, 'export 주소' => $exportUrl] as $label => $url) {
            if ($url === '' && $label !== 'Munin 주소') continue;
            if (!preg_match('~^https?://[^\s/?#]+(/[^\s]*)?$~i', $url)) $errors[] = "{$label}는 http:// 또는 https:// 로 시작해야 합니다.";
        }
        if (str_contains($username, ':') || mb_strlen($username) > 100) $errors[] = '계정은 100자 이하이며 콜론(:)을 포함할 수 없습니다.';
        if (preg_match('/[\r\n\0]/', $username . $password . $exportKey)) $errors[] = '계정·비밀번호에 줄바꿈 문자를 넣을 수 없습니다.';
        if ($color !== '' && !preg_match('/^#[0-9a-f]{6}$/', $color)) $errors[] = '색은 #rrggbb 형식이어야 합니다.';
        if (mb_strlen($shortName) > 20) $errors[] = '짧은 이름은 20자 이하로 입력하세요.';

        if ($errors) throw new InvalidArgumentException(implode("\n", $errors));

        return $this->withLock(function () use ($input, $existingId, $name, $baseUrl, $username, $password, $cgiUrl, $exportUrl, $exportKey, $color, $shortName) {
            $all = $this->all();
            $existing = $existingId !== null ? ($all[$existingId] ?? null) : null;
            if ($existingId !== null && $existing === null) {
                throw new InvalidArgumentException('서버를 찾을 수 없습니다.');
            }
            foreach ($all as $id => $row) {
                if ($id !== $existingId && strcasecmp($row['base_url'], $baseUrl) === 0) {
                    throw new InvalidArgumentException('같은 주소의 서버가 이미 등록되어 있습니다: ' . $row['name']);
                }
            }
            $box = new SecretBox();
            $now = time();
            $row = $existing ?? [
                'instance_id' => $this->newId($all, (string)($input['instance_id'] ?? ''), $baseUrl),
                'created_at' => $now,
                'password_enc' => '',
                'export_key_enc' => '',
            ];
            $row['name'] = $name;
            $row['base_url'] = $baseUrl;
            $row['username'] = $username;
            if ($password !== '') $row['password_enc'] = $box->encrypt($password);
            if ($username === '') $row['password_enc'] = '';
            $row['cgi_url'] = $cgiUrl;
            $row['export_url'] = $exportUrl;
            if ($exportKey !== '') $row['export_key_enc'] = $box->encrypt($exportKey);
            if ($exportUrl === '') $row['export_key_enc'] = '';
            $row['color'] = $color;
            $row['short_name'] = $shortName;
            $row['enabled'] = array_key_exists('enabled', $input) ? !empty($input['enabled']) : ($existing['enabled'] ?? true);
            $row['updated_at'] = $now;

            $all[$row['instance_id']] = $row;
            $this->write($all);
            return $row;
        });
    }

    public function delete(string $id): bool {
        return $this->withLock(function () use ($id) {
            $all = $this->all();
            if (!isset($all[$id])) return false;
            unset($all[$id]);
            $this->write($all);
            return true;
        });
    }

    /** 저장된 비밀번호(평문). 없으면 빈 문자열. */
    public static function password(array $row): string {
        return empty($row['password_enc']) ? '' : (new SecretBox())->decrypt($row['password_enc']);
    }

    public static function exportKey(array $row): string {
        return empty($row['export_key_enc']) ? '' : (new SecretBox())->decrypt($row['export_key_enc']);
    }

    private function newId(array $all, string $wanted, string $baseUrl): string {
        if ($wanted !== '') {
            if (!self::isValidId($wanted)) throw new InvalidArgumentException('ID는 영문 소문자·숫자·-·_ 2~41자여야 합니다.');
            if (isset($all[$wanted])) throw new InvalidArgumentException('이미 쓰고 있는 ID입니다: ' . $wanted);
            return $wanted;
        }
        // 주소에서 만든다: 192.0.2.10:8001 → m-192-0-2-10-8001
        $host = (string)parse_url($baseUrl, PHP_URL_HOST);
        $port = parse_url($baseUrl, PHP_URL_PORT);
        $base = 'm-' . trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($host . ($port ? '-' . $port : ''))), '-');
        $base = substr($base, 0, 36);
        $id = $base;
        for ($n = 2; isset($all[$id]); $n++) $id = $base . '-' . $n;
        return $id;
    }

    private function write(array $all): void {
        AtomicFile::writeJson($this->file, ['instances' => array_values($all)], 0600, true);
    }

    private function withLock(callable $fn) {
        AtomicFile::ensureDir(dirname($this->lockFile));
        $fh = fopen($this->lockFile, 'c');
        if ($fh === false) throw new RuntimeException('잠금 파일을 열 수 없습니다.');
        try {
            flock($fh, LOCK_EX);
            return $fn();
        } finally {
            flock($fh, LOCK_UN);
            fclose($fh);
        }
    }
}
