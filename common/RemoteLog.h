// DiscordとTwitterのTweakで共用する、記録と画面表示。
// 使う側で DR_NAME と DR_VERSION を先に定義する。
// 記録は同じLANのPCのサーバーにUDPで送る。PCがなければiPhoneの中に残るだけで、動作には影響しない。

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <arpa/inet.h>
#import <netinet/in.h>
#import <objc/runtime.h>
#import <sys/socket.h>
#import <unistd.h>

#define DR_PORT 8013

#pragma mark - 記録

/// 個人情報や秘密になりうる部分を伏せる
static NSString *DRMask(NSString *text) {
    if (!text)
        return @"";
    NSArray *rules = @[
        @[ @"[^\\s\"'<>@]+@[^\\s\"'<>@]+\\.[A-Za-z]+", @"<メール>" ],
        // 数字を含む長い文字列。数字のないクラス名や機能名は、原因を調べるために残す
        @[ @"(?=[A-Za-z_.-]*\\d)[A-Za-z0-9_-]{20,}(\\.[A-Za-z0-9_-]+)*", @"<秘密>" ],
        @[ @"\\d{9,}", @"<番号>" ],
    ];
    for (NSArray *rule in rules) {
        NSRegularExpression *expression = [NSRegularExpression regularExpressionWithPattern:rule[0] options:0 error:NULL];
        text = [expression stringByReplacingMatchesInString:text options:0 range:NSMakeRange(0, text.length)
                                               withTemplate:rule[1]];
    }
    return text.length > 600 ? [[text substringToIndex:600] stringByAppendingString:@"…"] : text;
}

static dispatch_queue_t DRQueue(void) {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ queue = dispatch_queue_create("discord9.log", DISPATCH_QUEUE_SERIAL); });
    return queue;
}

static NSMutableArray *DRLines;          // 直近の記録。DRQueueの中でだけ触る
static NSMutableArray *DRUnsent;
static struct sockaddr_in DRPC;          // 見つかったPC。sin_portが0なら未発見
static NSDate *DRLastSearch;

static BOOL DRFindPC(void) {
    if (DRPC.sin_port)
        return YES;
    if (DRLastSearch && -DRLastSearch.timeIntervalSinceNow < 60)
        return NO;   // PCがなくてもアプリは使えるので、しつこく探さない
    DRLastSearch = [NSDate date];
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0)
        return NO;
    int one = 1;
    struct timeval wait = { .tv_sec = 0, .tv_usec = 700000 };
    setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &one, sizeof(one));
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait));
    struct sockaddr_in to = {0};
    to.sin_len = sizeof(to);
    to.sin_family = AF_INET;
    to.sin_port = htons(DR_PORT);
    to.sin_addr.s_addr = INADDR_BROADCAST;
    NSData *question = [@"YT13REVIVE?" dataUsingEncoding:NSASCIIStringEncoding];
    for (int attempt = 0; attempt < 3 && !DRPC.sin_port; attempt++) {
        sendto(fd, question.bytes, question.length, 0, (struct sockaddr *)&to, sizeof(to));
        char answer[64] = {0};
        struct sockaddr_in from = {0};
        socklen_t size = sizeof(from);
        ssize_t n = recvfrom(fd, answer, sizeof(answer) - 1, 0, (struct sockaddr *)&from, &size);
        NSString *reply = n > 0 ? [NSString stringWithUTF8String:answer] : nil;
        if ([reply hasPrefix:@"YT13REVIVE!"])
            DRPC = from;
    }
    close(fd);
    return DRPC.sin_port != 0;
}

static void DRSendLine(NSString *line) {
    NSData *data = [[@"YT13LOG [" DR_NAME "] " stringByAppendingString:line] dataUsingEncoding:NSUTF8StringEncoding];
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0)
        return;
    sendto(fd, data.bytes, data.length, 0, (struct sockaddr *)&DRPC, sizeof(DRPC));
    close(fd);
}

static void DRLog(NSString *format, ...) NS_FORMAT_FUNCTION(1, 2);
static void DRLog(NSString *format, ...) {
    va_list arguments;
    va_start(arguments, format);
    NSString *line = DRMask([[NSString alloc] initWithFormat:format arguments:arguments]);
    va_end(arguments);
    dispatch_async(DRQueue(), ^{
        if (!DRLines) {
            DRLines = [NSMutableArray array];
            DRUnsent = [NSMutableArray array];
        }
        [DRLines addObject:line];
        [DRUnsent addObject:line];
        if (DRLines.count > 40)
            [DRLines removeObjectAtIndex:0];
        if (DRUnsent.count > 200)
            [DRUnsent removeObjectAtIndex:0];
        if (DRFindPC()) {
            for (NSString *waiting in DRUnsent)
                DRSendLine(waiting);
            [DRUnsent removeAllObjects];
        }
    });
}

#pragma mark - 画面

static void DRAlert(NSString *title, NSString *message, NSString *copyText) {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *top = [UIApplication sharedApplication].keyWindow.rootViewController;
        while (top.presentedViewController)
            top = top.presentedViewController;
        if (!top || [top isKindOfClass:[UIAlertController class]])
            return;
        UIAlertController *alert = [UIAlertController alertControllerWithTitle:title message:message
                                                                preferredStyle:UIAlertControllerStyleAlert];
        if (copyText)
            [alert addAction:[UIAlertAction actionWithTitle:@"コピー" style:UIAlertActionStyleDefault
                handler:^(UIAlertAction *action) { [UIPasteboard generalPasteboard].string = copyText; }]];
        [alert addAction:[UIAlertAction actionWithTitle:@"閉じる" style:UIAlertActionStyleCancel handler:nil]];
        [top presentViewController:alert animated:YES completion:nil];
    });
}

@interface DRGesture : NSObject
@end

@implementation DRGesture

+ (void)pressed:(UILongPressGestureRecognizer *)gesture {
    if (gesture.state != UIGestureRecognizerStateBegan)
        return;
    dispatch_async(DRQueue(), ^{
        NSUInteger count = DRLines.count, shown = MIN(count, (NSUInteger)12);
        NSString *recent = [[DRLines subarrayWithRange:NSMakeRange(count - shown, shown)] componentsJoinedByString:@"\n"];
        DRAlert(@DR_NAME " 9 Revive の記録", recent.length ? recent : @"まだ何もありません",
                [DRLines componentsJoinedByString:@"\n"]);
    });
}

+ (void)install {
    static char mark;
    UIWindow *window = [UIApplication sharedApplication].keyWindow;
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

#pragma mark - 差し替えと開始

static void DRReplace(Class owner, NSString *name, IMP replacement, IMP *original) {
    SEL selector = NSSelectorFromString(name);
    Method method = owner ? class_getInstanceMethod(owner, selector) : NULL;
    if (!method) {
        DRLog(@"見つからない機能: %@ %@", owner ? NSStringFromClass(owner) : @"(クラスなし)", name);
        return;
    }
    *original = method_getImplementation(method);
    if (!class_addMethod(owner, selector, replacement, method_getTypeEncoding(method)))
        method_setImplementation(method, replacement);
}

static NSUncaughtExceptionHandler *DRPreviousHandler;
static void DRCrashed(NSException *exception) {
    NSString *line = DRMask([NSString stringWithFormat:@"アプリが落ちました: %@ %@", exception.name, exception.reason]);
    if (DRPC.sin_port)
        DRSendLine(line);   // この直後に終了するので、待たずに送る
    if (DRPreviousHandler)
        DRPreviousHandler(exception);
}

/// 起動の記録、3本指の長押し、強制終了の記録を準備する
static void DRBegin(void) {
    NSBundle *bundle = [NSBundle mainBundle];
    DRLog(@"起動: Tweak %s / アプリ %@ (%@) / iOS %@", DR_VERSION,
          [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"],
          [bundle objectForInfoDictionaryKey:@"CFBundleVersion"], [UIDevice currentDevice].systemVersion);
    [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
        queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) { [DRGesture install]; }];
    // アプリ自身の不具合報告より後に登録し、終わったらそちらへ引き継ぐ
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        DRPreviousHandler = NSGetUncaughtExceptionHandler();
        NSSetUncaughtExceptionHandler(&DRCrashed);
    });
}
