<?php
/**
 * MasterMunin 부트스트랩: 경로 상수와 클래스 자동 로딩.
 */

define('MM_ROOT', __DIR__);
define('MM_APP', MM_ROOT . '/app');

spl_autoload_register(static function (string $class): void {
    foreach (['Core', 'Models', 'Controllers'] as $dir) {
        $file = MM_APP . '/' . $dir . '/' . $class . '.php';
        if (is_file($file)) {
            require_once $file;
            return;
        }
    }
});

date_default_timezone_set('Asia/Seoul');
