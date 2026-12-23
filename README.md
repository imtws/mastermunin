# MasterMunin

**여러 대의 Munin 서버를 한 화면에서 조회하는 웹 콘솔** (PHP 8.2, Vanilla JS)

고객사나 사업장마다 Munin이 따로 있으면 그래프를 볼 때마다 Munin 화면을 하나씩 열어야 합니다.
MasterMunin은 원격 Munin 서버들의 호스트·지표 목록을 모아 두고, 지표와 호스트를 골라 원하는 기간의 그래프를 한 화면에서 보게 합니다.

관제(알람) 도구가 아니라 **데이터를 조회하는 도구**입니다. 쓰는 방식은 CloudWatch·Cloud Insight와 비슷합니다.
지표를 고르고, 호스트를 고르고, 기간을 정해 그래프를 보고, 자주 보는 그래프는 대시보드에 모아 둡니다.
화면 구성과 테마는 [MasterNagios](https://github.com/imtws/masternagios)와 같습니다.

> 프로토타입입니다. 로그인은 HTTP Basic 한 계정이며, SSO는 아직 붙이지 않았습니다.

![현황](docs/images/status.png)

> 화면은 모두 가상의 데모 서버(`shop`, `blog`, `game`, `portal`, `lab` 그룹)로 찍었습니다. 값도 만들어 낸 것입니다.

### 둘러보기

![지표 탐색에서 대시보드까지](docs/images/explore.gif)

지표 탐색에서 지표(CPU)와 서버 세 대를 고르면 바로 그래프가 나옵니다. 한 그래프에 겹쳐 보고, 차트를 끌어 그 구간만 확대한 뒤, "대시보드에 추가"로 모아 둡니다.

![그룹별 조회와 상세 조회](docs/images/browse.gif)

현황에서 모니터링 서버를 눌러 그룹별 조회로 들어가고, 그룹과 분류(disk)를 골라 서버별 그래프를 나란히 봅니다. 그래프를 누르면 상세 조회가 열리고, 그 창에서만 쓰는 기간을 따로 고릅니다.

<table>
<tr>
<td width="50%"><b>현황</b><br>모니터링 서버별 통신 상태와 그래프 비정상·임계치 초과 서버 수를 봅니다.<br><img src="docs/images/status.png"></td>
<td width="50%"><b>서버 목록</b><br>모니터링 서버·상태·이름으로 걸러 보고, 서버를 누르면 그래프 화면으로 갑니다.<br><img src="docs/images/hosts.png"></td>
</tr>
<tr>
<td><b>그룹별 조회</b><br>모니터링 서버 → 그룹 → 서버를 따라 내려가며 지표별·서버별로 나란히 봅니다.<br><img src="docs/images/browse.png"></td>
<td><b>지표 탐색</b><br>지표 하나와 여러 서버를 골라 한 그래프에 겹쳐 봅니다.<br><img src="docs/images/explore.png"></td>
</tr>
<tr>
<td><b>대시보드</b><br>자주 보는 그래프를 모아 두고, 끌어서 순서와 폭을 바꿉니다.<br><img src="docs/images/dashboard.png"></td>
<td><b>상세 조회</b><br>그래프를 누르면 큰 창에서 보고, 기간과 값을 따로 고릅니다.<br><img src="docs/images/detail.png"></td>
</tr>
<tr>
<td><b>임계치 초과</b><br>Munin이 임계치를 넘었다고 표시한 그래프를 모아 봅니다.<br><img src="docs/images/problems.png"></td>
<td><b>Munin 서버 관리</b><br>원격 Munin을 등록하고, CGI 파일을 내려받아 배포하는 방법을 안내합니다.<br><img src="docs/images/servers.png"></td>
</tr>
<tr>
<td><b>다크 모드</b><br><img src="docs/images/dashboard-dark.png"></td>
<td></td>
</tr>
</table>

## 무엇을 할 수 있나

| | |
|---|---|
| **현황** (첫 화면) | 모니터링 서버마다 통신이 되는지, Munin 갱신이 멈췄는지, 그래프 비정상(데이터 미수신·그래프 미생성) 서버가 몇 대인지 봅니다 (export가 있는 서버만 확인). 숫자를 누르면 서버 목록으로 갑니다. |
| **서버 목록** | 모니터링 서버·상태(그래프 비정상, 임계치 초과, CGI 미적용)·이름으로 걸러 표로 보고, 서버를 누르면 그 서버의 그래프 화면으로 갑니다. |
| **그룹별 조회** | Munin 첫 화면처럼 모니터링 서버 → 그룹 → 서버를 따라 내려가며 봅니다. 그룹을 고르면 그 그룹 서버들의 그래프를 지표별·서버별로 나란히 보고, 서버를 고르면 그 서버의 그래프 전체를 봅니다. |
| **지표 탐색** | 지표(Munin 플러그인) 하나와 여러 서버를 고르면 바로 그래프가 나옵니다. 한 그래프에 겹치거나 서버별로 나란히 놓고, 겹쳐 볼 때는 값(예: 디스크 C·D)을 여러 개 같이 켭니다. 차트를 끌어 구간을 확대합니다. |
| **대시보드** | 지표 탐색에서 만든 그래프를 모아 둡니다. 여러 개 만들 수 있고, 그래프를 끌어 순서를 바꾸고 폭을 바꿉니다. 값을 받을 수 있는 서버(export)는 나란히 보기도 직접 그린 차트로 나옵니다. |
| **크게 보기** | 그래프를 누르면 큰 창에서 봅니다. 그 창에서만 쓰는 기간(최근 1시간~1년, 직접 지정, 끌어서 확대)을 따로 고릅니다. |
| **조회 기간** | 그래프를 보는 화면의 도구 줄에서 최근 1시간~1년이나 직접 지정한 기간을 고르면 그 화면의 모든 그래프에 적용됩니다. 자동 새로고침도 됩니다. |
| **통계** | 겹쳐 보기에서 평균·최대·최소를 고릅니다. |
| **임계치 초과** | Munin이 임계치를 넘었다고 표시한 그래프를 모아 봅니다 (보조 기능). |
| **Munin 서버 관리** | 원격 Munin을 등록하고 연결 테스트를 합니다. 수집 상태와 원격 Munin이 화면 갱신을 멈춘 것도 여기서 봅니다. |

## 동작 방식

Munin 2.0에는 JSON API가 없습니다. 그래서 기능마다 방법이 다릅니다.

| 기능 | 방법 | 원격 서버에 필요한 것 |
|---|---|---|
| 지표·호스트 목록, 서버별로 나란히, 호스트 그래프 | Munin이 만들어 둔 HTML과 PNG를 그대로 읽습니다 | 없음 (Munin 주소와 계정만) |
| 일·주·월·년이 아닌 기간 (최근 3시간, 직접 지정 등) | `munin-cgi-graph`에 그 기간을 그리게 합니다 | `munin-cgi-graph`가 동작할 것 |
| 한 그래프에 겹쳐 보기, 평균·최대·최소 | RRD 값을 JSON으로 받아 화면에서 직접 그립니다 | export 스크립트 파일 하나 (아래) |

export 스크립트를 올리지 않은 서버의 그래프는 Munin이 그린 PNG를 서버별로 나란히 보여 줍니다.
`munin-cgi-graph`가 안 되는 서버는 고른 기간에 가장 가까운 일·주·월·년 그래프를 보여 줍니다.

```
원격 Munin ── index.html, problems.html, 호스트 페이지 ──▶ bin/collect.php (5분마다) ──▶ data/snap/*.json ──▶ 화면
원격 Munin ── *.png, munin-cgi-graph ────────────────────▶ api.php?action=graph (요청할 때, 짧게 캐시) ─▶ 화면
원격 Munin ── mastermunin-export.cgi (RRD → JSON) ───────▶ api.php?action=series (요청할 때) ───────────▶ 화면
```

RRD는 원격 Munin에 그대로 두고, 볼 때마다 가져옵니다. 중앙에는 목록과 대시보드 구성만 저장합니다.
수집기는 서버당 요청 2건(첫 화면, problems.html)을 매번 보내고, 호스트별 지표 목록은 6시간마다 다시 읽습니다.
Munin 2.0.25 ~ 2.0.76에서 확인했습니다.

## CGI 배포 방법

자체 그래프·겹쳐 보기·기간 확대를 쓰려면 Munin 서버에 CGI 파일 하나를 올립니다. 올리지 않은 서버는 "CGI 미적용"으로 표시됩니다.
읽기만 하며 Munin 설정이나 데이터는 바꾸지 않습니다. 같은 안내와 실패할 때의 점검 방법이 콘솔 "Munin 서버 관리" 화면 아래에도 있습니다.

1. 콘솔 "Munin 서버 관리"의 "CGI 파일 내려받기"로 `mastermunin-export.cgi`를 받습니다
   (저장소의 [tools/remote-export/mastermunin-export.cgi](tools/remote-export/mastermunin-export.cgi)와 같은 파일).
2. Munin 서버의 CGI 디렉터리에 올립니다. CentOS·Rocky는 `/var/www/cgi-bin/`, Debian·Ubuntu는 `/usr/lib/cgi-bin/`.
3. Munin 서버에서 root로 실행합니다. 키를 새로 만들어 파일에 넣고 마지막 줄에 보여 줍니다.
   ```
   cd /var/www/cgi-bin
   KEY=$(openssl rand -hex 24)
   sed -i -e 's/\r$//' -e "s/^my \$KEY *= *'[^']*'/my \$KEY   = '$KEY'/" mastermunin-export.cgi
   chown root:root mastermunin-export.cgi; chmod 755 mastermunin-export.cgi
   perl -c mastermunin-export.cgi && echo "키: $KEY"
   ```
4. 콘솔 "Munin 서버 관리"에서 그 서버의 "수정"을 눌러 export 주소
   (`http://서버주소:포트/cgi-bin/mastermunin-export.cgi`)와 키를 넣고 "연결 테스트"를 누른 뒤 저장합니다.

필요한 것은 perl과 RRDs 모듈로, Munin이 쓰기 때문에 이미 설치되어 있습니다.
`munin.conf`의 `dbdir`이 `/var/lib/munin`이 아니면 스크립트의 `$DBDIR`도 바꿉니다.
SELinux를 쓰는 서버에서 `datafile을 읽을 수 없습니다`가 나오면 CGI가 `/var/lib/munin`을 읽도록 허용해야 합니다.

> 이 스크립트는 가짜 RRD로 만든 모의 Munin에서만 시험했습니다. 실제 Munin 서버에 처음 올릴 때는 4번 확인을 꼭 해 보세요.

## 설치

필요한 것: PHP 8.2 이상 (curl, sodium 확장), 웹 서버.

```bash
# 1. 암호화 키 (원격 Munin 비밀번호를 암호화해 저장한다)
php bin/genkey.php                      # /etc/mastermunin/secret.key
chown apache:apache /etc/mastermunin/secret.key

# 2. 데이터 디렉터리를 웹 프로세스 계정에 준다
chown -R apache:apache data

# 3. 서버 등록 (화면의 "Munin 서버 관리"에서 해도 된다)
sudo -u apache php bin/add-server.php --user=계정 --pass=비밀번호 http://서버1/munin http://서버2:8001/munin

# 4. 수집기를 5분마다 돌린다
echo '2-59/5 * * * * apache php /var/www/mastermunin/bin/collect.php' > /etc/cron.d/mastermunin
```

웹 서버 설정은 [deploy/httpd/mastermunin.conf](deploy/httpd/mastermunin.conf)를 참고합니다.
`index.php`, `api.php`, `assets/`만 열고 나머지는 막습니다.

### 설정

기본값은 [app/Core/AppConfig.php](app/Core/AppConfig.php)에 있습니다. 바꿀 값만 프로젝트 루트의 `config.local.php`에 적습니다 (git 제외).

```php
<?php
return [
    'console_user' => 'muninadmin',     // 콘솔 로그인 계정
    'console_pass' => '바꿀 비밀번호',
    'request_timeout' => 15,
];
```

콘솔 로그인 기본값은 `muninadmin` / `muninadmin`입니다. **외부에서 접속할 수 있는 곳에 올릴 때는 반드시 바꾸고 HTTPS로 엽니다.**

## 개발 서버

```bash
tests/mock-munin/make-data.sh     # 모의 Munin용 가짜 RRD 만들기 (rrdtool 필요)
tests/dev-server.sh               # 화면 :8082, 모의 Munin 127.0.0.1:8083, 5분마다 수집
tests/dev-server.sh add --user=mock --pass=mockpass http://127.0.0.1:8083/munin
tests/dev-server.sh collect -v    # 지금 한 번 수집
```

데이터는 저장소 밖 `../mastermunin-dev`에 둡니다. 모의 Munin은 export 스크립트도 그대로 실행하므로
(주소 `http://127.0.0.1:8083/cgi-bin/mastermunin-export.cgi`, 키 `testkey-12345`) 겹쳐 보기까지 시험할 수 있습니다.
systemd로 띄워 둘 때는 [tests/systemd/mastermunin-dev.service](tests/systemd/mastermunin-dev.service)를 씁니다.

## 구조

```
index.php, api.php           화면과 API 진입점
app/Core/                    설정, 로그인, 암호화, 파일 쓰기
app/Models/                  MuninClient(HTTP), MuninHtmlParser(HTML 읽기), Collector(수집),
                             Catalog(화면용 데이터), InstanceRepository(서버 목록), DashboardStore(대시보드)
app/Controllers/             ApiController
assets/js/app.js             화면, assets/js/chart.js 겹쳐 보기 그래프
bin/                         collect.php(수집기), add-server.php, genkey.php
tools/remote-export/         원격 Munin에 올리는 export 스크립트 (Perl CGI)
tests/                       개발 서버, 모의 Munin
```

## 알려진 한계

- 겹쳐 보기는 색으로 구분할 수 있는 8대까지 그립니다. 그보다 많으면 서버별로 나란히 봅니다.
- 여러 호스트의 합계·평균 같은 계산식은 아직 없습니다.
- 겹쳐 보기 값은 Munin 그래프와 같은 단위가 되도록 `graph_period`와 단순한 `cdef`(곱하기·나누기)만 반영합니다.
- 하위 그래프가 있는 플러그인(diskstats 등)은 묶음 그래프만 보여 줍니다.
- 대시보드는 로그인한 모두가 같이 씁니다 (사용자별 구분은 SSO 연동 뒤).

## 문서 이미지 다시 만들기

README의 스크린샷과 GIF는 가짜 Munin 세 대로 만든 데모 환경에서 찍습니다. rrdtool, puppeteer-core, Chrome, `gifenc`·`pngjs`(npm)가 필요합니다.
데모 데이터는 `DEMO_DIR`(기본 `/tmp/mastermunin-demo`)에 만들고, puppeteer-core와 Chrome 위치는 `PUPPETEER_CORE`, `CHROME_PATH` 환경변수로 줍니다.

```bash
bash docs/demo-env.sh up              # 모의 Munin 8093~8095 + 콘솔 8092 (로그인 없음)
node docs/record-demo.js docs/images/ # GIF 2개와 스크린샷을 다시 찍는다
bash docs/demo-env.sh down
```

모의 Munin의 서버 구성은 `tests/mock-munin/make-data.sh`의 `HOSTS`, `STALE`, `PROBLEMS` 환경변수로 정합니다.
