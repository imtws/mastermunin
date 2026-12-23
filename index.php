<?php
/**
 * MasterMunin - 화면
 */

require_once __DIR__ . '/bootstrap.php';

$authUser = Auth::require();
header('X-Frame-Options: DENY');
header('X-Content-Type-Options: nosniff');

require MM_APP . '/Views/layout.php';
