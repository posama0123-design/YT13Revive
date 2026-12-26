// Twitter 9 Revive: iOS 9で動く最後の公式Twitterアプリを、今のX（旧Twitter）のサーバーにつながるようにする。
//
// つながらなくなった理由は2つある。
//   1. Xのサーバー証明書の大元(ISRG Root X1)を、iOS 9が知らない
//   2. アプリが、昔の証明書だけを受け付けるように作られている（証明書の固定）
// 1は、正規のISRG Root X1をこのアプリの中でだけ信頼に加えて直す。
// 2は、iOSの通常の証明書検査に通った接続だけを認める形に置き換える。偽のサーバーは今までどおり拒否される。
//
// アプリはXへ直接HTTPSで接続し、PCは経由しない。
// 記録には、パスワード、トークン、投稿の本文を含めない。断られたときの短い理由だけを残す。

#define DR_NAME "Twitter"
#define DR_VERSION "0.2.2"
#import "../common/RemoteLog.h"
#import <Security/Security.h>
#import <dlfcn.h>
#import "ISRGRootX1.h"
#import "Permission.h"

#pragma mark - 証明書

static NSArray *TWExtraRoots(void) {
    static NSArray *roots;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSData *data = [NSData dataWithBytes:ISRGRootX1 length:sizeof(ISRGRootX1)];
        SecCertificateRef root = SecCertificateCreateWithData(NULL, (__bridge CFDataRef)data);
        roots = root ? @[ (__bridge_transfer id)root ] : @[];
    });
    return roots;
}

static OSStatus (*TWOriginalCreate)(CFTypeRef, CFTypeRef, SecTrustRef *);
static OSStatus TWCreate(CFTypeRef certificates, CFTypeRef policies, SecTrustRef *trust) {
    OSStatus status = TWOriginalCreate(certificates, policies, trust);
    if (status == errSecSuccess && trust && *trust && TWExtraRoots().count) {
        // 追加した証明書だけでなく、iOSに元からある証明書も引き続き使う
        SecTrustSetAnchorCertificates(*trust, (__bridge CFArrayRef)TWExtraRoots());
        SecTrustSetAnchorCertificatesOnly(*trust, false);
    }
    return status;
}

#pragma mark - 保存された名乗り

static volatile BOOL TWNeedsIdentity = YES;   // 許可画面を調べるための情報がまだ取れていない

/// アプリ共通の通行証（人のログイン情報ではない）が入っているか。必ずAの並びで始まる
static BOOL TWHasAppToken(id value) {
    if ([value isKindOfClass:[NSData class]]) {
        static NSData *mark;
        static dispatch_once_t once;
        dispatch_once(&once, ^{ mark = [@"AAAAAAAAAAAAAAAAAAAA" dataUsingEncoding:NSASCIIStringEncoding]; });
        return [value rangeOfData:mark options:0 range:NSMakeRange(0, [value length])].location != NSNotFound;
    }
    if ([value isKindOfClass:[NSDictionary class]])
        return TWHasAppToken(value[(__bridge id)kSecValueData]);
    if ([value isKindOfClass:[NSArray class]])
        for (id item in value)
            if (TWHasAppToken(item))
                return YES;
    return NO;
}

/// 前に受け取った通行証は、アプリを消してもキーチェーンに残る。それがあるとアプリは名乗り直さない。
/// 起動した直後だけ「まだない」と答えて、もう一度名乗らせる。キーチェーンの中身は消さない。
static OSStatus (*TWOriginalRead)(CFDictionaryRef, CFTypeRef *);
static OSStatus TWRead(CFDictionaryRef query, CFTypeRef *result) {
    OSStatus status = TWOriginalRead(query, result);
    if (status != errSecSuccess || !TWNeedsIdentity || !result || !*result)
        return status;
    @autoreleasepool {
        if (!TWHasAppToken((__bridge id)*result))
            return status;
    }
    CFRelease(*result);
    *result = NULL;
    DRLog(@"保存された通行証を使わず、アプリに名乗り直させます");
    return errSecItemNotFound;
}

/// 関数を差し替える。CydiaSubstrateは脱獄環境のものを実行時に読み込む
static BOOL TWAddHooks(void) {
    void *substrate = dlopen("/usr/lib/libsubstrate.dylib", RTLD_NOW);
    void (*hook)(void *, void *, void **) = substrate ? dlsym(substrate, "MSHookFunction") : NULL;
    if (!hook)
        return NO;
    hook((void *)SecTrustCreateWithCertificates, (void *)TWCreate, (void **)&TWOriginalCreate);
    hook((void *)SecItemCopyMatching, (void *)TWRead, (void **)&TWOriginalRead);
    return TWOriginalCreate != NULL;
}

/// 名乗りの情報を持っていそうなクラスの名前だけを記録する。中身は読まない
static void TWReportOwners(void) {
    unsigned int count = 0;
    Class *classes = objc_copyClassList(&count);
    NSMutableArray *names = [NSMutableArray array];
    SEL words[] = { NSSelectorFromString(@"consumerSecret"), NSSelectorFromString(@"consumerKey") };
    for (unsigned int i = 0; i < count && names.count < 12; i++)
        for (int j = 0; j < 2; j++)
            if (class_getInstanceMethod(classes[i], words[j]) || class_getClassMethod(classes[i], words[j])) {
                [names addObject:@(class_getName(classes[i]))];
                break;
            }
    free(classes);
    DRLog(@"名乗りの持ち主の候補: %@", names.count ? [names componentsJoinedByString:@" "] : @"なし");
}

/// iOSの通常の検査（発行元、期限、ホスト名）に通るか
static BOOL TWIsValid(SecTrustRef trust) {
    SecTrustResultType result = kSecTrustResultInvalid;
    return trust && SecTrustEvaluate(trust, &result) == errSecSuccess
        && (result == kSecTrustResultUnspecified || result == kSecTrustResultProceed);
}

static BOOL TWIsPinned(id self, SEL _cmd, SecTrustRef trust) {
    BOOL valid = TWIsValid(trust);
    if (!valid)
        DRLog(@"証明書の検査に通らない接続を拒否しました");
    return valid;
}

#pragma mark - 通信の記録

/// JSONではない断りの文から、タグを除いた先頭だけを取り出す
static NSString *TWPlainReason(NSData *body) {
    NSString *text = [[NSString alloc] initWithData:body encoding:NSUTF8StringEncoding];
    if (!text)
        return [NSString stringWithFormat:@"(文字ではない応答 %lu バイト)", (unsigned long)body.length];
    for (NSString *pattern in @[ @"(?is)<(script|style)\\b.*?</\\1>", @"<[^>]*>", @"\\s+" ])
        text = [text stringByReplacingOccurrencesOfString:pattern withString:@" " options:NSRegularExpressionSearch
                                                    range:NSMakeRange(0, text.length)];
    text = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    text = DRMask(text);
    return [NSString stringWithFormat:@"(JSONではない応答) %@", text.length > 160 ? [text substringToIndex:160] : text];
}

/// 失敗した応答から、理由の番号と短い説明だけを取り出す
static NSString *TWReason(NSData *body) {
    id json = body.length ? [NSJSONSerialization JSONObjectWithData:body options:0 error:NULL] : nil;
    if (![json isKindOfClass:[NSDictionary class]])
        return body.length ? TWPlainReason(body) : @"(中身なし)";
    NSMutableArray *out = [NSMutableArray array];
    id errors = json[@"errors"] ?: @[ json ];
    for (id error in [errors isKindOfClass:[NSArray class]] ? errors : @[])
        if ([error isKindOfClass:[NSDictionary class]])
            [out addObject:[NSString stringWithFormat:@"%@ %@", error[@"code"] ?: @"-", error[@"message"] ?: @""]];
    return [out componentsJoinedByString:@" / "];
}

static NSInteger TWStatus(NSURLSessionTask *task) {
    return [task.response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)task.response).statusCode : 0;
}

#pragma mark - 許可画面の確認（試験）

static UIViewController *TWTop(void) {
    UIViewController *top = [UIApplication sharedApplication].keyWindow.rootViewController;
    while (top.presentedViewController)
        top = top.presentedViewController;
    return [top isKindOfClass:[UIAlertController class]] ? nil : top;
}

static void TWCheckPermission(void) {
    DRLog(@"許可画面を申請します");
    TPRequest(^(NSURL *page, NSHTTPURLResponse *response, NSTimeInterval late, NSData *body, NSError *error) {
        NSInteger status = response.statusCode;
        DRLog(@"iPhoneの時計の遅れ: %.0f秒 / 返事の形式 %@ / %@", late, response.allHeaderFields[@"Content-Type"] ?: @"-",
              response.allHeaderFields[@"Www-Authenticate"] ?: @"-");
        if (error)
            DRLog(@"許可画面の申請: 通信エラー %ld %@", (long)error.code, error.localizedDescription);
        else
            DRLog(@"許可画面の申請 -> %ld %@", (long)status, page ? @"アドレスをもらえました" : TWReason(body));
        dispatch_async(dispatch_get_main_queue(), ^{
            if (page)
                DRLog(@"QRコード: %@", TPShow(page, TWTop()) ? @"表示しました" : @"表示できませんでした");
            else
                DRAlert(@"許可画面は出せませんでした", [NSString stringWithFormat:@"Xの返事: %ld\n%@", (long)status,
                        error ? error.localizedDescription : TWReason(body)], nil);
        });
    });
}

/// 起動ごとに1回だけたずねる。画面がまだなければ少し待つ
static void TWAsk(int tries) {
    UIViewController *top = TWTop();
    if (!top) {
        if (tries > 0)
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ TWAsk(tries - 1); });
        return;
    }
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Twitter 9 Revive テスト"
        message:@"Xの正規の「アプリを許可」画面を出してもらえるか調べます。ログインはしません。"
        preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"調べる" style:UIAlertActionStyleDefault
        handler:^(UIAlertAction *action) { TWCheckPermission(); }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"あとで" style:UIAlertActionStyleCancel handler:nil]];
    [top presentViewController:alert animated:YES completion:nil];
}

static BOOL TWReady;   // 名乗る情報が取れたか。メインキューでだけ触る

static void TWLearn(NSURLSessionTask *task) {
    if (!TPRemember(task))
        return;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (TWReady)
            return;
        TWReady = YES;
        TWNeedsIdentity = NO;
        DRLog(@"許可画面を調べる準備ができました");
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ TWAsk(10); });
    });
}

/// 廃止された方法で何度も試して、アカウントに制限がかかるのを防ぐ
static void TWExplainLogin(void) {
    static BOOL told;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if (told)
            return;
        told = TWTop() != nil;
        DRAlert(@"この方法ではログインできません",
                @"Xが、このアプリのログイン方法を廃止しました。パスワードが正しくても通らないので、続けて試さないでください。", nil);
    });
}

static void TWFinished(NSURLSessionTask *task, NSError *error, NSData *body) {
    TWLearn(task);
    if (!error && TWStatus(task) == 404 && [task.originalRequest.URL.path hasSuffix:@"/xauth_password.json"])
        TWExplainLogin();
    NSURL *url = task.originalRequest.URL;
    NSInteger status = TWStatus(task);
    NSString *what = [NSString stringWithFormat:@"%@ %@%@", task.originalRequest.HTTPMethod, url.host, url.path];
    BOOL login = [url.path rangeOfString:@"auth"].location != NSNotFound
        || [url.path rangeOfString:@"onboarding"].location != NSNotFound
        || [url.path rangeOfString:@"guest"].location != NSNotFound;
    if (error && error.code != NSURLErrorCancelled)
        DRLog(@"通信エラー %@: %ld %@", what, (long)error.code, error.localizedDescription);
    else if (status >= 400)
        DRLog(@"%@ -> %ld %@", what, (long)status, TWReason(body));
    else if (login && !error)
        DRLog(@"%@ -> %ld", what, (long)status);
}

static char TWBodyKey;

/// 通信の結果を受け取るクラスに記録を差し込む。クラスごとに1回だけ行う
static void TWObserve(id delegate) {
    static NSMutableSet *done;
    Class owner = object_getClass(delegate);
    if (!owner)
        return;
    @synchronized ([DRGesture class]) {
        if (!done)
            done = [NSMutableSet set];
        if ([done containsObject:NSStringFromClass(owner)])
            return;
        [done addObject:NSStringFromClass(owner)];
    }

    SEL data = @selector(URLSession:dataTask:didReceiveData:);
    Method method = class_getInstanceMethod(owner, data);
    if (method) {
        void (*original)(id, SEL, id, id, id) = (void *)method_getImplementation(method);
        IMP replacement = imp_implementationWithBlock(^(id self, NSURLSession *session, NSURLSessionDataTask *task, NSData *chunk) {
            if (TWStatus(task) >= 400) {   // 成功した応答には触れない
                NSMutableData *body = objc_getAssociatedObject(task, &TWBodyKey);
                if (!body) {
                    body = [NSMutableData data];
                    objc_setAssociatedObject(task, &TWBodyKey, body, OBJC_ASSOCIATION_RETAIN);
                }
                if (body.length < 16 * 1024)
                    [body appendData:chunk];
            }
            original(self, data, session, task, chunk);
        });
        if (!class_addMethod(owner, data, replacement, method_getTypeEncoding(method)))
            method_setImplementation(method, replacement);
    }

    SEL complete = @selector(URLSession:task:didCompleteWithError:);
    method = class_getInstanceMethod(owner, complete);
    if (method) {
        void (*original)(id, SEL, id, id, id) = (void *)method_getImplementation(method);
        IMP replacement = imp_implementationWithBlock(^(id self, NSURLSession *session, NSURLSessionTask *task, NSError *error) {
            TWFinished(task, error, objc_getAssociatedObject(task, &TWBodyKey));
            original(self, complete, session, task, error);
        });
        if (!class_addMethod(owner, complete, replacement, method_getTypeEncoding(method)))
            method_setImplementation(method, replacement);
    }
    DRLog(@"通信の記録を開始: %@ data=%d", NSStringFromClass(owner), class_getInstanceMethod(owner, data) != NULL);
}

static id (*TWOriginalSession)(id, SEL, id, id, id);
static id TWSession(id self, SEL _cmd, NSURLSessionConfiguration *config, id delegate, NSOperationQueue *queue) {
    if (delegate)
        TWObserve(delegate);
    return TWOriginalSession(self, _cmd, config, delegate, queue);
}

#pragma mark - 画像の表示

/// 今のXは画像のURLを pic.x.com と書くが、古いアプリは pic.twitter.com しか画像として扱わない
static void TWFixPictureURL(NSString *name) {
    Class owner = NSClassFromString(@"TFSTwitterEntityMedia");
    SEL selector = NSSelectorFromString(name);
    Method method = owner ? class_getInstanceMethod(owner, selector) : NULL;
    if (!method)
        return;
    id (*original)(id, SEL) = (void *)method_getImplementation(method);
    IMP replacement = imp_implementationWithBlock(^id(id self) {
        NSString *text = original(self, selector);
        return [text isKindOfClass:[NSString class]]
            ? [text stringByReplacingOccurrencesOfString:@"pic.x.com" withString:@"pic.twitter.com"] : text;
    });
    if (!class_addMethod(owner, selector, replacement, method_getTypeEncoding(method)))
        method_setImplementation(method, replacement);
}

#pragma mark - 開始

__attribute__((constructor)) static void TWStart(void) {
    @autoreleasepool {
        BOOL ready = TWAddHooks();
        IMP unused = NULL;
        DRReplace(NSClassFromString(@"TNUTLSTrustEvaluator"), @"_isPinnedCertificateChain:", (IMP)TWIsPinned, &unused);
        DRReplace(object_getClass([NSURLSession class]), @"sessionWithConfiguration:delegate:delegateQueue:",
                  (IMP)TWSession, (IMP *)&TWOriginalSession);
        for (NSString *name in @[ @"displayURL", @"originalDisplayURL", @"accessibilityText" ])
            TWFixPictureURL(name);

        DRLog(@"証明書の追加: %@（%lu個）", ready ? @"成功" : @"失敗", (unsigned long)TWExtraRoots().count);
        DRLog(@"署名の計算: %@", TPSignatureWorks() ? @"正しい" : @"誤り");
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 25 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            if (TWReady)
                return;
            TWNeedsIdentity = NO;
            DRLog(@"許可画面を調べる準備ができていません（アプリが名乗る通信をしていない）");
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ @autoreleasepool { TWReportOwners(); } });
            DRAlert(@"Twitter 9 Revive テスト", @"今回は調べられませんでした。原因をPCに送りました。入れ直す必要はありません。", nil);
        });
        DRBegin();
    }
}
