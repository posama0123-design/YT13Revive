#import "NPSocket.h"
#import <arpa/inet.h>
#import <netinet/in.h>
#import <sys/socket.h>
#import <unistd.h>

enum { NPContinue = 0, NPText = 1, NPBinary = 2, NPClose = 8, NPPing = 9, NPPong = 10 };
static const NSUInteger NPMaxMessage = 64 * 1024;

@interface NPSocket () <NSStreamDelegate>
@end

@implementation NPSocket {
    __weak id<NPSocketDelegate> _delegate;
    dispatch_queue_t _queue;          // 以下はすべてこの中でだけ触る
    dispatch_source_t _timer;
    NSInputStream *_input;
    NSOutputStream *_output;
    NSMutableData *_received, *_waiting, *_message, *_held;   // _held: 接続が確立するまで取っておく分
    int _messageKind;
    NSString *_host;
    BOOL _upgraded, _finished;
    CFAbsoluteTime _lastReceived;
}

- (instancetype)initWithDelegate:(id<NPSocketDelegate>)delegate {
    if ((self = [super init])) {
        _delegate = delegate;
        _queue = dispatch_queue_create("netphone.socket", DISPATCH_QUEUE_SERIAL);
        _received = [NSMutableData data];
        _waiting = [NSMutableData data];
        _message = [NSMutableData data];
        _held = [NSMutableData data];
    }
    return self;
}

- (void)connectTo:(NSString *)address {
    dispatch_async(_queue, ^{ [self open:address]; });
}

- (void)open:(NSString *)address {
    BOOL secure = [address hasPrefix:@"https://"];
    _host = secure ? [address substringFromIndex:8] : address;
    NSArray *parts = [_host componentsSeparatedByString:@":"];
    UInt32 port = parts.count > 1 ? (UInt32)[parts[1] intValue] : (secure ? 443 : 8020);

    CFReadStreamRef input = NULL;
    CFWriteStreamRef output = NULL;
    CFStreamCreatePairWithSocketToHost(NULL, (__bridge CFStringRef)parts[0], port, &input, &output);
    if (!input || !output) {
        if (input) CFRelease(input);
        if (output) CFRelease(output);
        [self finish:@"接続先が正しくありません"];
        return;
    }
    _input = (__bridge_transfer NSInputStream *)input;
    _output = (__bridge_transfer NSOutputStream *)output;
    if (secure)   // 証明書の検査はiOSに任せる
        [_input setProperty:NSStreamSocketSecurityLevelNegotiatedSSL forKey:NSStreamSocketSecurityLevelKey];
    // アプリが後ろに回っても、着信の合図で起こしてもらう
    [_input setProperty:NSStreamNetworkServiceTypeVoIP forKey:NSStreamNetworkServiceType];
    [_output setProperty:NSStreamNetworkServiceTypeVoIP forKey:NSStreamNetworkServiceType];
    _input.delegate = self;
    _output.delegate = self;
    CFReadStreamSetDispatchQueue((__bridge CFReadStreamRef)_input, _queue);
    CFWriteStreamSetDispatchQueue((__bridge CFWriteStreamRef)_output, _queue);

    uint8_t random[16];
    arc4random_buf(random, sizeof(random));
    NSString *key = [[NSData dataWithBytes:random length:sizeof(random)] base64EncodedStringWithOptions:0];
    NSString *hello = [NSString stringWithFormat:
        @"GET /ws HTTP/1.1\r\nHost: %@\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        @"Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: %@\r\n\r\n", _host, key];
    [_waiting appendData:[hello dataUsingEncoding:NSUTF8StringEncoding]];

    _lastReceived = CFAbsoluteTimeGetCurrent();
    _timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, _queue);
    dispatch_source_set_timer(_timer, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), 5 * NSEC_PER_SEC, NSEC_PER_SEC);
    __weak NPSocket *weakSelf = self;
    dispatch_source_set_event_handler(_timer, ^{ [weakSelf checkAlive]; });
    dispatch_resume(_timer);
    [_input open];
    [_output open];
}

/// サーバーは20秒ごとに合図を送ってくる。途絶えたら切れたとみなす
- (void)checkAlive {
    if (CFAbsoluteTimeGetCurrent() - _lastReceived > (_upgraded ? 50 : 10))
        [self finish:_upgraded ? @"接続が切れました" : @"サーバーから応答がありません"];
}

- (void)stream:(NSStream *)stream handleEvent:(NSStreamEvent)event {
    if (_finished)
        return;
    if (event == NSStreamEventHasBytesAvailable)
        [self readAvailable];
    else if (event == NSStreamEventHasSpaceAvailable)
        [self flush];
    else if (event == NSStreamEventErrorOccurred)
        [self finish:stream.streamError.localizedDescription ?: @"通信エラーです"];
    else if (event == NSStreamEventEndEncountered)
        [self finish:@"接続が切れました"];
}

- (void)readAvailable {
    uint8_t buffer[4096];
    while (!_finished && _input.hasBytesAvailable) {
        NSInteger n = [_input read:buffer maxLength:sizeof(buffer)];
        if (n <= 0)
            break;
        _lastReceived = CFAbsoluteTimeGetCurrent();
        [_received appendBytes:buffer length:(NSUInteger)n];
        if (!_upgraded && ![self readUpgrade])
            continue;
        while (!_finished && [self readFrame]) {}
    }
}

- (BOOL)readUpgrade {
    NSData *end = [@"\r\n\r\n" dataUsingEncoding:NSASCIIStringEncoding];
    NSRange found = [_received rangeOfData:end options:0 range:NSMakeRange(0, _received.length)];
    if (found.location == NSNotFound) {
        if (_received.length > 16 * 1024)
            [self finish:@"NetPhoneのサーバーではないようです"];
        return NO;
    }
    NSString *head = [[NSString alloc] initWithData:[_received subdataWithRange:NSMakeRange(0, found.location)]
                                           encoding:NSISOLatin1StringEncoding];
    if ([head rangeOfString:@" 101 "].location == NSNotFound) {
        [self finish:@"NetPhoneのサーバーではないようです"];
        return NO;
    }
    [self dropReceived:NSMaxRange(found)];
    _upgraded = YES;
    [_waiting appendData:_held];
    [self flush];
    return YES;
}

- (void)dropReceived:(NSUInteger)count {
    [_received replaceBytesInRange:NSMakeRange(0, count) withBytes:NULL length:0];
}

/// 1区切り読めたら YES。まだ足りなければ NO
- (BOOL)readFrame {
    const uint8_t *b = _received.bytes;
    NSUInteger have = _received.length, start = 2;
    if (have < 2)
        return NO;
    int kind = b[0] & 15;
    BOOL last = (b[0] & 0x80) != 0;
    NSUInteger length = b[1] & 127;
    if (length == 126) {
        if (have < 4)
            return NO;
        length = (NSUInteger)b[2] << 8 | b[3];
        start = 4;
    }
    if (length == 127 || (b[1] & 0x80) || _message.length + length > NPMaxMessage) {
        [self finish:@"サーバーから読めないデータが届きました"];
        return NO;
    }
    if (have < start + length)
        return NO;
    NSData *payload = [_received subdataWithRange:NSMakeRange(start, length)];
    [self dropReceived:start + length];

    if (kind == NPPing) {
        [self queueFrame:NPPong payload:payload];
    } else if (kind == NPClose) {
        [self finish:@"サーバーが接続を閉じました"];
    } else if (kind == NPText || kind == NPBinary || kind == NPContinue) {
        if (kind != NPContinue)
            _messageKind = kind;
        [_message appendData:payload];
        if (last) {
            NSData *whole = [_message copy];
            _message = [NSMutableData data];
            [self deliver:whole];
        }
    }
    return YES;
}

- (void)deliver:(NSData *)data {
    if (_messageKind == NPBinary) {
        [_delegate socketReceivedAudio:data];
        return;
    }
    id json = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    if (![json isKindOfClass:[NSDictionary class]])
        return;
    dispatch_async(dispatch_get_main_queue(), ^{ [self->_delegate socketReceivedMessage:json]; });
}

- (void)queueFrame:(int)kind payload:(NSData *)payload {
    if (_finished || payload.length > 0xffff)
        return;
    uint8_t head[8], mask[4];
    NSUInteger size = 2;
    head[0] = (uint8_t)(0x80 | kind);
    if (payload.length < 126) {
        head[1] = (uint8_t)(0x80 | payload.length);
    } else {
        head[1] = 0x80 | 126;
        head[2] = (uint8_t)(payload.length >> 8);
        head[3] = (uint8_t)payload.length;
        size = 4;
    }
    arc4random_buf(mask, sizeof(mask));
    NSMutableData *to = _upgraded ? _waiting : _held;
    [to appendBytes:head length:size];
    [to appendBytes:mask length:sizeof(mask)];
    NSUInteger at = to.length;
    [to appendData:payload];
    uint8_t *out = (uint8_t *)to.mutableBytes + at;
    for (NSUInteger i = 0; i < payload.length; i++)
        out[i] ^= mask[i & 3];
    [self flush];
}

- (void)flush {
    while (_waiting.length && _output.hasSpaceAvailable) {
        NSInteger n = [_output write:_waiting.bytes maxLength:_waiting.length];
        if (n <= 0)
            return;
        [_waiting replaceBytesInRange:NSMakeRange(0, (NSUInteger)n) withBytes:NULL length:0];
    }
}

- (void)sendMessage:(NSDictionary *)message {
    NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:NULL];
    dispatch_async(_queue, ^{ [self queueFrame:NPText payload:data]; });
}

- (void)sendAudio:(NSData *)audio {
    dispatch_async(_queue, ^{
        // 回線が詰まっているときは、新しい音声を捨てて遅れが広がるのを防ぐ
        if (self->_upgraded && self->_waiting.length < 10 * 1024)
            [self queueFrame:NPBinary payload:audio];
    });
}

- (void)finish:(NSString *)reason {
    if (_finished)
        return;
    _finished = YES;
    if (_timer)
        dispatch_source_cancel(_timer);
    _input.delegate = nil;
    _output.delegate = nil;
    if (_input)
        CFReadStreamSetDispatchQueue((__bridge CFReadStreamRef)_input, NULL);
    if (_output)
        CFWriteStreamSetDispatchQueue((__bridge CFWriteStreamRef)_output, NULL);
    [_input close];
    [_output close];
    if (reason)
        dispatch_async(dispatch_get_main_queue(), ^{ [self->_delegate socketClosed:reason]; });
}

- (void)close {
    _delegate = nil;
    dispatch_async(_queue, ^{ [self finish:nil]; });
}

@end

NSString *NPDiscoverServer(void) {
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0)
        return nil;
    int one = 1;
    struct timeval wait = { .tv_sec = 0, .tv_usec = 600000 };
    setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &one, sizeof(one));
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait));
    struct sockaddr_in to = {0};
    to.sin_len = sizeof(to);
    to.sin_family = AF_INET;
    to.sin_port = htons(8020);
    to.sin_addr.s_addr = INADDR_BROADCAST;
    NSData *question = [@"NETPHONE?" dataUsingEncoding:NSASCIIStringEncoding];
    NSString *result = nil;
    for (int attempt = 0; attempt < 3 && !result; attempt++) {
        sendto(fd, question.bytes, question.length, 0, (struct sockaddr *)&to, sizeof(to));
        char answer[32] = {0}, text[INET_ADDRSTRLEN];
        struct sockaddr_in from = {0};
        socklen_t size = sizeof(from);
        ssize_t n = recvfrom(fd, answer, sizeof(answer) - 1, 0, (struct sockaddr *)&from, &size);
        NSString *reply = n > 0 ? [NSString stringWithUTF8String:answer] : nil;
        if ([reply hasPrefix:@"NETPHONE!"] && inet_ntop(AF_INET, &from.sin_addr, text, sizeof(text)))
            result = [NSString stringWithFormat:@"%s:%d", text, [reply substringFromIndex:9].intValue];
    }
    close(fd);
    return result;
}

NSString *NPCleanAddress(NSString *text) {
    text = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].lowercaseString;
    BOOL secure = [text hasPrefix:@"https://"] || [text hasSuffix:@".trycloudflare.com"];
    for (NSString *prefix in @[ @"https://", @"http://" ])
        if ([text hasPrefix:prefix])
            text = [text substringFromIndex:prefix.length];
    text = [text componentsSeparatedByString:@"/"][0];
    NSCharacterSet *bad = [[NSCharacterSet characterSetWithCharactersInString:
        @"abcdefghijklmnopqrstuvwxyz0123456789.-:"] invertedSet];
    if (!text.length || [text rangeOfCharacterFromSet:bad].location != NSNotFound)
        return nil;
    if (secure)
        return [@"https://" stringByAppendingString:text];
    return [text rangeOfString:@":"].location == NSNotFound ? [text stringByAppendingString:@":8020"] : text;
}
