// YT13 Revive: YouTube 13.42.6 (iOS 9) の通信を、PCの中継サーバーへ向ける。
// PCは同じLANの中から探す。https:// のURLを入れれば、トンネル越しに外からも使える。
//
// アプリが作るすべてのNSURLSessionに自前のNSURLProtocolを差し込み、YouTubeのサーバー宛ての要求を
//   https://ホスト/パス  ->  http://PC:8013/relay/ホスト/パス
// に置き換える。アプリから見える応答のURLは元のままなので、本物のサーバーが答えたように見える。
// 転送には素のソケットを使う（iOS 9のATSはHTTPを拒否するが、ソケットには適用されない）。

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <arpa/inet.h>
#import <ifaddrs.h>
#import <net/if.h>
#import <objc/runtime.h>
#import "Net.h"

#define YR_VERSION "1.1.0"
static NSString *const YRAddressKey = @"YT13Revive_ServerAddress";
static NSString *const YRErrorDomain = @"YT13Revive";

static void YRShowSettings(NSString *message);

#pragma mark - PCの発見

static NSString *YRProblem;     // 外のURLにつながらない理由。YRLockの中で読み書きする

/// https:// のURLにつながらない理由を、画面に出す言葉にする
static NSString *YRDescribeFailure(NSInteger status) {
    if (status)
        return [NSString stringWithFormat:@"家のPCまで届きません (%ld)。PCの中継サーバーとトンネルが動いているか確認してください。"
                                          @"作ったばかりのURLは、使えるまで数分かかります。", (long)status];
    switch (YRFailStage) {
        case YRStageName:
            return @"URLが見つかりません。打ち間違いがないか確認してください。作ったばかりのURLは、使えるまで数分かかります。";
        case YRStageTLS:
            return [NSString stringWithFormat:@"暗号化した接続を始められません (%d)。iPhoneの日付と時刻が正しいか確認してください。",
                YRFailCode];
        default:
            return @"つながりません。iPhoneがインターネットにつながっているか確認してください。";
    }
}

static BOOL YRPing(NSString *address) {
    BOOL secure = YRIsSecure(address);
    for (int attempt = 0; attempt < (secure ? 2 : 1); attempt++) {
        __block NSInteger answered = 0;
        YRFailStage = YRStageNone;
        int fd = YRConnect(address, secure ? 8000 : 1500);
        if (fd >= 0) {
            NSMutableData *answer = [NSMutableData data];
            YRExchange(fd, @"GET", @"/ping", address, @{}, nil,
                       ^(NSInteger status, NSDictionary *headers) { answered = status; },
                       ^(NSData *data) { [answer appendData:data]; });
            close(fd);
            if ([answer isEqualToData:[@"YT13REVIVE!" dataUsingEncoding:NSASCIIStringEncoding]]) {
                YRProblem = nil;
                return YES;
            }
        }
        YRProblem = secure ? YRDescribeFailure(answered) : nil;
    }
    return NO;
}

/// LANに呼びかけ、答えたPCのアドレスを返す。
static NSString *YRDiscover(void) {
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0)
        return nil;
    int one = 1;
    setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &one, sizeof(one));
    struct timeval wait = { .tv_sec = 0, .tv_usec = 700000 };
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait));

    NSMutableSet *targets = [NSMutableSet setWithObject:@"255.255.255.255"];
    struct ifaddrs *list = NULL;
    if (getifaddrs(&list) == 0) {
        for (struct ifaddrs *i = list; i; i = i->ifa_next) {
            if (i->ifa_addr && i->ifa_addr->sa_family == AF_INET && (i->ifa_flags & IFF_BROADCAST)
                && i->ifa_dstaddr) {
                struct sockaddr_in broadcast;
                memcpy(&broadcast, i->ifa_dstaddr, sizeof(broadcast));
                char text[INET_ADDRSTRLEN];
                if (inet_ntop(AF_INET, &broadcast.sin_addr, text, sizeof(text)))
                    [targets addObject:@(text)];
            }
        }
        freeifaddrs(list);
    }

    NSString *result = nil;
    const char *question = "YT13REVIVE?";
    for (int attempt = 0; attempt < 3 && !result; attempt++) {
        for (NSString *target in targets) {
            struct sockaddr_in to = {0};
            to.sin_len = sizeof(to);
            to.sin_family = AF_INET;
            to.sin_port = htons(YR_PORT);
            inet_pton(AF_INET, target.UTF8String, &to.sin_addr);
            sendto(fd, question, strlen(question), 0, (struct sockaddr *)&to, sizeof(to));
        }
        char answer[64] = {0};
        struct sockaddr_in from = {0};
        socklen_t size = sizeof(from);
        ssize_t n = recvfrom(fd, answer, sizeof(answer) - 1, 0, (struct sockaddr *)&from, &size);
        // iOS 9.3 SDKにmemcmpの定義がなく、strncmpは最適化でそれに置き換わるため、NSStringで比べる
        NSString *reply = n > 0 ? [NSString stringWithUTF8String:answer] : nil;
        int port = [reply hasPrefix:@"YT13REVIVE!"] ? [reply substringFromIndex:11].intValue : 0;
        char text[INET_ADDRSTRLEN];
        if (port > 0 && port < 65536 && inet_ntop(AF_INET, &from.sin_addr, text, sizeof(text)))
            result = [NSString stringWithFormat:@"%s:%d", text, port];
    }
    close(fd);
    return result;
}

static NSString *YRConfirmedAddress;     // 応答を確認できたアドレス
static NSDate *YRLastFailure;

static NSObject *YRLock(void) {
    static NSObject *lock;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ lock = [NSObject new]; });
    return lock;
}

/// 中継サーバーのアドレス。未確認なら確認し、だめならLANを探す。必ずメインスレッド以外で呼ぶ。
static NSString *YRServer(void) {
    @synchronized (YRLock()) {
        if (YRConfirmedAddress)
            return YRConfirmedAddress;
        if (YRLastFailure && -YRLastFailure.timeIntervalSinceNow < 5)
            return nil;    // 失敗した直後に、たまった要求の数だけ探し直さない
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        NSString *saved = [defaults stringForKey:YRAddressKey];
        YRProblem = nil;
        NSString *found = saved && YRPing(saved) ? saved : YRDiscover();
        // 入力されたURLは、一時的につながらなくても消さない（家のPCのLANのアドレスで上書きしない）
        if (found && ![found isEqualToString:saved] && !(saved && YRIsSecure(saved))) {
            [defaults setObject:found forKey:YRAddressKey];
            [defaults synchronize];
        }
        YRConfirmedAddress = found;
        YRLastFailure = found ? nil : [NSDate date];
        if (!found) {
            NSString *problem = YRProblem ?: @"PCの中継サーバーが見つかりません。PCでサーバーを起動し、同じWi-Fiにつないでください。"
                                             @"外で使うときは、https:// で始まるURLを入れてください。";
            static dispatch_once_t once;   // 自動で出すのは起動ごとに1回だけ
            dispatch_once(&once, ^{ YRShowSettings(problem); });
        }
        return found;
    }
}

static void YRForgetServer(void) {
    @synchronized (YRLock()) {
        YRConfirmedAddress = nil;
        YRLastFailure = nil;
    }
}

static void YRSend(NSString *path, NSString *text) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        NSString *address = YRServer();
        int fd = address ? YRConnect(address, YRIsSecure(address) ? 8000 : 1500) : -1;
        if (fd < 0)
            return;
        YRExchange(fd, @"POST", path, address, @{ @"Content-Type": @"text/plain" },
                   [text dataUsingEncoding:NSUTF8StringEncoding],
                   ^(NSInteger status, NSDictionary *headers) {}, ^(NSData *data) {});
        close(fd);
    });
}

static void YRLog(NSString *text) {
    NSLog(@"[YT13Revive] %@", text);
    YRSend(@"/log", text);
}

#pragma mark - アプリの内部情報

/// アプリが読む応答の定義（項目名と番号）。サーバーが作る応答をiOS版に正確に合わせるために使う。
static void YRDescribeMessage(NSString *name, NSMutableString *out) {
    Class message = NSClassFromString(name);
    if (![message respondsToSelector:NSSelectorFromString(@"descriptor")])
        return;
    [out appendFormat:@"\nmessage %@\n", name];
    @try {
        for (id field in [[message valueForKey:@"descriptor"] valueForKey:@"fields"])
            [out appendFormat:@"  %@ = %@ (type %@)\n", [field valueForKey:@"name"],
                [field valueForKey:@"number"], [field valueForKey:@"dataType"]];
    } @catch (NSException *exception) {
        [out appendFormat:@"  読めません: %@\n", exception.reason];
    }
}

/// 再生に関わるクラスのメソッド名を集める。クラス名を見るだけで、呼び出しはしない。
static void YRDescribePlayer(NSMutableString *out) {
    unsigned int count = 0;
    Class *classes = objc_copyClassList(&count);
    for (unsigned int i = 0; i < count; i++) {
        NSString *name = @(class_getName(classes[i]));
        if (!([name hasPrefix:@"ML"] || [name hasPrefix:@"HAM"]))
            continue;
        BOOL wanted = NO;
        for (NSString *word in @[ @"Stream", @"Player", @"Format", @"Loader" ])
            wanted = wanted || [name rangeOfString:word].location != NSNotFound;
        if (!wanted)
            continue;
        [out appendFormat:@"\nclass %@ : %s\n", name,
            class_getSuperclass(classes[i]) ? class_getName(class_getSuperclass(classes[i])) : "-"];
        for (int isClass = 0; isClass < 2; isClass++) {
            unsigned int methods = 0;
            Method *list = class_copyMethodList(isClass ? object_getClass(classes[i]) : classes[i], &methods);
            for (unsigned int j = 0; j < methods; j++)
                [out appendFormat:@"  %@%s %s\n", isClass ? @"+" : @"-", sel_getName(method_getName(list[j])),
                    method_getTypeEncoding(list[j]) ?: ""];
            free(list);
        }
    }
    free(classes);
}

static void YRReportApp(void) {
    NSMutableString *out = [NSMutableString string];
    for (NSString *name in @[ @"YTIPlayerResponse", @"YTIStreamingData", @"YTIFormatStream", @"YTIRange",
                              @"YTIPlayabilityStatus", @"YTIVideoDetails", @"YTIPlayerConfig",
                              @"YTIBrowseResponse", @"YTISearchResponse", @"YTIWatchNextResponse",
                              @"YTIGuideResponse", @"YTIVideoWithContextRenderer", @"YTICompactVideoRenderer",
                              @"YTIChannelRenderer", @"YTIPlaylistRenderer", @"YTISlimVideoMetadataRenderer",
                              @"YTISlimOwnerRenderer", @"YTICommentRenderer", @"YTICaptionTrack" ])
        YRDescribeMessage(name, out);
    YRDescribePlayer(out);
    YRSend(@"/diag", out);
}

#pragma mark - 通信の差し替え

static BOOL YRShouldRelay(NSURL *url) {
    NSString *scheme = url.scheme.lowercaseString, *host = url.host.lowercaseString, *path = url.path;
    if (!host || !([scheme isEqualToString:@"https"] || [scheme isEqualToString:@"http"]))
        return NO;
    // ログイン(accounts.google.com など)は対象外。認証情報を平文のHTTPに流さないため。
    if ([host hasSuffix:@".googleapis.com"])
        return [path hasPrefix:@"/youtubei/"] || [path hasPrefix:@"/deviceregistration/"];
    if ([host isEqualToString:@"youtube.com"] || [host hasSuffix:@".youtube.com"])
        return [host isEqualToString:@"s.youtube.com"] || [path hasPrefix:@"/youtubei/"]
            || [path hasPrefix:@"/api/"] || [path hasPrefix:@"/ptracking"];
    if ([host isEqualToString:@"suggestqueries.google.com"] || [host isEqualToString:@"clients1.google.com"])
        return [path hasPrefix:@"/complete/"];
    for (NSString *suffix in @[ @".ytimg.com", @".ggpht.com", @".googleusercontent.com", @".googlevideo.com" ])
        if ([host hasSuffix:suffix])
            return YES;
    return NO;
}

@interface YRProtocol : NSURLProtocol
@end

@implementation YRProtocol {
    NSThread *_thread;
    NSArray *_modes;
    int _socket;
    BOOL _stopped;
}

+ (NSOperationQueue *)queueForURL:(NSURL *)url {
    static NSOperationQueue *api, *media;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        // 大量の画像を待つ間も画面の読み込みが止まらないよう、列を分ける
        api = [NSOperationQueue new];
        api.maxConcurrentOperationCount = 6;
        media = [NSOperationQueue new];
        media.maxConcurrentOperationCount = 6;
    });
    return [url.path hasPrefix:@"/youtubei/"] ? api : media;
}

+ (BOOL)canInitWithRequest:(NSURLRequest *)request {
    return YRShouldRelay(request.URL);
}

+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request {
    return request;
}

- (instancetype)initWithRequest:(NSURLRequest *)request cachedResponse:(NSCachedURLResponse *)cached
                         client:(id<NSURLProtocolClient>)client {
    if ((self = [super initWithRequest:request cachedResponse:cached client:client]))
        _socket = -1;
    return self;
}

- (void)startLoading {
    // clientへの通知は、startLoadingが呼ばれたスレッドから行う決まり
    _thread = [NSThread currentThread];
    NSString *mode = [NSRunLoop currentRunLoop].currentMode;
    _modes = mode && ![mode isEqualToString:NSDefaultRunLoopMode] ? @[ NSDefaultRunLoopMode, mode ]
                                                                  : @[ NSDefaultRunLoopMode ];
    [[YRProtocol queueForURL:self.request.URL] addOperationWithBlock:^{ [self relay]; }];
}

- (void)stopLoading {
    @synchronized (self) {
        _stopped = YES;
        if (_socket >= 0)
            shutdown(_socket, SHUT_RDWR);   // 待っているrecvを起こす。closeはrelay側で行う
    }
}

- (void)runBlock:(void (^)(void))block {
    if (!_stopped)
        block();
}

- (void)notify:(void (^)(void))block {
    [self performSelector:@selector(runBlock:) onThread:_thread withObject:[block copy]
            waitUntilDone:NO modes:_modes];
}

- (void)failWithCode:(NSInteger)code {
    NSError *error = [NSError errorWithDomain:NSURLErrorDomain code:code
                                     userInfo:@{ NSURLErrorFailingURLErrorKey: self.request.URL }];
    [self notify:^{ [self.client URLProtocol:self didFailWithError:error]; }];
}

/// NSURLSession経由の要求では、本文がストリームになって渡される
- (NSData *)requestBody {
    if (self.request.HTTPBody)
        return self.request.HTTPBody;
    NSInputStream *stream = self.request.HTTPBodyStream;
    if (!stream)
        return nil;
    NSMutableData *body = [NSMutableData data];
    uint8_t buffer[8 * 1024];
    NSInteger n;
    [stream open];
    while ((n = [stream read:buffer maxLength:sizeof(buffer)]) > 0)
        [body appendBytes:buffer length:(NSUInteger)n];
    [stream close];
    return n < 0 ? nil : body;
}

- (void)relay {
    NSURLRequest *request = self.request;
    NSURL *url = request.URL;
    NSData *body = [self requestBody];
    NSString *address = YRServer();
    int fd = address ? YRConnect(address, YRIsSecure(address) ? 15000 : 5000) : -1;
    if (fd < 0) {
        if (address)
            YRForgetServer();   // PCのアドレスが変わった可能性がある。次の要求で探し直す
        [self failWithCode:NSURLErrorCannotConnectToHost];
        return;
    }
    @synchronized (self) {
        if (_stopped) {
            close(fd);
            return;
        }
        _socket = fd;
    }

    // Cookieや認証情報は送らない
    NSMutableDictionary *headers = [NSMutableDictionary dictionary];
    for (NSString *name in @[ @"Content-Type", @"Content-Encoding", @"User-Agent", @"Range", @"Accept-Language" ]) {
        NSString *value = [request valueForHTTPHeaderField:name];
        if (value)
            headers[name] = value;
    }
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:YES];
    NSMutableString *target = [NSMutableString stringWithFormat:@"/relay/%@%@", url.host,
        parts.percentEncodedPath.length ? parts.percentEncodedPath : @"/"];
    if (parts.percentEncodedQuery)
        [target appendFormat:@"?%@", parts.percentEncodedQuery];
    BOOL isAPI = [url.path hasPrefix:@"/youtubei/"];
    // 外のURLでは、応答の中の再生用のURLを https に直すため、全部受け取ってから渡す
    NSMutableData *whole = isAPI && YRIsSecure(address) ? [NSMutableData data] : nil;
    if (whole)
        headers[@"Host"] = YRHostForAPI(address);

    BOOL complete = YRExchange(fd, request.HTTPMethod ?: @"GET", target, address, headers, body,
        ^(NSInteger status, NSDictionary *fields) {
            NSHTTPURLResponse *response = [[NSHTTPURLResponse alloc] initWithURL:url statusCode:status
                                                                     HTTPVersion:@"HTTP/1.1" headerFields:fields];
            [self notify:^{
                [self.client URLProtocol:self didReceiveResponse:response cacheStoragePolicy:
                    isAPI ? NSURLCacheStorageNotAllowed : NSURLCacheStorageAllowed];
            }];
        },
        ^(NSData *data) {
            if (whole)
                [whole appendData:data];
            else
                [self notify:^{ [self.client URLProtocol:self didLoadData:data]; }];
        });
    if (complete && whole.length) {
        YRFixURLs(whole, address);
        [self notify:^{ [self.client URLProtocol:self didLoadData:whole]; }];
    }

    @synchronized (self) {
        _socket = -1;
        close(fd);
    }
    if (complete)
        [self notify:^{ [self.client URLProtocolDidFinishLoading:self]; }];
    else
        [self failWithCode:NSURLErrorNetworkConnectionLost];
}

@end

#pragma mark - フック

static void YRAddProtocol(NSURLSessionConfiguration *config) {
    if (!config || config.identifier || [config.protocolClasses containsObject:[YRProtocol class]])
        return;   // バックグラウンド用の設定では独自プロトコルを使えない
    NSMutableArray *classes = [NSMutableArray arrayWithObject:[YRProtocol class]];
    [classes addObjectsFromArray:config.protocolClasses ?: @[]];
    config.protocolClasses = classes;
}

static id (*YROriginalSession)(id, SEL, NSURLSessionConfiguration *);
static id YRSession(id self, SEL _cmd, NSURLSessionConfiguration *config) {
    YRAddProtocol(config);
    return YROriginalSession(self, _cmd, config);
}

static id (*YROriginalSessionDelegate)(id, SEL, NSURLSessionConfiguration *, id, NSOperationQueue *);
static id YRSessionDelegate(id self, SEL _cmd, NSURLSessionConfiguration *config, id delegate, NSOperationQueue *queue) {
    YRAddProtocol(config);
    return YROriginalSessionDelegate(self, _cmd, config, delegate, queue);
}

static BOOL YRReturnYes(id self, SEL _cmd) {
    return YES;
}

static void YRReplace(Class owner, SEL selector, IMP replacement, IMP *original) {
    Method method = owner ? class_getInstanceMethod(owner, selector) : NULL;
    if (!method)
        return;   // この版のアプリに無いものは触らない
    IMP previous = method_getImplementation(method);
    if (original)
        *original = previous;
    if (!class_addMethod(owner, selector, replacement, method_getTypeEncoding(method)))
        method_setImplementation(method, replacement);
}

/// AVPlayerがPCのHLS(http)を開けるよう、ATSの許可をアプリの情報に加える
static NSString *YRAllowHTTP(void) {
    NSMutableDictionary *info = (__bridge NSMutableDictionary *)CFBundleGetInfoDictionary(CFBundleGetMainBundle());
    NSDictionary *current = info[@"NSAppTransportSecurity"];
    if ([current isKindOfClass:[NSDictionary class]] && [current[@"NSAllowsArbitraryLoads"] boolValue])
        return @"もともと許可";
    @try {
        info[@"NSAppTransportSecurity"] = @{ @"NSAllowsArbitraryLoads": @YES };
        return @"Tweakが許可";
    } @catch (NSException *exception) {
        return [@"変更できず: " stringByAppendingString:exception.reason ?: @""];
    }
}

#pragma mark - 設定画面

static UIViewController *YRTopController(void) {
    UIViewController *top = [UIApplication sharedApplication].keyWindow.rootViewController;
    while (top.presentedViewController)
        top = top.presentedViewController;
    return top;
}

static void YRUseAddress(NSString *address) {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    if (address)
        [defaults setObject:address forKey:YRAddressKey];
    else
        [defaults removeObjectForKey:YRAddressKey];
    [defaults synchronize];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        YRForgetServer();
        NSString *found = YRServer(), *problem;
        @synchronized (YRLock()) {
            problem = YRProblem;
        }
        if (found && problem)   // URLはだめだったが、同じWi-FiにPCが見つかった
            YRShowSettings([NSString stringWithFormat:@"%@\n今は同じWi-FiのPCを使います: %@", problem, found]);
        else if (found)
            YRShowSettings([NSString stringWithFormat:@"接続できました: %@\nホームを下に引っ張ると読み込み直します。", found]);
        else
            YRShowSettings(problem ?: @"接続できません。PCのサーバーとファイアウォールの設定を確認してください。");
    });
}

static void YRShowSettings(NSString *message) {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *top = YRTopController();
        if (!top || [top isKindOfClass:[UIAlertController class]]) {
            // 起動直後でまだ画面がない、または別の警告を表示中なら、少し待つ
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                YRShowSettings(message);
            });
            return;
        }
        UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"YT13 Revive"
            message:message preferredStyle:UIAlertControllerStyleAlert];
        [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
            field.placeholder = @"192.168.0.10:8013 か https://…";
            field.autocorrectionType = UITextAutocorrectionTypeNo;
            field.autocapitalizationType = UITextAutocapitalizationTypeNone;
            field.clearButtonMode = UITextFieldViewModeWhileEditing;
            field.text = [[NSUserDefaults standardUserDefaults] stringForKey:YRAddressKey];
            field.keyboardType = UIKeyboardTypeNumbersAndPunctuation;
        }];
        __weak UIAlertController *weakAlert = alert;
        [alert addAction:[UIAlertAction actionWithTitle:@"このアドレスを使う" style:UIAlertActionStyleDefault
            handler:^(UIAlertAction *action) {
                NSString *address = YRCleanAddress(weakAlert.textFields.firstObject.text ?: @"");
                if (address)
                    YRUseAddress(address);
                else
                    YRShowSettings(@"アドレスの形が正しくありません。例: 192.168.0.10:8013 または https://xxxx.trycloudflare.com");
            }]];
        [alert addAction:[UIAlertAction actionWithTitle:@"自動で探す" style:UIAlertActionStyleDefault
            handler:^(UIAlertAction *action) { YRUseAddress(nil); }]];
        [alert addAction:[UIAlertAction actionWithTitle:@"閉じる" style:UIAlertActionStyleCancel handler:nil]];
        [top presentViewController:alert animated:YES completion:nil];
    });
}

@interface YRGesture : NSObject
@end

@implementation YRGesture

+ (void)pressed:(UILongPressGestureRecognizer *)gesture {
    if (gesture.state == UIGestureRecognizerStateBegan)
        YRShowSettings(@"中継サーバーのアドレス");
}

+ (void)install {
    UIWindow *window = [UIApplication sharedApplication].keyWindow;
    static char mark;
    if (!window || objc_getAssociatedObject(window, &mark))
        return;
    UILongPressGestureRecognizer *press = [[UILongPressGestureRecognizer alloc] initWithTarget:self
                                                                                        action:@selector(pressed:)];
    press.numberOfTouchesRequired = 3;
    press.minimumPressDuration = 0.8;
    press.cancelsTouchesInView = NO;
    [window addGestureRecognizer:press];
    objc_setAssociatedObject(window, &mark, press, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

@end

#pragma mark - 開始

__attribute__((constructor)) static void YRStart(void) {
    @autoreleasepool {
        NSString *transport = YRAllowHTTP();
        [NSURLProtocol registerClass:[YRProtocol class]];
        Class session = object_getClass([NSURLSession class]);
        YRReplace(session, @selector(sessionWithConfiguration:), (IMP)YRSession, (IMP *)&YROriginalSession);
        YRReplace(session, @selector(sessionWithConfiguration:delegate:delegateQueue:),
                  (IMP)YRSessionDelegate, (IMP *)&YROriginalSessionDelegate);
        YRReplace(NSClassFromString(@"YTGlobalConfig"), NSSelectorFromString(@"shouldBlockUpgradeDialog"),
                  (IMP)YRReturnYes, NULL);

        NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
        [center addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
                             queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) {
            [YRGesture install];
        }];

        // 起動直後の負荷を避けて、少し後に送る
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 15 * NSEC_PER_SEC),
                       dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ @autoreleasepool { YRReportApp(); } });

        // 不具合の切り分けに使う情報をPC側のログに残す
        NSMutableArray *present = [NSMutableArray array];
        for (NSString *name in @[ @"Cronet", @"MLAVPlayer", @"MLHAMPlayer", @"MLHLSProxy", @"MLPlayerPool",
                                  @"MLStreamingData", @"YTGlobalConfig", @"YTIVideoWithContextRenderer",
                                  @"YTISlimVideoMetadataRenderer", @"YTIPivotBarRenderer" ])
            if (NSClassFromString(name))
                [present addObject:name];
        YRLog([NSString stringWithFormat:@"起動: Tweak %s / YouTube %@ / iOS %@ / HTTP: %@ / %@", YR_VERSION,
            [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleShortVersionString"],
            [UIDevice currentDevice].systemVersion, transport, [present componentsJoinedByString:@","]]);
    }
}
