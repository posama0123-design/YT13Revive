// Discord 9 Revive: iOS 9で動く最後の公式Discordアプリを、ログインとチャットに使えるようにする。
//
// アプリは今までどおりDiscordへ直接HTTPSで接続し、PCは経由しない。
// このTweakがするのは次の4つだけ。
//   1. ログインに失敗した理由を画面に出す（古いアプリが表示できない種類の理由があるため）
//   2. JavaScriptのエラーでアプリごと落ちるのを防ぐ（新しい種類のデータを読めないときに起きる）
//   3. 不具合の記録を残し、同じLANにPCのサーバーがあれば送る
//   4. ログインの要求にある古い項目名 email を、今のDiscordが求める login に直す
// 記録には、パスワード、トークン、本文、ヘッダーを含めない。IDやメールアドレスも伏せる。
// ただしJavaScriptのエラー文は残すため、そこに画面の文字の断片が混ざることはありうる。

#define DR_NAME "Discord"
#define DR_VERSION "0.1.1"
#import "../common/RemoteLog.h"

#pragma mark - ログインの失敗理由

/// 古いAPIの形 {"password": ["Password does not match."]} から理由を集める
static void DRCollectFieldErrors(NSDictionary *answer, NSMutableArray *codes, NSMutableArray *messages) {
    for (NSString *field in answer) {
        if (![answer[field] isKindOfClass:[NSArray class]])
            continue;
        for (id message in answer[field])
            if ([message isKindOfClass:[NSString class]]) {
                [codes addObject:[NSString stringWithFormat:@"%@: %@", field, message]];
                [messages addObject:message];
            }
    }
}

/// {"errors": {"login": {"_errors": [{"code", "message"}]}}} の入れ子から理由を集める
static void DRCollectErrors(id node, NSMutableArray *codes, NSMutableArray *messages) {
    if ([node isKindOfClass:[NSArray class]]) {
        for (id child in node)
            DRCollectErrors(child, codes, messages);
    } else if ([node isKindOfClass:[NSDictionary class]]) {
        if ([node[@"code"] isKindOfClass:[NSString class]] && [node[@"message"] isKindOfClass:[NSString class]]) {
            [codes addObject:node[@"code"]];
            [messages addObject:node[@"message"]];
            return;
        }
        for (id key in node)
            DRCollectErrors(node[key], codes, messages);
    }
}

static void DRExplainLogin(NSInteger status, NSData *body) {
    id json = body.length ? [NSJSONSerialization JSONObjectWithData:body options:0 error:NULL] : nil;
    NSDictionary *answer = [json isKindOfClass:[NSDictionary class]] ? json : @{};
    NSMutableArray *codes = [NSMutableArray array], *messages = [NSMutableArray array];
    DRCollectErrors(answer[@"errors"], codes, messages);
    DRCollectFieldErrors(answer, codes, messages);
    NSString *all = [codes componentsJoinedByString:@" "].lowercaseString, *reason;
    if (answer[@"captcha_key"]) {
        [codes addObject:@"captcha"];
        reason = @"Discordが画像認証を求めました。この古いアプリでは認証画面を表示できないことがあります。\n\n"
                 @"同じWi-Fiにつないだパソコンやスマホの公式Discordで一度ログインし、しばらくしてからもう一度試してください。";
    } else if ([all rangeOfString:@"verification"].location != NSNotFound || [all rangeOfString:@"new login location"].location != NSNotFound) {
        reason = @"Discordが、新しい場所からのログインを確認しています。届いたメールのリンクを開いて許可してから、もう一度ログインしてください。";
    } else if (status == 429) {
        reason = @"ログインの回数が多すぎるため、一時的に止められています。時間をおいてから試してください。続けて試すと、アカウントが制限されるおそれがあります。";
    } else if (messages.count) {
        reason = [messages componentsJoinedByString:@"\n"];
    } else {
        NSString *message = [answer[@"message"] isKindOfClass:[NSString class]] ? answer[@"message"] : @"理由は不明です";
        reason = [NSString stringWithFormat:@"%@（%ld）", message, (long)status];
    }
    DRLog(@"ログイン失敗 %ld code=%@ %@", (long)status, answer[@"code"] ?: @"-", [codes componentsJoinedByString:@","]);
    DRAlert(@"ログインできませんでした", reason, nil);
}

#pragma mark - フック

/// 今のDiscordは、メールアドレスを login という名前で受け取る。2.3.6は email で送るので名前だけ直す
static NSURLRequest *DRFixLogin(NSURLRequest *request) {
    if (![request.URL.path hasSuffix:@"/auth/login"] || !request.HTTPBody)
        return request;
    id json = [NSJSONSerialization JSONObjectWithData:request.HTTPBody options:NSJSONReadingMutableContainers error:NULL];
    if (![json isKindOfClass:[NSMutableDictionary class]] || !json[@"email"] || json[@"login"])
        return request;
    json[@"login"] = json[@"email"];
    [json removeObjectForKey:@"email"];
    NSData *body = [NSJSONSerialization dataWithJSONObject:json options:0 error:NULL];
    if (!body)
        return request;
    NSMutableURLRequest *fixed = [request mutableCopy];
    fixed.HTTPBody = body;
    [fixed setValue:[NSString stringWithFormat:@"%lu", (unsigned long)body.length] forHTTPHeaderField:@"Content-Length"];
    DRLog(@"ログインの項目名を直しました");
    return fixed;
}

static id (*DROriginalSend)(id, SEL, NSURLRequest *, id);
static id DRSend(id self, SEL _cmd, NSURLRequest *request, id delegate) {
    return DROriginalSend(self, _cmd, DRFixLogin(request), delegate);
}

static char DRBodyKey;

static BOOL DRIsLogin(NSURLSessionTask *task) {
    return [task.originalRequest.URL.path hasSuffix:@"/auth/login"];
}

static NSInteger DRStatus(NSURLSessionTask *task) {
    return [task.response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)task.response).statusCode : 0;
}

static void (*DROriginalData)(id, SEL, NSURLSession *, NSURLSessionDataTask *, NSData *);
static void DRData(id self, SEL _cmd, NSURLSession *session, NSURLSessionDataTask *task, NSData *data) {
    // 本文を見るのは、ログインに失敗したときの応答だけ。成功した応答（トークンを含む）には触れない
    if (DRIsLogin(task) && DRStatus(task) >= 400) {
        NSMutableData *body = objc_getAssociatedObject(task, &DRBodyKey);
        if (!body) {
            body = [NSMutableData data];
            objc_setAssociatedObject(task, &DRBodyKey, body, OBJC_ASSOCIATION_RETAIN);
        }
        if (body.length < 64 * 1024)
            [body appendData:data];
    }
    DROriginalData(self, _cmd, session, task, data);
}

static void (*DROriginalComplete)(id, SEL, NSURLSession *, NSURLSessionTask *, NSError *);
static void DRComplete(id self, SEL _cmd, NSURLSession *session, NSURLSessionTask *task, NSError *error) {
    NSInteger status = DRStatus(task);
    NSURL *url = task.originalRequest.URL;
    if (error && error.code != NSURLErrorCancelled)
        DRLog(@"通信エラー %@ %@%@: %ld %@", task.originalRequest.HTTPMethod, url.host, url.path,
              (long)error.code, error.localizedDescription);
    else if (status >= 400 || [url.path rangeOfString:@"/auth/"].location != NSNotFound)
        DRLog(@"%@ %@%@ -> %ld", task.originalRequest.HTTPMethod, url.host, url.path, (long)status);
    if (!error && DRIsLogin(task) && status >= 400)
        DRExplainLogin(status, objc_getAssociatedObject(task, &DRBodyKey));
    DROriginalComplete(self, _cmd, session, task, error);
}

static void (*DROriginalOpen)(id, SEL, id);
static void DROpen(id self, SEL _cmd, id socket) {
    DRLog(@"リアルタイム接続: 開始");
    DROriginalOpen(self, _cmd, socket);
}

static void (*DROriginalFail)(id, SEL, id, NSError *);
static void DRFail(id self, SEL _cmd, id socket, NSError *error) {
    DRLog(@"リアルタイム接続: 失敗 %ld %@", (long)error.code, error.localizedDescription);
    DROriginalFail(self, _cmd, socket, error);
}

static void (*DROriginalClose)(id, SEL, id, NSInteger, NSString *, BOOL);
static void DRClose(id self, SEL _cmd, id socket, NSInteger code, NSString *reason, BOOL clean) {
    DRLog(@"リアルタイム接続: 切断 %ld %@", (long)code, reason ?: @"");
    DROriginalClose(self, _cmd, socket, code, reason, clean);
}

/// エラーの起きた場所。ファイル名と行だけを使う
static NSString *DRStack(NSArray *stack) {
    NSMutableArray *out = [NSMutableArray array];
    for (NSDictionary *frame in [stack isKindOfClass:[NSArray class]] ? stack : @[]) {
        if (![frame isKindOfClass:[NSDictionary class]])
            continue;
        [out addObject:[NSString stringWithFormat:@"%@:%@:%@", frame[@"methodName"] ?: @"?",
            frame[@"lineNumber"] ?: @"?", frame[@"column"] ?: @"?"]];
        if (out.count == 6)
            break;
    }
    return [out componentsJoinedByString:@" < "];
}

static IMP DROriginalFatal, DROriginalSoft;

static void DRFatal(id self, SEL _cmd, NSString *message, NSArray *stack, NSNumber *identifier) {
    // 元の処理はここでアプリを終了させる。記録だけして続行する
    DRLog(@"JSエラー（続行）: %@ @ %@", message, DRStack(stack));
}

static void DRSoft(id self, SEL _cmd, NSString *message, NSArray *stack, NSNumber *identifier) {
    DRLog(@"JSエラー: %@ @ %@", message, DRStack(stack));
}

#pragma mark - 開始

__attribute__((constructor)) static void DRStart(void) {
    @autoreleasepool {
        Class http = NSClassFromString(@"RCTHTTPRequestHandler");
        DRReplace(http, @"sendRequest:withDelegate:", (IMP)DRSend, (IMP *)&DROriginalSend);
        DRReplace(http, @"URLSession:dataTask:didReceiveData:", (IMP)DRData, (IMP *)&DROriginalData);
        DRReplace(http, @"URLSession:task:didCompleteWithError:", (IMP)DRComplete, (IMP *)&DROriginalComplete);

        Class realtime = NSClassFromString(@"RCTWebSocketModule");
        DRReplace(realtime, @"webSocketDidOpen:", (IMP)DROpen, (IMP *)&DROriginalOpen);
        DRReplace(realtime, @"webSocket:didFailWithError:", (IMP)DRFail, (IMP *)&DROriginalFail);
        DRReplace(realtime, @"webSocket:didCloseWithCode:reason:wasClean:", (IMP)DRClose, (IMP *)&DROriginalClose);

        Class errors = NSClassFromString(@"RCTExceptionsManager");
        DRReplace(errors, @"reportFatalException:stack:exceptionId:", (IMP)DRFatal, &DROriginalFatal);
        DRReplace(errors, @"reportSoftException:stack:exceptionId:", (IMP)DRSoft, &DROriginalSoft);

        DRBegin();
    }
}
