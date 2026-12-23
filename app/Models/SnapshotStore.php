<?php

/**
 * 수집 결과 저장소.
 *   data/snap/<id>.json          서버 상태·호스트 목록·문제 목록 (수집할 때마다)
 *   data/snap/<id>.plugins.json  호스트별 플러그인 목록 (가끔)
 */
class SnapshotStore {
    private string $dir;

    public function __construct(?string $dataDir = null) {
        $this->dir = ($dataDir ?? AppConfig::dataDir()) . '/snap';
    }

    public function read(string $id): ?array {
        return AtomicFile::readJson($this->dir . '/' . $id . '.json');
    }

    public function write(string $id, array $snap): void {
        AtomicFile::writeJson($this->dir . '/' . $id . '.json', $snap);
    }

    /** 일·주·월·년 그래프도 CGI로 받아야 하는 서버인지. 그래프 요청마다 읽으므로 작은 파일로 따로 둔다. */
    public function graphsViaCgi(string $id): bool {
        return is_file($this->dir . '/' . $id . '.cgigraph');
    }

    public function setGraphsViaCgi(string $id, bool $on): void {
        $file = $this->dir . '/' . $id . '.cgigraph';
        if ($on) AtomicFile::write($file, "1\n");
        elseif (is_file($file)) @unlink($file);
    }

    public function readPlugins(string $id): ?array {
        return AtomicFile::readJson($this->dir . '/' . $id . '.plugins.json');
    }

    public function writePlugins(string $id, array $data): void {
        AtomicFile::writeJson($this->dir . '/' . $id . '.plugins.json', $data);
    }

    public function remove(string $id): void {
        @unlink($this->dir . '/' . $id . '.json');
        @unlink($this->dir . '/' . $id . '.plugins.json');
        @unlink($this->dir . "/" . $id . ".cgigraph");
    }
}
