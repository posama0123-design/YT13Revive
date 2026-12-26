// iCloud 9 Revive: iPhone 4s(iOS 9)から、Appleのログイン用サーバーに再びつながるようにする。
//
// gsa.apple.comのパスワード確認の窓口は、機種名が「iPhone4,1」(4s)の通信を必ず503で断る。
// 同じ通信でも、機種名が「iPhone6,1」(iPhone 5s)なら受け付ける(2026年12月に確認。check.jsで調べられる)。
// そこで、ログインを担当するプロセス(主にakd)が名乗る機種名だけを変える。iOSの版、パスワード、コードには触れない。
// 通信は今までどおり、iPhoneからAppleへ直接HTTPSで行う。証明書の検査も変えない。

#import <Foundation/Foundation.h>
#import <dlfcn.h>
#import <objc/runtime.h>
#import <sys/sysctl.h>
#import "Event.h"

static NSString *const kReal = @"<iPhone4,1>";
static NSString *const kShown = @"<iPhone6,1>";
static NSString *const kHeader = @"X-MMe-Client-Info";
static NSString *const kHost = @"gsa.apple.com";

@interface AIASRequest : NSObject
- (NSMutableURLRequest *)URLRequest;
- (void)setURLRequest:(NSMutableURLRequest *)request;
- (NSMutableData *)data;
@end

#pragma mark - 結果の番号を「設定」に渡す

static int ICProcess = -1;   // ICProcessesの中の、自分の番号

static void ICPost(uint8_t kind, uint16_t status, int32_t code) {
    static int tokens[IC_SLOTS];
    static BOOL ready[IC_SLOTS];
    static uint8_t number;
    if (ICProcess < 0)
        return;
    @synchronized ([NSProcessInfo processInfo]) {
        number = number == 255 ? 1 : number + 1;
        int slot = number % IC_SLOTS;
        char name[64];
        ICSlotName(name, sizeof(name), ICProcess, slot);
        if (!ready[slot])
            ready[slot] = notify_register_check(name, &tokens[slot]) == NOTIFY_STATUS_OK;
        if (!ready[slot])
            return;
        notify_set_state(tokens[slot], ICPack(number, kind, status, code));
        notify_post(name);
    }
}

#pragma mark - 機種名

static id ICRename(id text) {
    if (![text isKindOfClass:[NSString class]] || [(NSString *)text rangeOfString:kReal].location == NSNotFound)
        return text;
    return [(NSString *)text stringByReplacingOccurrencesOfString:kReal withString:kShown];
}

/// 書き換えが必要な通信なら、書き換えた写しを返す。それ以外はそのまま返す
static id ICFixRequest(NSURLRequest *request) {
    if (![request isKindOfClass:[NSURLRequest class]] || ![request.URL.host isEqualToString:kHost])
        return request;
    NSString *before = [request valueForHTTPHeaderField:kHeader], *after = ICRename(before);
    if (before == after)
        return request;
    NSMutableURLRequest *changed = [[request mutableCopy] autorelease];
    [changed setValue:after forHTTPHeaderField:kHeader];
    return changed;
}

// AKDevice: 機種の説明「<機種> <iOS;版;ビルド>」を作る大元
static id (*ICOriginalDescription)(id, SEL);
static id ICDescription(id self, SEL _cmd) {
    return ICRename(ICOriginalDescription(self, _cmd));
}

static id (*ICOriginalGenerate)(id, SEL);
static id ICGenerate(id self, SEL _cmd) {
    return ICRename(ICOriginalGenerate(self, _cmd));
}

// AIASRequest: パスワードの確認
static id (*ICOriginalInit)(id, SEL, id, CFDictionaryRef, id, id, id);
static id ICInit(id self, SEL _cmd, id url, CFDictionaryRef data, id client, id proxied, id companion) {
    AIASRequest *result = ICOriginalInit(self, _cmd, url, data, ICRename(client), proxied, companion);
    if ([result respondsToSelector:@selector(URLRequest)] && [result respondsToSelector:@selector(setURLRequest:)]) {
        id before = [result URLRequest], after = ICFixRequest(before);
        if (before != after)
            [result setURLRequest:after];
    }
    return result;
}

// AKURLSession: 確認コードなど、それ以外のやり取り
static id (*ICOriginalBegin)(id, SEL, id, id);
static id ICBegin(id self, SEL _cmd, id request, id handler) {
    return ICOriginalBegin(self, _cmd, ICFixRequest(request), handler);
}

#pragma mark - 結果の番号

/// 返事から、結果を表す番号だけを取り出す
static int32_t ICCode(NSData *body, uint16_t *status) {
    if (![body isKindOfClass:[NSData class]] || !body.length)
        return 0;
    id root = [NSPropertyListSerialization propertyListWithData:body options:0 format:NULL error:NULL];
    for (NSString *key in @[ @"Response", @"Status" ])
        root = [root isKindOfClass:[NSDictionary class]] ? [(NSDictionary *)root objectForKey:key] : nil;
    if (![root isKindOfClass:[NSDictionary class]])
        return 0;
    id detail = [(NSDictionary *)root objectForKey:@"hsc"], code = [(NSDictionary *)root objectForKey:@"ec"];
    if ([detail isKindOfClass:[NSNumber class]] && [detail intValue] > 0)
        *status = (uint16_t)[detail intValue];
    return [code isKindOfClass:[NSNumber class]] ? [code intValue] : 0;
}

static void (*ICOriginalComplete)(id, SEL, id, id, id);
static void ICComplete(id self, SEL _cmd, id session, NSURLSessionTask *task, NSError *error) {
    @autoreleasepool {
        if (error) {
            ICPost(ICFailed, 0, (int32_t)error.code);
        } else {
            NSURLResponse *response = task.response;
            uint16_t status = [response isKindOfClass:[NSHTTPURLResponse class]]
                ? (uint16_t)((NSHTTPURLResponse *)response).statusCode : 0;
            NSData *body = [self respondsToSelector:@selector(data)] ? [(AIASRequest *)self data] : nil;
            int32_t code = ICCode(body, &status);
            ICPost(ICAnswer, status, code);
        }
    }
    ICOriginalComplete(self, _cmd, session, task, error);
}

#pragma mark - サインイン全体の結果

static void ICPostError(NSError *error) {
    if (![error isKindOfClass:[NSError class]]) {
        ICPost(ICSignIn, ICNoError, 0);
        return;
    }
    // もとになったエラーが付いていれば、それも番号だけ送る
    for (int depth = 0; depth < 3 && [error isKindOfClass:[NSError class]]; depth++) {
        uint16_t kind = [error.domain isEqualToString:@"AKAuthenticationError"] ? ICAuthKitError
            : [error.domain isEqualToString:NSURLErrorDomain] ? ICURLError : ICOtherError;
        ICPost(ICSignIn, kind, (int32_t)error.code);
        error = [error.userInfo objectForKey:NSUnderlyingErrorKey];
    }
}

// AKAppleIDAuthenticationController: ログイン係に頼む側の窓口
static void (*ICOriginalAuthenticate)(id, SEL, id, id);
static void ICAuthenticate(id self, SEL _cmd, id context, void (^completion)(id, NSError *)) {
    if (!completion) {
        ICOriginalAuthenticate(self, _cmd, context, nil);
        return;
    }
    void (^observed)(id, NSError *) = [[^(id results, NSError *error) {
        ICPostError(error);
        completion(results, error);
    } copy] autorelease];
    ICOriginalAuthenticate(self, _cmd, context, observed);
}

#pragma mark - 開始

static BOOL ICReplace(Class owner, const char *name, IMP replacement, IMP *original) {
    SEL selector = sel_registerName(name);
    Method method = owner ? class_getInstanceMethod(owner, selector) : NULL;
    if (!method)
        return NO;
    *original = method_getImplementation(method);
    if (!class_addMethod(owner, selector, replacement, method_getTypeEncoding(method)))
        method_setImplementation(method, replacement);
    return YES;
}

static BOOL ICIsRefusedModel(void) {
    char model[32] = {0};
    size_t size = sizeof(model) - 1;
    return sysctlbyname("hw.machine", model, &size, NULL, 0) == 0 && strcmp(model, "iPhone4,1") == 0;
}

static int32_t ICInstall(void) {
    dlopen("/System/Library/PrivateFrameworks/AuthKit.framework/AuthKit", RTLD_NOW);
    dlopen("/System/Library/PrivateFrameworks/AppleIDAuthSupport.framework/AppleIDAuthSupport", RTLD_NOW);
    Class device = objc_getClass("AKDevice"), request = objc_getClass("AIASRequest");
    int32_t found = 0;
    if (ICReplace(device, "serverFriendlyDescription", (IMP)ICDescription, (IMP *)&ICOriginalDescription))
        found |= ICHasModel;
    if (ICReplace(device ? object_getClass(device) : Nil, "_generateServerFriendlyDescription",
                  (IMP)ICGenerate, (IMP *)&ICOriginalGenerate))
        found |= ICHasModel;
    if (ICReplace(request, "initWithURL:data:clientInfo:proxiedClientInfo:companionClientInfo:",
                  (IMP)ICInit, (IMP *)&ICOriginalInit))
        found |= ICHasRequest;
    if (ICReplace(objc_getClass("AKURLSession"), "beginDataTaskWithRequest:completionHandler:",
                  (IMP)ICBegin, (IMP *)&ICOriginalBegin))
        found |= ICHasSession;
    if (ICReplace(request, "URLSession:task:didCompleteWithError:", (IMP)ICComplete, (IMP *)&ICOriginalComplete))
        found |= ICHasResult;
    ICReplace(objc_getClass("AKAppleIDAuthenticationController"), "authenticateWithContext:completion:",
              (IMP)ICAuthenticate, (IMP *)&ICOriginalAuthenticate);
    return found;
}

__attribute__((constructor)) static void ICStart(void) {
    @autoreleasepool {
        for (int i = 0; i < IC_PROCESSES; i++)
            if (strcmp(getprogname(), ICProcesses[i]) == 0)
                ICProcess = i;
        if (ICProcess < 0)
            return;
        int32_t found = ICIsRefusedModel() ? ICInstall() : ICNotNeeded;
        ICPost(ICLoaded, 0, found);
        int token = 0;
        notify_register_dispatch(IC_PING, &token, dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0),
                                 ^(int t) { ICPost(ICLoaded, 0, found); });
    }
}
