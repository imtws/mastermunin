#!/bin/bash
# 문서용 데모 환경: 모의 Munin 3대(8093~8095) + 콘솔(8092, 로그인 없음). 실제 서버 정보는 쓰지 않는다.
#   demo.sh up | down
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
D=${DEMO_DIR:-/tmp/mastermunin-demo}
case "${1:-up}" in
down)
    [ -f $D/pids ] && kill $(cat $D/pids) 2>/dev/null
    pkill -f "php -S 127.0.0.1:809[2345]" 2>/dev/null
    rm -f $D/pids; echo stopped; exit 0;;
esac
rm -rf $D; mkdir -p $D/data $D/a $D/b $D/c
cd $ROOT
HOSTS="shop/web01.shop shop/web02.shop shop/web03.shop shop/was01.shop shop/was02.shop shop/db01.shop blog/web01.blog blog/db01.blog" \
  STALE="db01.blog" PROBLEMS="critical:shop/db01.shop:df warning:shop/was02.shop:load warning:blog/db01.blog:df" \
  tests/mock-munin/make-data.sh $D/a/var-lib-munin
HOSTS="game/api01.game game/api02.game game/api03.game game/cache01.game game/db01.game portal/web01.portal portal/web02.portal" \
  PROBLEMS="warning:game/db01.game:cpu" tests/mock-munin/make-data.sh $D/b/var-lib-munin
HOSTS="lab/dev01.lab lab/dev02.lab lab/build01.lab" PROBLEMS="" tests/mock-munin/make-data.sh $D/c/var-lib-munin
: > $D/pids
for x in a:8093 b:8094 c:8095; do
  MOCK_DIR=$D/${x%%:*} PHP_CLI_SERVER_WORKERS=4 setsid php -S 127.0.0.1:${x##*:} $ROOT/tests/mock-munin/router.php >$D/mock-${x%%:*}.log 2>&1 &
  echo $! >> $D/pids
done
php bin/genkey.php $D/secret.key >/dev/null
export MASTERMUNIN_DATA_DIR=$D/data MASTERMUNIN_KEY_FILE=$D/secret.key MASTERMUNIN_CONSOLE_USER= MASTERMUNIN_CONSOLE_PASS=
PHP_CLI_SERVER_WORKERS=12 setsid php -S 127.0.0.1:8092 -t $ROOT $ROOT/tests/router.php >$D/web.log 2>&1 &
echo $! >> $D/pids
sleep 1.5
save() { # 이름 짧은이름 색 포트 export여부
  local ex="" key=""
  [ "$5" = 1 ] && ex="http://127.0.0.1:$4/cgi-bin/mastermunin-export.cgi" && key="testkey-12345"
  curl -s -H 'X-Requested-With: MasterMunin' -H 'Content-Type: application/json' \
    -d "{\"name\":\"$1\",\"short_name\":\"$2\",\"color\":\"$3\",\"base_url\":\"http://127.0.0.1:$4/munin\",\"username\":\"mock\",\"password\":\"mockpass\",\"export_url\":\"$ex\",\"export_key\":\"$key\",\"enabled\":true}" \
    "http://127.0.0.1:8092/api.php?action=instance_save" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('message'), (d.get('server') or {}).get('instance_id'), (d.get('collect') or {}).get('hosts'))"
}
save "운영 Munin A" "운영 A" "#3182f6" 8093 1
save "운영 Munin B" "운영 B" "#0ca678" 8094 1
save "개발 Munin" "개발" "#f08c00" 8095 0
php bin/collect.php --force-plugins -v 2>&1 | tail -4
