<?php

/**
 * 콘솔 로그인. SSO를 붙이기 전까지 HTTP Basic 한 계정(console_user / console_pass)으로 막는다.
 * 나중에 SSO를 붙일 때는 이 클래스의 require()만 바꾸면 된다.
 */
class Auth {
    public static function user(): ?string {
        $user = (string)AppConfig::get('console_user');
        $pass = (string)AppConfig::get('console_pass');
        if ($user === '' && $pass === '') return 'anonymous';

        [$u, $p] = self::credentials();
        if ($u !== null && hash_equals($user, $u) && hash_equals($pass, (string)$p)) {
            return $u;
        }
        return null;
    }

    /** 로그인하지 않았으면 401을 보내고 끝낸다. */
    public static function require(): string {
        $user = self::user();
        if ($user !== null) return $user;
        header('WWW-Authenticate: Basic realm="MasterMunin", charset="UTF-8"');
        http_response_code(401);
        header('Content-Type: text/plain; charset=utf-8');
        echo "로그인이 필요합니다.\n";
        exit;
    }

    /** 상태를 바꾸는 요청은 화면(fetch)에서 보낸 것만 받는다 (다른 사이트의 폼 전송 차단). */
    public static function requireAjax(): void {
        if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'MasterMunin') {
            Response::error('잘못된 요청입니다.', 403);
        }
    }

    private static function credentials(): array {
        if (isset($_SERVER['PHP_AUTH_USER'])) {
            return [(string)$_SERVER['PHP_AUTH_USER'], (string)($_SERVER['PHP_AUTH_PW'] ?? '')];
        }
        // PHP-FPM은 Authorization 헤더를 따로 넘겨야 한다 (Apache: CGIPassAuth On)
        $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
        if (stripos($h, 'Basic ') === 0) {
            $raw = base64_decode(substr($h, 6), true);
            if ($raw !== false && str_contains($raw, ':')) {
                return explode(':', $raw, 2);
            }
        }
        return [null, null];
    }
}
