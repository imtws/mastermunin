<?php
/**
 * php -S 용 라우터: 운영의 Apache 설정처럼 화면에 필요한 파일만 열어 준다.
 * (index.php, api.php, assets/ 외에는 404)
 */
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path === '/' || $path === '/index.php' || $path === '/api.php' || preg_match('~^/assets/[A-Za-z0-9_./-]+$~', $path) && !str_contains($path, '..')) {
    return false;
}
http_response_code(404);
echo "Not Found\n";
