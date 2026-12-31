// 中継サーバーとの通信。素のソケットでHTTPを話し、https:// のアドレスではSecureTransportで暗号化する。
// アドレスの形: 同じLANのPCは "192.168.0.10:8013"、外から使うトンネルは "https://xxxx.trycloudflare.com"。
// UIKitを使わないので、macOSでもそのまま動かして確かめられる（test/test_net.m）。

#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <Security/SecureTransport.h>
#import <errno.h>
#import <fcntl.h>
#import <netdb.h>
#import <netinet/in.h>
#import <poll.h>
#import <sys/socket.h>
#import <unistd.h>

#define YR_PORT 8013

// 最後に失敗した段階と番号。接続の確認中に、原因を画面に出すために使う
enum { YRStageNone, YRStageName, YRStageConnect, YRStageTLS };
static int YRFailStage, YRFailCode;

#pragma mark - アドレス

static BOOL YRIsSecure(NSString *address) {
    return [address hasPrefix:@"https://"];
}

static NSString *YRHostOf(NSString *address) {
    return YRIsSecure(address) ? [address substringFromIndex:8] : address;
}

/// 入力された文字を上の形に整える。使えない文字があれば nil。
static NSString *YRCleanAddress(NSString *text) {
    text = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].lowercaseString;
    BOOL secure = [text hasPrefix:@"https://"];
    if (secure)
        text = [text substringFromIndex:8];
    else if ([text hasPrefix:@"http://"])
        text = [text substringFromIndex:7];
    text = [text componentsSeparatedByString:@"/"][0];
    NSCharacterSet *bad = [[NSCharacterSet characterSetWithCharactersInString:
        @"abcdefghijklmnopqrstuvwxyz0123456789.-_:"] invertedSet];
    if (text.length == 0 || [text rangeOfCharacterFromSet:bad].location != NSNotFound)
        return nil;
    NSArray *parts = [text componentsSeparatedByString:@":"];
    NSString *host = parts[0], *port = parts.count > 1 ? parts[1] : @"";
    if (host.length == 0)
        return nil;
    if ([host hasSuffix:@".trycloudflare.com"])
        return [@"https://" stringByAppendingString:host];   // httpで頼んでもhttpsへ回されるだけなので、書き忘れも直す
    if (secure)
        return port.length == 0 || [port isEqualToString:@"443"] ? [@"https://" stringByAppendingString:host] : nil;
    return port.length ? text : [host stringByAppendingFormat:@":%d", YR_PORT];
}

#pragma mark - 接続

static int YRConnect(NSString *address, int timeoutMs) {
    NSArray *parts = [YRHostOf(address) componentsSeparatedByString:@":"];
    NSString *host = parts[0];
    NSString *port = parts.count > 1 ? parts[1]
        : [NSString stringWithFormat:@"%d", YRIsSecure(address) ? 443 : YR_PORT];
    struct addrinfo hints = {0}, *found = NULL;
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_STREAM;
    int problem = host.length ? getaddrinfo(host.UTF8String, port.UTF8String, &hints, &found) : EAI_NONAME;
    if (problem != 0) {
        YRFailStage = YRStageName;
        YRFailCode = problem;
        return -1;
    }
    int fd = socket(found->ai_family, found->ai_socktype, found->ai_protocol);
    if (fd >= 0) {
        int one = 1;
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
        int flags = fcntl(fd, F_GETFL, 0);
        fcntl(fd, F_SETFL, flags | O_NONBLOCK);
        BOOL ok = connect(fd, found->ai_addr, found->ai_addrlen) == 0;
        if (!ok && errno == EINPROGRESS) {
            struct pollfd p = { .fd = fd, .events = POLLOUT };
            int error = 0;
            socklen_t size = sizeof(error);
            ok = poll(&p, 1, timeoutMs) == 1
                && getsockopt(fd, SOL_SOCKET, SO_ERROR, &error, &size) == 0 && error == 0;
        }
        fcntl(fd, F_SETFL, flags);
        if (!ok) {
            close(fd);
            fd = -1;
        }
    }
    freeaddrinfo(found);
    if (fd >= 0) {
        // 動画情報の取り出しには数秒かかるため、応答は長めに待つ
        struct timeval wait = { .tv_sec = 60, .tv_usec = 0 };
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait));
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &wait, sizeof(wait));
    } else {
        YRFailStage = YRStageConnect;
        YRFailCode = 0;
    }
    return fd;
}

static BOOL YRSendAll(int fd, const uint8_t *bytes, size_t left) {
    while (left > 0) {
        ssize_t n = send(fd, bytes, left, 0);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0)
            return NO;
        bytes += n;
        left -= (size_t)n;
    }
    return YES;
}

static ssize_t YRRecv(int fd, void *buffer, size_t size) {
    ssize_t n;
    do {
        n = recv(fd, buffer, size, 0);
    } while (n < 0 && errno == EINTR);
    return n;
}

#pragma mark - 暗号化

static OSStatus YRTLSPull(SSLConnectionRef connection, void *data, size_t *length) {
    int fd = (int)(intptr_t)connection;
    size_t wanted = *length, got = 0;
    OSStatus status = errSecSuccess;
    while (got < wanted && status == errSecSuccess) {
        ssize_t n = recv(fd, (uint8_t *)data + got, wanted - got, MSG_DONTWAIT);
        if (n > 0)
            got += (size_t)n;
        else if (n == 0)
            status = errSSLClosedGraceful;
        else if (errno == EAGAIN)
            status = errSSLWouldBlock;   // 届いた分だけ先に渡し、続きは呼び出し側が待つ
        else if (errno != EINTR)
            status = errSSLClosedAbort;
    }
    *length = got;
    return status;
}

static OSStatus YRTLSPush(SSLConnectionRef connection, const void *data, size_t *length) {
    if (YRSendAll((int)(intptr_t)connection, data, *length))
        return errSecSuccess;
    *length = 0;
    return errSSLClosedAbort;
}

static BOOL YRWaitForData(int fd, int timeoutMs) {
    struct pollfd p = { .fd = fd, .events = POLLIN };
    int n;
    do {
        n = poll(&p, 1, timeoutMs);
    } while (n < 0 && errno == EINTR);
    return n == 1;
}

/// 暗号化を始める。証明書と名前はiOSの標準の方法で確認され、合わなければ NULL。
static SSLContextRef YRStartTLS(int fd, NSString *host) {
    SSLContextRef tls = SSLCreateContext(NULL, kSSLClientSide, kSSLStreamType);
    if (!tls)
        return NULL;
    const char *name = host.UTF8String;
    SSLSetIOFuncs(tls, YRTLSPull, YRTLSPush);
    SSLSetConnection(tls, (SSLConnectionRef)(intptr_t)fd);
    SSLSetProtocolVersionMin(tls, kTLSProtocol12);
    OSStatus status = SSLSetPeerDomainName(tls, name, strlen(name));
    SSLSetPeerID(tls, name, strlen(name));   // 2回目からの接続を速くする
    if (status == errSecSuccess)
        while ((status = SSLHandshake(tls)) == errSSLWouldBlock)
            if (!YRWaitForData(fd, 15000))
                break;
    if (status == errSecSuccess)
        return tls;
    YRFailStage = YRStageTLS;
    YRFailCode = (int)status;
    CFRelease(tls);
    return NULL;
}

static BOOL YRWrite(int fd, SSLContextRef tls, NSData *data) {
    if (!tls)
        return YRSendAll(fd, data.bytes, data.length);
    size_t sent = 0;
    while (sent < data.length) {
        size_t n = 0;
        if (SSLWrite(tls, (const uint8_t *)data.bytes + sent, data.length - sent, &n) != errSecSuccess || n == 0)
            return NO;
        sent += n;
    }
    return YES;
}

/// 届いた分を読む。0 は終わり、負の数は失敗。
static ssize_t YRRead(int fd, SSLContextRef tls, void *buffer, size_t size) {
    if (!tls)
        return YRRecv(fd, buffer, size);
    for (;;) {
        size_t n = 0;
        OSStatus status = SSLRead(tls, buffer, size, &n);
        if (n > 0)
            return (ssize_t)n;
        if (status == errSSLWouldBlock) {
            if (!YRWaitForData(fd, 60000))
                return -1;
        } else if (status != errSecSuccess) {
            return status == errSSLClosedGraceful || status == errSSLClosedNoNotify ? 0 : -1;
        }
    }
}

#pragma mark - HTTP

/// 長さの代わりに小分けで届く本文（Transfer-Encoding: chunked）を元に戻す途中の状態
typedef struct {
    enum { YRChunkSize, YRChunkData, YRChunkEnd, YRChunkDone } state;
    unsigned long long left;
    BOOL digits, skip;
} YRChunks;

/// 形が正しくなければ nil。
static NSData *YRDechunk(YRChunks *c, const uint8_t *p, size_t n) {
    NSMutableData *out = [NSMutableData data];
    while (n > 0 && c->state != YRChunkDone) {
        if (c->state == YRChunkData) {
            size_t part = c->left < n ? (size_t)c->left : n;
            [out appendBytes:p length:part];
            p += part;
            n -= part;
            c->left -= part;
            if (c->left == 0)
                c->state = YRChunkEnd;
            continue;
        }
        uint8_t b = *p++;
        n--;
        if (c->state == YRChunkEnd) {
            if (b == '\n')
                c->state = YRChunkSize;
        } else if (b == '\n') {
            if (!c->digits)
                return nil;
            c->state = c->left ? YRChunkData : YRChunkDone;
            c->digits = c->skip = NO;
        } else if (b == '\r' || b == ';' || b == ' ') {
            c->skip = YES;
        } else if (!c->skip) {
            int digit = b >= '0' && b <= '9' ? b - '0' : (b | 32) >= 'a' && (b | 32) <= 'f' ? (b | 32) - 'a' + 10 : -1;
            if (digit < 0 || c->left >> 48)
                return nil;
            c->left = c->left * 16 + (unsigned)digit;
            c->digits = YES;
        }
    }
    return out;
}

static BOOL YRTalk(int fd, SSLContextRef tls, NSString *method, NSData *head, NSData *body,
                   void (^onResponse)(NSInteger status, NSDictionary *headers),
                   void (^onData)(NSData *data)) {
    if (!YRWrite(fd, tls, head) || !YRWrite(fd, tls, body))
        return NO;

    NSData *separator = [@"\r\n\r\n" dataUsingEncoding:NSASCIIStringEncoding];
    NSMutableData *received = [NSMutableData data];
    uint8_t buffer[16 * 1024];
    NSRange end;
    while ((end = [received rangeOfData:separator options:0
                                  range:NSMakeRange(0, received.length)]).location == NSNotFound) {
        ssize_t n = YRRead(fd, tls, buffer, sizeof(buffer));
        if (n <= 0 || received.length > 64 * 1024)
            return NO;
        [received appendBytes:buffer length:(NSUInteger)n];
    }

    NSString *text = [[NSString alloc] initWithData:[received subdataWithRange:NSMakeRange(0, end.location)]
                                           encoding:NSISOLatin1StringEncoding];
    NSArray *lines = [text componentsSeparatedByString:@"\r\n"];
    NSArray *first = [lines[0] componentsSeparatedByString:@" "];
    if (first.count < 2)
        return NO;
    NSMutableDictionary *found = [NSMutableDictionary dictionary];
    long long expected = -1;
    BOOL chunked = NO;
    for (NSUInteger i = 1; i < lines.count; i++) {
        NSRange colon = [lines[i] rangeOfString:@":"];
        if (colon.location == NSNotFound)
            continue;
        NSString *name = [lines[i] substringToIndex:colon.location];
        NSString *value = [[lines[i] substringFromIndex:colon.location + 1]
            stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
        if ([name caseInsensitiveCompare:@"Transfer-Encoding"] == NSOrderedSame) {
            chunked = [value.lowercaseString hasSuffix:@"chunked"];
            continue;
        }
        if ([name caseInsensitiveCompare:@"Content-Length"] == NSOrderedSame)
            expected = value.longLongValue;
        if ([name caseInsensitiveCompare:@"Connection"] != NSOrderedSame)
            found[name] = value;
    }
    NSInteger status = [first[1] integerValue];
    if (status == 204 || status == 304 || [method isEqualToString:@"HEAD"]) {
        expected = 0;
        chunked = NO;
    }
    onResponse(status, found);

    YRChunks chunks = {0};
    long long total = 0;
    NSData *part = [received subdataWithRange:NSMakeRange(NSMaxRange(end), received.length - NSMaxRange(end))];
    for (;;) {
        if (part.length) {
            total += (long long)part.length;
            NSData *plain = chunked ? YRDechunk(&chunks, part.bytes, part.length) : part;
            if (!plain)
                return NO;
            if (plain.length)
                onData(plain);
        }
        if (chunked ? chunks.state == YRChunkDone : expected >= 0 && total >= expected)
            return YES;
        ssize_t n = YRRead(fd, tls, buffer, sizeof(buffer));
        if (n == 0)
            return !chunked && expected < 0;   // 長さの指定がない応答は、切断が終わりの合図
        if (n < 0)
            return NO;
        part = [NSData dataWithBytes:buffer length:(NSUInteger)n];
    }
}

/// 要求を送り、応答を onResponse と onData に渡す。途中で切れた場合は NO。fdは閉じない。
static BOOL YRExchange(int fd, NSString *method, NSString *target, NSString *address,
                       NSDictionary *headers, NSData *body,
                       void (^onResponse)(NSInteger status, NSDictionary *headers),
                       void (^onData)(NSData *data)) {
    NSMutableString *head = [NSMutableString stringWithFormat:@"%@ %@ HTTP/1.1\r\nHost: %@\r\nConnection: close\r\n",
        method, target, headers[@"Host"] ?: YRHostOf(address)];
    for (NSString *name in headers)
        if (![name isEqualToString:@"Host"])
            [head appendFormat:@"%@: %@\r\n", name, headers[name]];
    if (body.length || ![method isEqualToString:@"GET"])
        [head appendFormat:@"Content-Length: %lu\r\n", (unsigned long)body.length];
    [head appendString:@"\r\n"];

    SSLContextRef tls = NULL;
    if (YRIsSecure(address) && !(tls = YRStartTLS(fd, YRHostOf(address))))
        return NO;
    BOOL complete = YRTalk(fd, tls, method, [head dataUsingEncoding:NSUTF8StringEncoding], body, onResponse, onData);
    if (tls) {
        SSLClose(tls);
        CFRelease(tls);
    }
    return complete;
}

#pragma mark - 応答の中のURL

// サーバーは再生用のURLを "http://" + Host + "/hls/..." の形で応答に入れる。応答はprotobufなので、長さが
// 変わると壊れる。Hostに ":8443" を付けて頼めば、"http://…:8443/" を同じ長さの "https://…:443/" にできる。

static NSString *YRHostForAPI(NSString *address) {
    return [YRHostOf(address) stringByAppendingString:@":8443"];
}

static void YRFixURLs(NSMutableData *data, NSString *address) {
    NSString *host = YRHostOf(address);
    NSData *from = [[NSString stringWithFormat:@"http://%@:8443/", host] dataUsingEncoding:NSUTF8StringEncoding];
    NSData *to = [[NSString stringWithFormat:@"https://%@:443/", host] dataUsingEncoding:NSUTF8StringEncoding];
    NSRange found = NSMakeRange(0, 0);
    while ((found = [data rangeOfData:from options:0 range:NSMakeRange(NSMaxRange(found),
                data.length - NSMaxRange(found))]).location != NSNotFound)
        [data replaceBytesInRange:found withBytes:to.bytes];
}
