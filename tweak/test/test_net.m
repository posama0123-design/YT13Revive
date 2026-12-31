// Net.h をmacOSで動かして確かめる。実機と同じSecureTransportを使う。
//   clang -fobjc-arc -Wno-deprecated-declarations tweak/test/test_net.m -framework Foundation -framework Security -o /tmp/test_net
//   python3 tweak/test/serve.py /tmp/test_net
#import "../Net.h"

static int failures;

static void check(BOOL ok, NSString *name) {
    printf("%s  %s\n", ok ? "ok  " : "FAIL", name.UTF8String);
    failures += !ok;
}

static void checkAddress(NSString *input, NSString *expected) {
    NSString *got = YRCleanAddress(input);
    check(got == expected || [got isEqualToString:expected], [NSString stringWithFormat:@"%@ -> %@", input, got]);
}

/// connectTo へつなぎ、address あての要求を送る。本文を返し、途中で切れたら nil。
static NSData *fetch(NSString *connectTo, NSString *address, NSString *path, NSInteger *status) {
    int fd = YRConnect(connectTo, 10000);
    if (fd < 0)
        return nil;
    NSMutableData *body = [NSMutableData data];
    __block NSInteger answered = 0;
    BOOL ok = YRExchange(fd, @"GET", path, address, @{}, nil,
                         ^(NSInteger code, NSDictionary *headers) { answered = code; },
                         ^(NSData *data) { [body appendData:data]; });
    close(fd);
    if (status)
        *status = answered;
    return ok ? body : nil;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        checkAddress(@" 192.168.0.10 ", @"192.168.0.10:8013");
        checkAddress(@"http://192.168.0.10:9000/x", @"192.168.0.10:9000");
        checkAddress(@"Https://Some-Words.trycloudflare.com/", @"https://some-words.trycloudflare.com");
        checkAddress(@"some-words.trycloudflare.com", @"https://some-words.trycloudflare.com");
        checkAddress(@"http://some-words.trycloudflare.com:80", @"https://some-words.trycloudflare.com");
        checkAddress(@"https://relay.example.com:443/", @"https://relay.example.com");
        checkAddress(@"https://relay.example.com:8443", nil);
        checkAddress(@"https://", nil);
        checkAddress(@"", nil);
        checkAddress(@"a b", nil);

        // 前後の1バイトずつまで元のまま、URLだけが変わる
        NSString *address = @"https://h.example.com";
        NSString *before = [NSString stringWithFormat:@"\x12\x40http://%@/hls/a \x01http://%@/play/b http://other:8443/",
                            YRHostForAPI(address), YRHostForAPI(address)];
        NSMutableData *data = [[before dataUsingEncoding:NSUTF8StringEncoding] mutableCopy];
        YRFixURLs(data, address);
        check([data isEqualToData:[@"\x12\x40https://h.example.com:443/hls/a \x01https://h.example.com:443/play/b http://other:8443/"
               dataUsingEncoding:NSUTF8StringEncoding]] && data.length == before.length, @"再生用のURLを同じ長さで直す");

        // どこで区切れて届いても同じ結果になる
        NSData *wire = [@"5\r\nhello\r\n1A;x=1\r\nabcdefghijklmnopqrstuvwxyz\r\n0\r\n\r\n" dataUsingEncoding:NSASCIIStringEncoding];
        BOOL same = YES;
        for (NSUInteger step = 1; step <= wire.length; step++) {
            YRChunks chunks = {0};
            NSMutableData *joined = [NSMutableData data];
            for (NSUInteger at = 0; at < wire.length; at += step)
                [joined appendData:YRDechunk(&chunks, (const uint8_t *)wire.bytes + at, MIN(step, wire.length - at)) ?: [NSData data]];
            same = same && chunks.state == YRChunkDone
                && [joined isEqualToData:[@"helloabcdefghijklmnopqrstuvwxyz" dataUsingEncoding:NSASCIIStringEncoding]];
        }
        check(same, @"小分けの本文を元に戻す");
        YRChunks broken = {0};
        check(YRDechunk(&broken, (const uint8_t *)"zz\r\n", 4) == nil, @"壊れた小分けは断る");

        // 手元のサーバー (serve.py)
        if (argc == 3) {
            NSString *plain = [NSString stringWithFormat:@"127.0.0.1:%s", argv[1]];
            NSString *secret = [NSString stringWithFormat:@"127.0.0.1:%s", argv[2]];
            NSInteger status = 0;
            for (NSString *path in @[ @"/length", @"/chunked", @"/close" ]) {
                NSData *body = fetch(plain, plain, path, &status);
                BOOL right = body.length == 300000 && status == 200;
                for (NSUInteger i = 0; right && i < body.length; i++)
                    right = ((const uint8_t *)body.bytes)[i] == i % 251;
                check(right, [NSString stringWithFormat:@"http %@ (%lu)", path, (unsigned long)body.length]);
            }
            check(fetch(plain, plain, @"/cut", NULL) == nil, @"途中で切れた応答は失敗にする");
            status = 0;
            check(fetch(secret, @"https://localhost", @"/length", &status) == nil && status == 0
                  && YRFailStage == YRStageTLS, @"信用できない証明書は断る");
        }

        // 本物の証明書。2回目は前回の接続を使い回す
        NSString *site = @"https://posama0123-design.github.io";
        for (int i = 0; i < 2; i++) {
            NSInteger status = 0;
            NSData *body = nil;
            for (int attempt = 0; attempt < 3 && !body; attempt++)
                body = fetch(site, site, @"/YT13Revive/backrooms/", &status);
            check(body.length > 10000 && status == 200,
                  [NSString stringWithFormat:@"https (%ld, %lu, 失敗の番号 %d)", (long)status, (unsigned long)body.length, YRFailCode]);
        }
        NSInteger status = 0;
        check(fetch(site, @"https://www.example.com", @"/", &status) == nil && status == 0, @"名前の違う証明書は断る");
    }
    printf("%s\n", failures ? "FAILED" : "all ok");
    return failures != 0;
}
