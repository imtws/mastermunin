<?php

/**
 * MasterMunin 설정값.
 *
 * 기본값은 아래 DEFAULTS. 운영 환경에서 바꿀 값은 프로젝트 루트의 config.local.php
 * (배열 반환, git 제외)에 적는다. 환경변수 MASTERMUNIN_* 가 있으면 가장 우선한다.
 */
class AppConfig {
    private const DEFAULTS = [
        // 원격 Munin 비밀번호 암호화 키 (웹 루트 밖, 0600)
        'secret_key_file' => '/etc/mastermunin/secret.key',
        // 런타임 데이터 디렉터리 (HTTP 접근 차단). null이면 MM_ROOT/data
        'data_dir' => null,
        // 원격 요청 1건 타임아웃(초)
        'request_timeout' => 15,
        'connect_timeout' => 5,
        // 한 원격 서버에 동시에 보내는 요청 수 (호스트 페이지 수집)
        'collect_concurrency' => 6,
        // 호스트별 플러그인 목록(호스트 페이지)을 다시 모으는 주기(초)
        'plugins_refresh_sec' => 6 * 3600,
        // 마지막 수집 성공 후 이 시간이 지나면 "수집 지연"으로 표시
        'stale_after_sec' => 900,
        // 그래프 PNG 캐시 시간(초). Munin은 5분마다 갱신한다.
        'graph_cache_sec' => 240,
        // 임의 기간(줌) 그래프 캐시 시간(초)
        'zoom_cache_sec' => 60,
        // 값(series) 조회를 다시 쓰는 시간(초). 0이면 쓰지 않는다
        'series_cache_sec' => 90,
        // 콘솔 로그인 (HTTP Basic). SSO 연동 전까지 쓴다. 둘 다 빈 문자열이면 로그인 없이 연다.
        'console_user' => 'muninadmin',
        'console_pass' => 'muninadmin',
    ];

    private const ENV_MAP = [
        'secret_key_file' => 'MASTERMUNIN_KEY_FILE',
        'data_dir' => 'MASTERMUNIN_DATA_DIR',
        'console_user' => 'MASTERMUNIN_CONSOLE_USER',
        'console_pass' => 'MASTERMUNIN_CONSOLE_PASS',
    ];

    private static ?array $values = null;

    public static function get(string $key) {
        if (self::$values === null) {
            self::load();
        }
        return self::$values[$key] ?? null;
    }

    public static function dataDir(): string {
        return rtrim((string)self::get('data_dir'), '/');
    }

    private static function load(): void {
        $values = self::DEFAULTS;
        $local = MM_ROOT . '/config.local.php';
        if (is_file($local)) {
            $override = require $local;
            if (is_array($override)) {
                $values = array_merge($values, array_intersect_key($override, self::DEFAULTS));
            }
        }
        foreach (self::ENV_MAP as $key => $env) {
            $v = getenv($env);
            if ($v === false) continue;
            $values[$key] = $v;
        }
        if (empty($values['data_dir'])) {
            $values['data_dir'] = MM_ROOT . '/data';
        }
        self::$values = $values;
    }
}
