<?php

/**
 * Munin 2.0이 만들어 둔 HTML에서 목록을 읽는다 (2.0.25 ~ 2.0.76에서 확인).
 * Munin에는 JSON API가 없어서 정적 페이지를 읽는 것이 원격에 아무것도 올리지 않고 쓸 수 있는 유일한 방법이다.
 */
class MuninHtmlParser {
    /**
     * 첫 화면(index.html): 그룹·호스트 목록, 버전, 페이지 생성 시각
     * @return array{version:string, generated_at:int, hosts:array<int,array{path:string,group:string,host:string,cats:string[]}>}
     */
    public static function overview(string $html): array {
        $out = ['version' => '', 'generated_at' => 0, 'hosts' => []];
        if (preg_match('~version ([0-9][0-9.]*) at (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)([+-]\d{4})?~', $html, $m)) {
            $out['version'] = $m[1];
            $ts = strtotime($m[2] . ($m[3] ?? ''));
            $out['generated_at'] = $ts === false ? 0 : $ts;
        }
        $content = self::content($html);
        if (!preg_match_all('~<span class="host"><a href="([^"]+)/index\.html">([^<]*)</a></span>~', $content, $ms, PREG_OFFSET_CAPTURE | PREG_SET_ORDER)) {
            return $out;
        }
        foreach ($ms as $i => $m) {
            $path = self::path($m[1][0]);
            if ($path === '') continue;
            $end = isset($ms[$i + 1]) ? $ms[$i + 1][0][1] : strlen($content);
            $block = substr($content, $m[0][1], $end - $m[0][1]);
            // 다음 그룹 머리글 뒤는 이 호스트 것이 아니다
            $cut = strpos($block, '<span class="domain">');
            if ($cut !== false) $block = substr($block, 0, $cut);
            preg_match_all('~index\.html#([^"]+)"~', $block, $cm);
            $slash = strrpos($path, '/');
            $out['hosts'][] = [
                'path' => $path,
                'group' => $slash === false ? '' : substr($path, 0, $slash),
                'host' => self::text($m[2][0]),
                'cats' => array_values(array_unique(array_map([self::class, 'text'], $cm[1]))),
            ];
        }
        return $out;
    }

    /**
     * problems.html: 임계치를 넘은 그래프 목록
     * @return array<int,array{level:string,path:string,host:string,plugin:string,title:string}>
     */
    public static function problems(string $html): array {
        $out = [];
        $seen = [];
        $parts = preg_split('~<div class="problem" id="(critical|warning|unknown)">~', self::content($html), -1, PREG_SPLIT_DELIM_CAPTURE);
        for ($i = 1; $i + 1 < count($parts); $i += 2) {
            $level = $parts[$i];
            foreach (explode('<div class="node">', $parts[$i + 1]) as $node) {
                if (!preg_match('~<a href="([^"]+)/index\.html">\s*([^<]*?)\s*</a>\s*::\s*<a href="[^"]*">\s*([^<]*?)\s*</a>~s', $node, $m)) continue;
                if (!preg_match('~<img src="([^"]+)-(?:day|week|month|year)\.png"~', $node, $im)) continue;
                $path = self::path($m[1]);
                $src = self::path($im[1]);
                $plugin = substr($src, strrpos($src, '/') + (str_contains($src, '/') ? 1 : 0));
                $key = $level . '|' . $path . '|' . $plugin;
                if ($path === '' || $plugin === '' || isset($seen[$key])) continue;
                $seen[$key] = true;
                $out[] = [
                    'level' => $level,
                    'path' => $path,
                    'host' => self::text($m[2]),
                    'plugin' => $plugin,
                    'title' => self::text($m[3]),
                ];
            }
        }
        return $out;
    }

    /**
     * 호스트 페이지: 분류별 플러그인(그래프) 목록
     * @return array<int,array{c:string,n:string,t:string,s:string}> c=분류, n=플러그인, t=제목, s=상태(ok|warning|critical)
     */
    public static function hostPlugins(string $html): array {
        $out = [];
        $seen = [];
        $parts = preg_split('~<h3 id="([^"]*)">~', self::content($html), -1, PREG_SPLIT_DELIM_CAPTURE);
        for ($i = 1; $i + 1 < count($parts); $i += 2) {
            $cat = self::text($parts[$i]);
            // 제목은 img의 alt에서 읽는다 (2.0.25에는 그래프 위 제목 줄이 없다)
            if (!preg_match_all('~<img class="(\w+)"\s+src="([^"]+)-day\.png"\s+alt="([^"]*)"~s', $parts[$i + 1], $ms, PREG_SET_ORDER)) continue;
            foreach ($ms as $m) {
                // 주소의 마지막 조각이 플러그인 이름이다. 주소는 상대 경로("load-day.png")일 수도,
                // 그래프를 CGI로 그리는 Munin처럼 절대 경로("/munin-cgi/munin-cgi-graph/그룹/호스트/load-day.png")일 수도 있다.
                $src = rawurldecode(html_entity_decode($m[2], ENT_QUOTES | ENT_HTML5, 'UTF-8'));
                $slash = strrpos($src, '/');
                $plugin = $slash === false ? $src : substr($src, $slash + 1);
                if (!self::isSafePath($plugin) || isset($seen[$plugin])) continue;
                $seen[$plugin] = true;
                $out[] = [
                    'c' => $cat,
                    'n' => $plugin,
                    't' => self::text($m[3]),
                    's' => match ($m[1]) { 'icrit' => 'critical', 'iwarn' => 'warning', 'iunkn' => 'unknown', default => 'ok' },
                ];
            }
        }
        return $out;
    }

    /** 이 Munin이 일·주·월·년 그래프도 파일로 두지 않고 CGI로 그리는지 (graph_strategy cgi) */
    public static function graphsViaCgi(string $hostPageHtml): bool {
        return (bool)preg_match('~<img[^>]+src="[^"]*/munin-cgi-graph/[^"]*-day\.png"~s', $hostPageHtml);
    }

    private static function content(string $html): string {
        $pos = strpos($html, 'id="content"');
        return $pos === false ? $html : substr($html, $pos);
    }

    /** href 값 → 실제 경로 ("./"·"../" 제거, 엔티티·퍼센트 인코딩 해제). 위험한 경로는 빈 문자열. */
    private static function path(string $href): string {
        $p = rawurldecode(html_entity_decode($href, ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        $p = preg_replace('~^(\.{1,2}/)+~', '', $p);
        return self::isSafePath($p) ? $p : '';
    }

    /** 원격 주소에 붙여도 되는 경로인지 (상위 디렉터리 이동·제어 문자·쿼리 금지) */
    public static function isSafePath(string $p): bool {
        if ($p === '' || strlen($p) > 400 || $p[0] === '/') return false;
        if (preg_match('~[\x00-\x1f\\\\?#]~', $p)) return false;
        foreach (explode('/', $p) as $seg) {
            if ($seg === '' || $seg === '.' || $seg === '..') return false;
        }
        return true;
    }

    private static function text(string $s): string {
        return trim(preg_replace('/\s+/', ' ', html_entity_decode($s, ENT_QUOTES | ENT_HTML5, 'UTF-8')));
    }
}
