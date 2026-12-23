#!/usr/bin/env bash
# 모의 Munin용 가짜 데이터(datafile + RRD + problems)를 만든다. rrdtool이 있어야 한다.
#   tests/mock-munin/make-data.sh [대상 디렉터리]   (기본: ../mastermunin-dev/mock/var-lib-munin)
#
# 환경변수 (모두 선택):
#   HOSTS     "그룹/호스트 ..."                기본: demo 그룹 4대
#   STALE     값이 6시간 전에 끊긴 호스트 목록   예: "db01.blog"
#   PROBLEMS  "수준:그룹/호스트:플러그인 ..."     예: "critical:shop/db01.shop:df warning:shop/web01.shop:load"
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
M=${1:-$(dirname "$ROOT")/mastermunin-dev/mock/var-lib-munin}
HOSTS=${HOSTS:-"demo/web01.demo demo/web02.demo demo/was01.demo demo/db01.demo"}
STALE=${STALE:-}
PROBLEMS=${PROBLEMS:-"warning:$(echo $HOSTS | cut -d' ' -f1):load"}
mkdir -p "$M"; cd "$M"
now=$(date +%s); now=$((now - now % 300)); st=$((now - 40*86400))
RRA="RRA:AVERAGE:0.5:1:576 RRA:AVERAGE:0.5:6:432 RRA:AVERAGE:0.5:24:540 RRA:MAX:0.5:1:576 RRA:MAX:0.5:6:432 RRA:MIN:0.5:1:576"
echo "version 2.0.65" > datafile
: > problems
for p in $PROBLEMS; do echo "$p" | tr ':' ' ' >> problems; done

GAUGES="load-load memory-apps memory-cached memory-free df-_dev_sda1 df-_dev_sdb1"
DERIVES="cpu-user cpu-system cpu-iowait if_eth0-up if_eth0-down"
k=1
for gh in $HOSTS; do
    g=${gh%%/*}; h=${gh#*/}
    mkdir -p "$g"
    rm -f "$g/$h"-*.rrd
    for f in $GAUGES; do rrdtool create "$g/$h-$f-g.rrd" --start $st --step 300 DS:42:GAUGE:600:U:U $RRA; done
    for f in $DERIVES; do rrdtool create "$g/$h-$f-d.rrd" --start $st --step 300 DS:42:DERIVE:600:0:U $RRA; done
    end=$now
    case " $STALE " in *" $h "*) end=$((now - 6*3600));; esac
    php -r '
        [$g, $h, $end, $st, $k] = [$argv[1], $argv[2], (int)$argv[3], (int)$argv[4], (float)$argv[5]];
        mt_srand(crc32($h));
        $mem = 8 * 1024 ** 3; $apps = 0.25 + mt_rand(0, 30) / 100; $root = 30 + mt_rand(0, 40); $data = 20 + mt_rand(0, 50);
        $c = ["cpu-user-d" => 0, "cpu-system-d" => 0, "cpu-iowait-d" => 0, "if_eth0-up-d" => 0, "if_eth0-down-d" => 0]; $rows = [];
        for ($t = $st + 300; $t <= $end; $t += 300) {
            $day = 1 + sin(($t % 86400) / 86400 * 2 * M_PI - 1.5);          // 하루 주기
            $age = ($t - $st) / (40 * 86400);                               // 0→1, 디스크가 조금씩 찬다
            $rows["load-load-g"][] = "$t:" . round($k * (0.3 + $day) + mt_rand(0, 30) / 100, 2);
            $a = $mem * ($apps + 0.08 * $day + mt_rand(0, 20) / 1000);
            $ca = $mem * (0.25 + 0.05 * sin($t / 40000));
            $rows["memory-apps-g"][] = "$t:" . (int)$a;
            $rows["memory-cached-g"][] = "$t:" . (int)$ca;
            $rows["memory-free-g"][] = "$t:" . (int)max(0, $mem - $a - $ca);
            $rows["df-_dev_sda1-g"][] = "$t:" . round($root + 8 * $age + mt_rand(0, 10) / 100, 2);
            $rows["df-_dev_sdb1-g"][] = "$t:" . round($data + 25 * $age * min(2, $k) + mt_rand(0, 10) / 100, 2);
            // CPU는 1초에 100틱. 한 코어 기준 %로 보이게 틱을 쌓는다.
            $c["cpu-user-d"] += (int)(300 * min(90, $k * (4 + 14 * $day) + mt_rand(0, 4)));
            $c["cpu-system-d"] += (int)(300 * min(30, $k * (2 + 3 * $day) + mt_rand(0, 2)));
            $c["cpu-iowait-d"] += (int)(300 * (mt_rand(0, 100) < 4 ? mt_rand(5, 25) : mt_rand(0, 2)));
            $c["if_eth0-up-d"] += (int)(300 * $k * (20000 + 90000 * $day + mt_rand(0, 20000)));
            $c["if_eth0-down-d"] += (int)(300 * $k * (60000 + 250000 * $day + mt_rand(0, 50000)));
            foreach ($c as $f => $v) $rows[$f][] = "$t:$v";
        }
        foreach ($rows as $f => $vals) foreach (array_chunk($vals, 500) as $ch) exec("rrdtool update " . escapeshellarg("$g/$h-$f.rrd") . " " . implode(" ", $ch));
    ' "$g" "$h" "$end" "$st" "$k"
    cat >> datafile <<EOT
$g;$h:load.graph_title Load average
$g;$h:load.graph_vlabel load
$g;$h:load.graph_category system
$g;$h:load.load.label load
$g;$h:cpu.graph_title CPU usage
$g;$h:cpu.graph_order user system iowait
$g;$h:cpu.graph_vlabel %
$g;$h:cpu.graph_category system
$g;$h:cpu.user.label user
$g;$h:cpu.user.type DERIVE
$g;$h:cpu.system.label system
$g;$h:cpu.system.type DERIVE
$g;$h:cpu.iowait.label iowait
$g;$h:cpu.iowait.type DERIVE
$g;$h:memory.graph_title Memory usage
$g;$h:memory.graph_order apps cached free
$g;$h:memory.graph_vlabel Bytes
$g;$h:memory.graph_category system
$g;$h:memory.apps.label apps
$g;$h:memory.cached.label cache
$g;$h:memory.free.label unused
$g;$h:df.graph_title Disk usage in percent
$g;$h:df.graph_vlabel %
$g;$h:df.graph_category disk
$g;$h:df._dev_sda1.label /
$g;$h:df._dev_sda1.warning 92
$g;$h:df._dev_sda1.critical 98
$g;$h:df._dev_sdb1.label /data
$g;$h:df._dev_sdb1.warning 92
$g;$h:df._dev_sdb1.critical 98
$g;$h:if_eth0.graph_title eth0 traffic
$g;$h:if_eth0.graph_order down up
$g;$h:if_eth0.graph_vlabel bits in (-) / out (+) per \${graph_period}
$g;$h:if_eth0.graph_category network
$g;$h:if_eth0.down.label received
$g;$h:if_eth0.down.type DERIVE
$g;$h:if_eth0.down.graph no
$g;$h:if_eth0.down.cdef down,8,*
$g;$h:if_eth0.up.label bps
$g;$h:if_eth0.up.type DERIVE
$g;$h:if_eth0.up.negative down
$g;$h:if_eth0.up.cdef up,8,*
EOT
    k=$(php -r "echo round(0.6 + fmod($k * 1.6, 2.2), 2);")
done
echo "만들었습니다: $M ($(ls */*.rrd | wc -l)개 RRD)"
