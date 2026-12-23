<?php

/**
 * 원격 Munin 한 대에 대한 HTTP 요청 (Basic 인증).
 */
class MuninClient {
    private array $inst;
    private string $password;

    public function __construct(array $inst) {
        $this->inst = $inst;
        $this->password = InstanceRepository::password($inst);
    }

    public function baseUrl(): string {
        return rtrim((string)$this->inst['base_url'], '/');
    }

    /** scheme://host[:port] */
    public function origin(): string {
        $p = parse_url($this->baseUrl());
        return ($p['scheme'] ?? 'http') . '://' . ($p['host'] ?? '') . (isset($p['port']) ? ':' . $p['port'] : '');
    }

    /** 임의 기간 그래프를 그려 주는 munin-cgi-graph 주소 */
    public function cgiUrl(): string {
        $custom = rtrim((string)($this->inst['cgi_url'] ?? ''), '/');
        return $custom !== '' ? $custom : $this->origin() . '/munin-cgi/munin-cgi-graph';
    }

    /** "그룹/호스트/플러그인" 같은 경로를 URL에 넣을 수 있게 조각마다 인코딩한다. */
    public static function encodePath(string $path): string {
        return implode('/', array_map('rawurlencode', explode('/', $path)));
    }

    /** Munin HTML 아래의 주소 */
    public function pageUrl(string $path): string {
        return $this->baseUrl() . '/' . self::encodePath($path);
    }

    /**
     * 일·주·월·년 그래프 (day|week|month|year).
     * 보통은 Munin이 파일로 만들어 두지만, 그래프를 CGI로 그리는 Munin($viaCgi)은 munin-cgi-graph에 같은 이름으로 요청한다.
     */
    public function staticGraphUrl(string $hostPath, string $plugin, string $period, bool $viaCgi = false): string {
        $file = $hostPath . '/' . $plugin . '-' . $period . '.png';
        return $viaCgi ? $this->cgiUrl() . '/' . self::encodePath($file) : $this->pageUrl($file);
    }

    /** 임의 기간 그래프 (munin-cgi-graph) */
    public function zoomGraphUrl(string $hostPath, string $plugin, int $from, int $to, int $w, int $h): string {
        return $this->cgiUrl() . '/' . self::encodePath($hostPath . '/' . $plugin)
            . '-pinpoint=' . $from . ',' . $to . '.png?size_x=' . $w . '&size_y=' . $h;
    }

    /**
     * @return array{ok:bool, code:int, body:string, type:string, error:string, ms:int}
     */
    public function get(string $url, ?int $timeout = null): array {
        $ch = $this->handle($url, $timeout);
        $started = microtime(true);
        $body = curl_exec($ch);
        $res = self::result($ch, $body === false ? '' : (string)$body, $started);
        curl_close($ch);
        return $res;
    }

    /** export CGI 호출 (form POST) */
    public function post(string $url, array $fields, ?int $timeout = null): array {
        $ch = $this->handle($url, $timeout);
        curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($fields));
        $started = microtime(true);
        $body = curl_exec($ch);
        $res = self::result($ch, $body === false ? '' : (string)$body, $started);
        curl_close($ch);
        return $res;
    }

    /**
     * 여러 주소를 동시에 받는다.
     * @param array<string,string> $urls key => url
     * @return array<string,array> key => get()과 같은 결과
     */
    public function getMany(array $urls, ?int $concurrency = null, ?int $timeout = null): array {
        $concurrency ??= max(1, (int)AppConfig::get('collect_concurrency'));
        $out = [];
        $queue = $urls;
        $mh = curl_multi_init();
        $active = [];

        $add = function () use (&$queue, &$active, $mh, $timeout) {
            $key = array_key_first($queue);
            $ch = $this->handle($queue[$key], $timeout);
            unset($queue[$key]);
            curl_multi_add_handle($mh, $ch);
            $active[(int)$ch] = [$key, $ch, microtime(true)];
        };

        while ($queue || $active) {
            while ($queue && count($active) < $concurrency) $add();
            curl_multi_exec($mh, $running);
            if ($running) curl_multi_select($mh, 1.0);
            while ($info = curl_multi_info_read($mh)) {
                $ch = $info['handle'];
                [$key, , $started] = $active[(int)$ch];
                $out[$key] = self::result($ch, (string)curl_multi_getcontent($ch), $started, $info['result']);
                curl_multi_remove_handle($mh, $ch);
                curl_close($ch);
                unset($active[(int)$ch]);
            }
        }
        curl_multi_close($mh);
        return $out;
    }

    private function handle(string $url, ?int $timeout) {
        $ch = curl_init($url);
        $opts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_CONNECTTIMEOUT => (int)AppConfig::get('connect_timeout'),
            CURLOPT_TIMEOUT => $timeout ?? (int)AppConfig::get('request_timeout'),
            CURLOPT_ENCODING => '',
            CURLOPT_USERAGENT => 'MasterMunin/0.1',
        ];
        if (($this->inst['username'] ?? '') !== '') {
            $opts[CURLOPT_HTTPAUTH] = CURLAUTH_BASIC;
            $opts[CURLOPT_USERPWD] = $this->inst['username'] . ':' . $this->password;
        }
        curl_setopt_array($ch, $opts);
        return $ch;
    }

    private static function result($ch, string $body, float $started, ?int $errno = null): array {
        $errno ??= curl_errno($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $error = '';
        if ($errno !== 0) {
            $error = match ($errno) {
                CURLE_OPERATION_TIMEDOUT => '응답 시간 초과',
                CURLE_COULDNT_CONNECT => '접속할 수 없음',
                CURLE_COULDNT_RESOLVE_HOST => '주소를 찾을 수 없음',
                default => curl_strerror($errno),
            };
        } elseif ($code === 401) {
            $error = '계정 또는 비밀번호가 맞지 않음 (401)';
        } elseif ($code >= 400) {
            $error = 'HTTP ' . $code;
        }
        return [
            'ok' => $error === '',
            'code' => $code,
            'body' => $body,
            'type' => (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE),
            'error' => $error,
            'ms' => (int)round((microtime(true) - $started) * 1000),
        ];
    }
}
