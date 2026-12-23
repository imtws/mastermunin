#!/usr/bin/env bash
# 개발 서버에서 MasterMunin과 모의 Munin을 띄우는 스크립트 (운영용 아님)
#
#   tests/dev-server.sh               화면(8082) + 모의 Munin(8083) + 5분마다 수집, Ctrl+C로 종료
#   tests/dev-server.sh collect -v    같은 환경으로 수집기 1회 실행
#   tests/dev-server.sh add ...       같은 환경으로 bin/add-server.php 실행
#
# 데이터는 프로젝트 밖 DEV_DIR(기본 ../mastermunin-dev)에 저장한다.
# 화면은 콘솔 계정(config의 console_user / console_pass)으로 로그인한다.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
DEV=${DEV_DIR:-$(dirname "$ROOT")/mastermunin-dev}
WEB_PORT=${WEB_PORT:-8082}
MOCK_PORT=${MOCK_PORT:-8083}
BIND=${BIND:-0.0.0.0}

mkdir -p "$DEV/data" "$DEV/mock"
chmod 700 "$DEV"
if [ ! -f "$DEV/secret.key" ]; then
    php "$ROOT/bin/genkey.php" "$DEV/secret.key" >/dev/null
fi

export MASTERMUNIN_DATA_DIR="$DEV/data"
export MASTERMUNIN_KEY_FILE="$DEV/secret.key"
export MOCK_DIR="$DEV/mock"

case "${1:-serve}" in
    collect)
        shift
        exec php "$ROOT/bin/collect.php" "$@"
        ;;
    add)
        shift
        exec php "$ROOT/bin/add-server.php" "$@"
        ;;
    serve)
        # 모의 Munin은 로컬에서만 연다
        PHP_CLI_SERVER_WORKERS=4 php -S "127.0.0.1:$MOCK_PORT" "$ROOT/tests/mock-munin/router.php" >"$DEV/mock.log" 2>&1 &
        PIDS="$!"
        # 그래프 이미지를 한 화면에 여러 장 받으므로 워커를 넉넉히 둔다
        PHP_CLI_SERVER_WORKERS=12 php -S "$BIND:$WEB_PORT" -t "$ROOT" "$ROOT/tests/router.php" >"$DEV/web.log" 2>&1 &
        PIDS="$PIDS $!"
        # 운영의 cron 대신 5분마다 수집한다 (Munin이 화면을 다시 만든 뒤인 2, 7, 12분…)
        ( while true; do
              php "$ROOT/bin/collect.php" -v >>"$DEV/collect.log" 2>&1 || true
              sleep $(( 300 - ($(date +%s) - 120) % 300 ))
          done ) &
        PIDS="$PIDS $!"
        stop() { for p in $PIDS; do pkill -TERM -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; done; }
        trap stop EXIT
        trap 'exit 0' INT TERM
        echo "MasterMunin http://<이 서버 IP>:$WEB_PORT/   모의 Munin http://127.0.0.1:$MOCK_PORT/munin/ (mock / mockpass)"
        wait
        ;;
    *)
        sed -n '2,9p' "$0"
        exit 1
        ;;
esac
