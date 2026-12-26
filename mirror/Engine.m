// 画面をPCに送る本体。SpringBoardの中で動く。合図を受けるまでは何もしない。
//
// 画面が変わったときだけJPEGにして、アプリで選んだPCへ送る。画像はどこにも保存しない。
// 送っている間は、必ず赤い印を出す。印を押すか、画面を消すと止まる。
#import "Shared.h"
#import <CoreVideo/CoreVideo.h>
#import <ImageIO/ImageIO.h>
#import <UIKit/UIKit.h>
#import <arpa/inet.h>
#import <errno.h>
#import <fcntl.h>
#import <mach/mach.h>
#import <netinet/in.h>
#import <netinet/tcp.h>
#import <poll.h>
#import <sys/socket.h>
#import <unistd.h>

// 公開されていない機能。iOS 9.3のSDKの定義に名前があることを確認している
extern void CARenderServerRenderDisplay(mach_port_t server, CFStringRef display, void *surface, int x, int y);
extern void *CVPixelBufferGetIOSurface(CVPixelBufferRef buffer);
extern UIImage *_UICreateScreenUIImage(void) NS_RETURNS_RETAINED;

static const double MRInterval = 0.1;    // 画面を見る間隔
static const double MRRepeat = 4;        // 変化がなくても、つながっていることを知らせる間隔
static const double MRGiveUp = 10;       // 届かないまま続ける時間
static const double MRLongest = 3600;    // 止め忘れに備えて、1時間で止める

@interface MREngine : NSObject
@end

@implementation MREngine {
    int _stateToken, _toggleToken, _lockToken;
    // メインスレッドでだけ触る
    int _state;
    UIWindow *_window;
    UILabel *_label;
    // _queueの中でだけ触る
    dispatch_queue_t _queue;
    dispatch_source_t _timer;
    CVPixelBufferRef _buffer;
    size_t _width, _height;
    NSString *_address;
    int _socket, _checked, _empty;
    BOOL _slow;
    uint64_t _seen;
    CFAbsoluteTime _began, _sent, _reached;
}

+ (instancetype)shared {
    static MREngine *engine;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ engine = [MREngine new]; });
    return engine;
}

- (instancetype)init {
    if ((self = [super init])) {
        _socket = -1;
        // 操作の邪魔をしないよう、低い優先度で動かす
        _queue = dispatch_queue_create("mirror.capture",
            dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_UTILITY, 0));
        notify_register_check(MR_STATE, &_stateToken);
        __weak MREngine *weakSelf = self;
        notify_register_dispatch(MR_TOGGLE, &_toggleToken, dispatch_get_main_queue(), ^(int token) { [weakSelf toggle]; });
        notify_register_dispatch("com.apple.springboard.lockcomplete", &_lockToken, dispatch_get_main_queue(), ^(int token) {
            MREngine *engine = weakSelf;
            if (engine && [engine isBusy])
                [engine toggle];
        });
        [self enter:MRIdle];
    }
    return self;
}

#pragma mark メインスレッド

- (BOOL)isBusy {
    return _state == MRConnecting || _state == MRSending;
}

- (void)enter:(int)state {
    _state = state;
    notify_set_state(_stateToken, (uint64_t)state);
    notify_post(MR_STATE);
    if ([self isBusy])
        [self show:state == MRSending ? @"● PCに表示中" : @"PCに接続中"];
    else
        [self hideMark];
}

- (void)toggle {
    if ([self isBusy]) {
        [self enter:MRIdle];
        dispatch_async(_queue, ^{ [self close:YES]; });
        return;
    }
    NSString *address = [NSDictionary dictionaryWithContentsOfFile:MR_SETTINGS][MR_ADDRESS];
    if (![address isKindOfClass:[NSString class]] || !address.length) {
        [self enter:MRUnreachable];
        return;
    }
    [self enter:MRConnecting];
    CGSize size = [UIScreen mainScreen].nativeBounds.size;
    dispatch_async(_queue, ^{ [self open:address size:size]; });
}

/// 本体の側で止まったとき。ユーザーが先に止めていたら何もしない
- (void)ended:(int)state {
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([self isBusy])
            [self enter:state];
    });
}

- (void)show:(NSString *)text {
    if (!_window) {
        CGFloat width = [UIScreen mainScreen].bounds.size.width;
        _window = [[UIWindow alloc] initWithFrame:CGRectMake(width / 2 - 52, 1, 104, 18)];
        _window.windowLevel = UIWindowLevelStatusBar + 1000;
        _window.backgroundColor = [UIColor colorWithRed:1 green:0.23 blue:0.19 alpha:1];
        _window.layer.cornerRadius = 9;
        _window.clipsToBounds = YES;
        _window.rootViewController = [UIViewController new];
        _label = [[UILabel alloc] initWithFrame:_window.bounds];
        _label.font = [UIFont boldSystemFontOfSize:12];
        _label.textColor = [UIColor whiteColor];
        _label.textAlignment = NSTextAlignmentCenter;
        _label.adjustsFontSizeToFitWidth = YES;
        [_window addSubview:_label];
        [_window addGestureRecognizer:[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(toggle)]];
    }
    _label.text = text;
    _window.hidden = NO;
}

- (void)hideMark {
    _window.hidden = YES;
    _window = nil;
}

#pragma mark 通信（_queue）

- (BOOL)connect {
    struct sockaddr_in to = {0};
    to.sin_len = sizeof(to);
    to.sin_family = AF_INET;
    to.sin_port = htons(MR_PORT);
    if (inet_pton(AF_INET, _address.UTF8String, &to.sin_addr) != 1)
        return NO;
    int fd = socket(AF_INET, SOCK_STREAM, 0), one = 1, problem = 0;
    if (fd < 0)
        return NO;
    socklen_t size = sizeof(problem);
    fcntl(fd, F_SETFL, O_NONBLOCK);
    struct pollfd wait = { .fd = fd, .events = POLLOUT };
    BOOL ok = connect(fd, (struct sockaddr *)&to, sizeof(to)) == 0
        || (errno == EINPROGRESS && poll(&wait, 1, 1500) == 1
            && getsockopt(fd, SOL_SOCKET, SO_ERROR, &problem, &size) == 0 && problem == 0);
    if (!ok) {
        close(fd);
        return NO;
    }
    fcntl(fd, F_SETFL, 0);
    struct timeval limit = { .tv_sec = 3, .tv_usec = 0 };
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &limit, sizeof(limit));
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &limit, sizeof(limit));
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
    _socket = fd;
    return YES;
}

- (void)disconnect {
    if (_socket >= 0)
        close(_socket);
    _socket = -1;
}

- (BOOL)write:(NSData *)data {
    const uint8_t *bytes = data.bytes;
    size_t left = data.length;
    while (left) {
        ssize_t n = send(_socket, bytes, left, 0);
        if (n <= 0)
            return NO;
        bytes += n;
        left -= (size_t)n;
    }
    return YES;
}

/// 1つ送り、PCが受け取ったと返事をするまで待つ
- (BOOL)post:(NSString *)path body:(NSData *)body {
    if (_socket < 0 && ![self connect])
        return NO;
    NSString *head = [NSString stringWithFormat:
        @"POST %@ HTTP/1.1\r\nHost: %@:%d\r\nContent-Type: image/jpeg\r\nContent-Length: %lu\r\n\r\n",
        path, _address, MR_PORT, (unsigned long)body.length];
    char answer[1024] = {0};
    size_t have = 0;
    BOOL ok = [self write:[head dataUsingEncoding:NSASCIIStringEncoding]] && [self write:body];
    while (ok && !strstr(answer, "\r\n\r\n")) {   // 本文のない返事(204)だけが来る
        ssize_t n = have < sizeof(answer) - 1 ? recv(_socket, answer + have, sizeof(answer) - 1 - have, 0) : 0;
        ok = n > 0;
        have += ok ? (size_t)n : 0;
    }
    ok = ok && strstr(answer, " 204 ") != NULL;
    if (!ok)
        [self disconnect];
    return ok;
}

#pragma mark 取り込み（_queue）

- (void)open:(NSString *)address size:(CGSize)size {
    [self close:NO];
    _address = address;
    _width = (size_t)size.width;
    _height = (size_t)size.height;
    _checked = _empty = 0;
    _slow = NO;
    _seen = 0;
    _sent = 0;
    _began = _reached = CFAbsoluteTimeGetCurrent();
    NSDictionary *options = @{ (id)kCVPixelBufferIOSurfacePropertiesKey: @{} };
    if (CVPixelBufferCreate(NULL, _width, _height, kCVPixelFormatType_32BGRA, (__bridge CFDictionaryRef)options, &_buffer)
        != kCVReturnSuccess) {
        _buffer = NULL;
        [self ended:MRNoImage];
        return;
    }
    _timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, _queue);
    dispatch_source_set_timer(_timer, DISPATCH_TIME_NOW, (uint64_t)(MRInterval * NSEC_PER_SEC), 20 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(_timer, ^{ @autoreleasepool { [self look]; } });
    dispatch_resume(_timer);
}

- (void)close:(BOOL)tell {
    if (_timer)
        dispatch_source_cancel(_timer);
    _timer = nil;
    if (tell && _socket >= 0)
        [self post:@"/screen/stop" body:[NSData data]];
    [self disconnect];
    if (_buffer)
        CVPixelBufferRelease(_buffer);
    _buffer = NULL;
}

- (void)look {
    if (!_buffer)
        return;
    CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
    if (now - _began > MRLongest) {
        [self close:YES];
        [self ended:MRIdle];
        return;
    }
    void *surface = CVPixelBufferGetIOSurface(_buffer);
    if (_slow || !surface)
        [self drawScreen];
    else
        CARenderServerRenderDisplay(0, CFSTR("LCD"), surface, 0, 0);

    CVPixelBufferLockBaseAddress(_buffer, kCVPixelBufferLock_ReadOnly);
    BOOL empty = YES;
    uint64_t mark = [self markOfScreen:&empty];
    NSData *image = nil;
    if (!empty && (mark != _seen || now - _sent > MRRepeat))
        image = [self encode];
    CVPixelBufferUnlockBaseAddress(_buffer, kCVPixelBufferLock_ReadOnly);

    if (_checked < 20) {   // 何も写らない状態が続いたら、遅いが確実な方法に切り替える
        _checked++;
        if (empty && ++_empty >= 5 && !_slow) {
            _slow = YES;
            _checked = _empty = 0;
        } else if (empty && _slow && _empty >= 10) {
            [self close:YES];
            [self ended:MRNoImage];
            return;
        }
    }
    if (!image)
        return;
    if ([self post:@"/screen/frame" body:image]) {
        BOOL first = _sent == 0;
        _seen = mark;
        _sent = _reached = CFAbsoluteTimeGetCurrent();
        if (first)
            dispatch_async(dispatch_get_main_queue(), ^{
                if (self->_state == MRConnecting)
                    [self enter:MRSending];
            });
    } else if (now - _reached > MRGiveUp) {
        [self close:NO];
        [self ended:MRUnreachable];
    }
}

/// 画面を間引いて読み、変わったかどうかを見分ける番号を作る
- (uint64_t)markOfScreen:(BOOL *)empty {
    const uint8_t *base = CVPixelBufferGetBaseAddress(_buffer);
    size_t row = CVPixelBufferGetBytesPerRow(_buffer);
    uint64_t mark = 14695981039346656037ULL;
    uint32_t any = 0;
    for (size_t y = 0; y < _height; y += 6)
        for (size_t x = (y / 6) % 6; x < _width; x += 6) {
            uint32_t pixel = *(const uint32_t *)(base + y * row + x * 4) & 0xffffff;
            any |= pixel;
            mark = (mark ^ pixel) * 1099511628211ULL;
        }
    *empty = any == 0;
    return mark;
}

- (NSData *)encode {
    CGColorSpaceRef colors = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(CVPixelBufferGetBaseAddress(_buffer), _width, _height, 8,
        CVPixelBufferGetBytesPerRow(_buffer), colors, kCGBitmapByteOrder32Little | kCGImageAlphaNoneSkipFirst);
    CGColorSpaceRelease(colors);
    CGImageRef picture = context ? CGBitmapContextCreateImage(context) : NULL;
    CGContextRelease(context);
    if (!picture)
        return nil;
    NSMutableData *out = [NSMutableData data];
    CGImageDestinationRef writer = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)out, CFSTR("public.jpeg"), 1, NULL);
    BOOL ok = NO;
    if (writer) {
        CGImageDestinationAddImage(writer, picture, (__bridge CFDictionaryRef)
            @{ (id)kCGImageDestinationLossyCompressionQuality: @0.55 });
        ok = CGImageDestinationFinalize(writer);
        CFRelease(writer);
    }
    CGImageRelease(picture);
    return ok ? out : nil;
}

- (void)drawScreen {
    UIImage *image = _UICreateScreenUIImage();
    if (!image)
        return;
    CVPixelBufferLockBaseAddress(_buffer, 0);
    CGColorSpaceRef colors = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(CVPixelBufferGetBaseAddress(_buffer), _width, _height, 8,
        CVPixelBufferGetBytesPerRow(_buffer), colors, kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst);
    if (context) {
        CGContextDrawImage(context, CGRectMake(0, 0, _width, _height), image.CGImage);
        CGContextRelease(context);
    }
    CGColorSpaceRelease(colors);
    CVPixelBufferUnlockBaseAddress(_buffer, 0);
}

@end

__attribute__((constructor)) static void MRLoad(void) {
    // SpringBoardの起動を邪魔しないよう、起動が終わってから準備する
    [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil
        queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) { [MREngine shared]; }];
}
