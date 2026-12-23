<?php
/**
 * MasterMunin - API
 */

require_once __DIR__ . '/bootstrap.php';

Auth::require();
header('X-Content-Type-Options: nosniff');

(new ApiController())->dispatch();
