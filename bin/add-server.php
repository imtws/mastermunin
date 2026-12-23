<?php
/**
 * 원격 Munin 서버를 명령줄에서 등록한다 (여러 대를 한 번에 넣을 때).
 *
 *   php bin/add-server.php --user=계정 --pass=비밀번호 [--name=이름] URL [URL...]
 *
 * 이름을 주지 않으면 주소(호스트:포트)를 이름으로 쓴다. 이미 등록된 주소는 건너뛴다.
 * 비밀번호는 암호화해서 data/instances.json에 저장한다.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/bootstrap.php';

$opts = getopt('', ['user:', 'pass:', 'name:'], $rest);
$urls = array_slice($argv, $rest);
if (!$urls) {
    echo file_get_contents(__FILE__, false, null, 6, 420), "\n";
    exit(1);
}

$repo = new InstanceRepository();
$code = 0;
foreach ($urls as $url) {
    $url = rtrim($url, '/');
    $host = parse_url($url, PHP_URL_HOST) . (parse_url($url, PHP_URL_PORT) ? ':' . parse_url($url, PHP_URL_PORT) : '');
    try {
        $row = $repo->save([
            'name' => count($urls) === 1 && isset($opts['name']) ? $opts['name'] : $host,
            'base_url' => $url,
            'username' => $opts['user'] ?? '',
            'password' => $opts['pass'] ?? '',
        ]);
        echo "등록  {$row['instance_id']}  {$url}\n";
    } catch (Throwable $e) {
        echo "건너뜀  {$url}  " . str_replace("\n", ' ', $e->getMessage()) . "\n";
        $code = 1;
    }
}
exit($code);
