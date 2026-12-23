#!/usr/bin/perl
# =============================================================================
# mastermunin-export.cgi : Munin 서버의 RRD 값을 JSON으로 내주는 CGI (MasterMunin "겹쳐 보기"용)
#
# 설치 (Munin 서버에서, root):
#   1) 이 파일을 웹 서버의 CGI 디렉터리에 올린다.
#        CentOS/Rocky:  /var/www/cgi-bin/mastermunin-export.cgi
#        Debian/Ubuntu: /usr/lib/cgi-bin/mastermunin-export.cgi
#   2) 아래 $KEY 를 추측하기 어려운 값으로 바꾼다.  예) openssl rand -hex 24
#   3) chmod 755 mastermunin-export.cgi
#   4) MasterMunin "Munin 서버 관리"에서 그 서버의 export 주소와 키를 넣고 연결 테스트를 누른다.
#        export 주소 예) http://서버주소:포트/cgi-bin/mastermunin-export.cgi
#
# 필요한 것: perl, RRDs 모듈 (Munin이 쓰므로 이미 깔려 있다), /var/lib/munin 읽기 권한.
# 읽기만 하며 Munin 설정이나 데이터는 바꾸지 않는다.
# =============================================================================
use strict;
use warnings;

my $KEY   = 'CHANGE_ME';          # MasterMunin에 넣을 키. 바꾸지 않으면 동작하지 않는다.
my $DBDIR = '/var/lib/munin';     # munin.conf의 dbdir
my $VERSION = '1';

my %q = parse_params();
my $action = defined $q{action} ? $q{action} : 'ping';

fail(503, 'export 키를 설정하지 않았습니다 (스크립트의 $KEY)') if $KEY eq 'CHANGE_ME' || length($KEY) < 8;
fail(403, '키가 맞지 않습니다') unless defined $q{key} && $q{key} eq $KEY;

if ($action eq 'ping') {
    my $munin = '';
    if (open(my $fh, '<', "$DBDIR/datafile")) {
        my $first = <$fh>;
        close($fh);
        $munin = $1 if defined $first && $first =~ /^version\s+(\S+)/;
    } else {
        fail(500, "datafile을 읽을 수 없습니다: $DBDIR/datafile ($!)");
    }
    my $rrds = eval { require RRDs; $RRDs::VERSION } || '';
    fail(500, 'perl RRDs 모듈이 없습니다') if $rrds eq '';
    respond('{"ok":true,"export":' . js($VERSION) . ',"munin":' . js($munin) . ',"rrds":' . js("$rrds") . '}');
}
elsif ($action eq 'fetch') {
    require RRDs;
    my $plugin = defined $q{plugin} ? $q{plugin} : '';
    my @hosts = grep { length } split(/\n/, defined $q{hosts} ? $q{hosts} : '');
    my $end = defined $q{end} && $q{end} =~ /^\d+$/ ? $q{end} : time();
    my $start = defined $q{start} && $q{start} =~ /^\d+$/ ? $q{start} : $end - 86400;
    my $cf = defined $q{cf} && $q{cf} =~ /^(AVERAGE|MAX|MIN)$/ ? $q{cf} : 'AVERAGE';    # 통계: 평균·최대·최소
    fail(400, 'plugin이 올바르지 않습니다') unless $plugin =~ /^[A-Za-z0-9_][A-Za-z0-9_.\-]*$/ && $plugin !~ /\.\./;
    fail(400, '기간이 올바르지 않습니다') unless $start < $end;
    fail(400, 'hosts가 없습니다') unless @hosts;
    fail(400, '호스트가 너무 많습니다 (최대 60)') if @hosts > 60;
    for my $h (@hosts) {
        fail(400, "호스트 경로가 올바르지 않습니다: $h") if $h =~ m{(^|/)\.\.?(/|$)} || $h =~ m{^/} || $h =~ /[\x00-\x1f\;]/;
    }

    # datafile에서 "그룹;호스트:플러그인." 으로 시작하는 줄만 모은다
    my %want;    # datafile 접두어 => 호스트 경로
    for my $h (@hosts) {
        (my $k = $h) =~ s{/}{;}g;
        $want{"$k:$plugin."} = $h;
    }
    my %meta;    # 호스트 경로 => { graph => {attr=>val}, fields => {name=>{attr=>val}}, order => [name..] }
    open(my $fh, '<', "$DBDIR/datafile") or fail(500, "datafile을 읽을 수 없습니다 ($!)");
    while (my $line = <$fh>) {
        my $colon = index($line, ':');
        next if $colon < 0;
        my $dot = index($line, '.', $colon + 1 + length($plugin));
        next if $dot < 0;
        my $prefix = substr($line, 0, $dot + 1);
        my $h = $want{$prefix};
        next unless defined $h;
        chomp(my $rest = substr($line, $dot + 1));
        my ($name, $val) = split(/ /, $rest, 2);
        $val = '' unless defined $val;
        my $m = ($meta{$h} ||= { graph => {}, fields => {}, order => [] });
        if ($name =~ /^([^.]+)\.([^.]+)$/) {
            push @{ $m->{order} }, $1 unless $m->{fields}{$1};
            $m->{fields}{$1}{$2} = $val;
        } elsif ($name !~ /\./) {
            $m->{graph}{$name} = $val;
        }
        # 점이 둘 이상이면 하위 그래프(multigraph)의 값이므로 건너뛴다
    }
    close($fh);

    my @series;
    for my $h (@hosts) {
        my $m = $meta{$h};
        unless ($m && @{ $m->{order} }) {
            push @series, '{"host":' . js($h) . ',"error":"이 호스트에 해당 플러그인이 없습니다","fields":[]}';
            next;
        }
        my @order = @{ $m->{order} };
        if (defined $m->{graph}{graph_order}) {
            my %pos; my $i = 0;
            for my $o (split(/\s+/, $m->{graph}{graph_order})) { $o =~ s/=.*//; $pos{$o} = $i++ unless exists $pos{$o}; }
            @order = sort { (exists $pos{$a} ? $pos{$a} : 9999) <=> (exists $pos{$b} ? $pos{$b} : 9999) } @order;
        }
        my @fields;
        for my $f (@order) {
            my $a = $m->{fields}{$f};
            next unless defined $a->{label};    # label이 없으면 데이터 필드가 아니다
            my $file = rrd_file($h, $plugin, $f);
            next unless defined $file;
            my ($fs, $step, $names, $data) = RRDs::fetch($file, $cf, '--start', $start, '--end', $end);
            next if RRDs::error() || !defined $data;
            my @vals = map { defined $_->[0] ? sprintf('%.6g', $_->[0]) : 'null' } @$data;
            s/^(-?)(inf|nan).*$/null/i for @vals;
            push @fields, '{"name":' . js($f) . ',"label":' . js($a->{label})
                . ',"type":' . js(defined $a->{type} ? $a->{type} : 'GAUGE')
                . ',"draw":' . js(defined $a->{draw} ? $a->{draw} : '')
                . ',"cdef":' . js(defined $a->{cdef} ? $a->{cdef} : '')
                . ',"negative":' . js(defined $a->{negative} ? $a->{negative} : '')
                . ',"graph":' . js(defined $a->{graph} ? $a->{graph} : 'yes')
                . ',"start":' . ($fs + $step) . ',"step":' . $step
                . ',"values":[' . join(',', @vals) . ']}';
        }
        my $g = $m->{graph};
        push @series, '{"host":' . js($h)
            . ',"title":' . js(defined $g->{graph_title} ? $g->{graph_title} : $plugin)
            . ',"vlabel":' . js(defined $g->{graph_vlabel} ? $g->{graph_vlabel} : '')
            . ',"period":' . js(defined $g->{graph_period} ? $g->{graph_period} : 'second')
            . ',"fields":[' . join(',', @fields) . ']}';
    }
    respond('{"ok":true,"start":' . $start . ',"end":' . $end . ',"series":[' . join(',', @series) . ']}');
}
else {
    fail(400, '알 수 없는 action입니다');
}

# 호스트 경로 "그룹/호스트" + 플러그인 + 필드 → RRD 파일.
# Munin 2.0: <dbdir>/<첫 그룹>/<나머지 경로를 -로 이은 것>-<플러그인>-<필드>-<g|d|c|a>.rrd
sub rrd_file {
    my ($host, $plugin, $field) = @_;
    my @parts = split(m{/}, $host);
    return undef if @parts < 2;
    (my $p = $plugin) =~ s/\./-/g;
    my $first = shift @parts;
    my @bases = ("$DBDIR/$first/" . join('-', @parts) . "-$p-$field");
    push @bases, "$DBDIR/$first/" . join('/', @parts) . "-$p-$field" if @parts > 1;
    for my $base (@bases) {
        for my $t (qw(g d c a)) {
            return "$base-$t.rrd" if -f "$base-$t.rrd";
        }
    }
    return undef;
}

sub parse_params {
    my $raw = defined $ENV{QUERY_STRING} ? $ENV{QUERY_STRING} : '';
    if ((defined $ENV{REQUEST_METHOD} ? $ENV{REQUEST_METHOD} : '') eq 'POST') {
        my $len = defined $ENV{CONTENT_LENGTH} ? int($ENV{CONTENT_LENGTH}) : 0;
        $len = 1048576 if $len > 1048576;
        my $body = '';
        read(STDIN, $body, $len) if $len > 0;
        $raw .= '&' . $body;
    }
    my %p;
    for my $pair (split(/&/, $raw)) {
        my ($k, $v) = split(/=/, $pair, 2);
        next unless defined $k && length $k;
        $v = '' unless defined $v;
        for ($k, $v) { tr/+/ /; s/%([0-9A-Fa-f]{2})/chr(hex($1))/ge; }
        $p{$k} = $v;
    }
    return %p;
}

# JSON 문자열 (datafile은 UTF-8 바이트이므로 그대로 내보내고 제어 문자만 이스케이프한다)
sub js {
    my ($s) = @_;
    $s = '' unless defined $s;
    $s =~ s/([\\"])/\\$1/g;
    $s =~ s/([\x00-\x1f])/sprintf('\\u%04x', ord($1))/ge;
    return '"' . $s . '"';
}

sub respond {
    my ($json, $status) = @_;
    my $body = $json . "\n";
    my $enc = '';
    # 큰 응답은 gzip으로 보낸다 (숫자 JSON은 1/8 안팎으로 준다). 받는 쪽이 원하고 모듈이 있을 때만 한다.
    if (length($body) > 4096 && ($ENV{HTTP_ACCEPT_ENCODING} || '') =~ /\bgzip\b/i && eval { require IO::Compress::Gzip; 1 }) {
        my $gz;
        if (IO::Compress::Gzip::gzip(\$body => \$gz, -Level => 5) && defined $gz) {
            $body = $gz;
            $enc = "Content-Encoding: gzip\r\nVary: Accept-Encoding\r\n";
        }
    }
    binmode(STDOUT);
    # 모듈이 없는 서버(RHEL 계열 최소 설치 등)는 gzip 명령으로 흘려 보낸다. 그것도 없으면 그대로 보낸다.
    if (!$enc && length($body) > 4096 && ($ENV{HTTP_ACCEPT_ENCODING} || '') =~ /\bgzip\b/i) {
        my ($bin) = grep { -x $_ } '/usr/bin/gzip', '/bin/gzip';
        if ($bin) {
            local $| = 1;
            print "Status: $status\r\n" if $status;
            print "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nContent-Encoding: gzip\r\nVary: Accept-Encoding\r\n\r\n";
            if (open(my $g, '|-', $bin, '-5c')) {
                binmode($g);
                print $g $body;
                close($g);
                exit 0;
            }
            # 머리글은 이미 나갔으므로 여기까지 오면 빈 응답이 된다 (받는 쪽은 오류로 처리한다)
            exit 0;
        }
    }
    print "Status: $status\r\n" if $status;
    print "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\n", $enc, "Content-Length: ", length($body), "\r\n\r\n", $body;
    exit 0;
}

sub fail {
    my ($status, $msg) = @_;
    respond('{"ok":false,"error":' . js($msg) . '}', $status);
}
