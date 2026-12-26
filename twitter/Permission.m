// Xの正規の「アプリを許可」画面を出してもらえるかを調べる（試験）。
//
// 昔のパスワードでのログインは、Xの側で廃止された。残っている正規の方法は、Xのサイトで本人が許可する形だけ。
// ここでは、その許可画面のアドレスを1つ申請し、QRコードで見せるところまでを行う。ログインはしない。
//
// 申請には、このアプリがもともと自分を名乗るために送っている情報を、その場のメモリの中だけで使う。
// 名乗るための情報、許可画面のアドレス、パスワードは、記録にも保存にも残さない。

#import <CommonCrypto/CommonHMAC.h>
#import <CoreImage/CoreImage.h>
#import <Security/Security.h>
#import <UIKit/UIKit.h>
#import "Permission.h"

#pragma mark - 署名

/// OAuth 1.0の決まりに従った%表記
static NSString *TPEncode(NSString *text) {
    static NSCharacterSet *plain;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        plain = [NSCharacterSet characterSetWithCharactersInString:
            @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    });
    return [text stringByAddingPercentEncodingWithAllowedCharacters:plain] ?: @"";
}

static NSString *TPSign(NSString *method, NSString *url, NSDictionary *values, NSString *secret, NSString *tokenSecret) {
    NSMutableArray *pairs = [NSMutableArray array];
    for (NSString *key in [values.allKeys sortedArrayUsingSelector:@selector(compare:)])
        [pairs addObject:[NSString stringWithFormat:@"%@=%@", TPEncode(key), TPEncode(values[key])]];
    NSString *base = [NSString stringWithFormat:@"%@&%@&%@", method, TPEncode(url),
                      TPEncode([pairs componentsJoinedByString:@"&"])];
    NSString *key = [NSString stringWithFormat:@"%@&%@", TPEncode(secret), TPEncode(tokenSecret)];
    NSData *keyData = [key dataUsingEncoding:NSUTF8StringEncoding], *data = [base dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA1_DIGEST_LENGTH];
    CCHmac(kCCHmacAlgSHA1, keyData.bytes, keyData.length, data.bytes, data.length, digest);
    return [[NSData dataWithBytes:digest length:sizeof(digest)] base64EncodedStringWithOptions:0];
}

BOOL TPSignatureWorks(void) {
    // OAuth Core 1.0の仕様書に載っている例
    NSDictionary *values = @{ @"file": @"vacation.jpg", @"size": @"original", @"oauth_consumer_key": @"dpf43f3p2l4k3l03",
                              @"oauth_nonce": @"kllo9940pd9333jh", @"oauth_signature_method": @"HMAC-SHA1",
                              @"oauth_timestamp": @"1191242096", @"oauth_token": @"nnch734d00sl2jdk",
                              @"oauth_version": @"1.0" };
    return [TPSign(@"GET", @"http://photos.example.net/photos", values, @"kd94hf93k423kf44", @"pfkkdhi9sl3r4s00")
            isEqualToString:@"tR3+Ty81lMeYAr/Fid0kMTYa/WM="];
}

#pragma mark - アプリの名乗り

static NSString *TPKey, *TPSecret;   // メモリの中だけに置く

BOOL TPRemember(NSURLSessionTask *task) {
    NSURLRequest *request = task.originalRequest;
    if (![request.URL.host isEqualToString:@"api.twitter.com"] || ![request.URL.path isEqualToString:@"/oauth2/token"])
        return NO;
    NSString *header = [request valueForHTTPHeaderField:@"Authorization"]
        ?: [task.currentRequest valueForHTTPHeaderField:@"Authorization"];
    if (![header hasPrefix:@"Basic "])
        return NO;
    NSData *data = [[NSData alloc] initWithBase64EncodedString:[header substringFromIndex:6]
                                                       options:NSDataBase64DecodingIgnoreUnknownCharacters];
    NSString *text = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
    NSRange colon = [text rangeOfString:@":"];
    if (!text || colon.location == NSNotFound)
        return NO;
    @synchronized ([NSURLSession class]) {
        TPKey = [text substringToIndex:colon.location].stringByRemovingPercentEncoding;
        TPSecret = [text substringFromIndex:NSMaxRange(colon)].stringByRemovingPercentEncoding;
        return TPKey.length && TPSecret.length;
    }
}

#pragma mark - 申請

typedef void (^TPFinished)(NSURL *page, NSHTTPURLResponse *response, NSTimeInterval late, NSData *body, NSError *error);

/// 応答のDateから、iPhoneの時計が何秒遅れているかを出す。分からなければ0
static NSTimeInterval TPLate(NSHTTPURLResponse *response) {
    NSDateFormatter *format = [NSDateFormatter new];
    format.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    format.dateFormat = @"EEE, dd MMM yyyy HH:mm:ss zzz";
    NSString *text = response.allHeaderFields[@"Date"];
    NSDate *date = [text isKindOfClass:[NSString class]] ? [format dateFromString:text] : nil;
    return date ? date.timeIntervalSinceNow : 0;
}

/// adjustは時刻に足す秒数。時計のずれで断られたときに、1回だけ直して申請し直す
static void TPSend(NSString *key, NSString *secret, NSTimeInterval adjust, TPFinished finished) {
    NSString *address = @"https://api.twitter.com/oauth/request_token";
    NSMutableDictionary *values = [@{
        @"oauth_callback": @"oob",   // 許可すると番号が表示される方式
        @"oauth_consumer_key": key,
        @"oauth_nonce": [[NSUUID UUID].UUIDString stringByReplacingOccurrencesOfString:@"-" withString:@""],
        @"oauth_signature_method": @"HMAC-SHA1",
        @"oauth_timestamp": [NSString stringWithFormat:@"%lld", (long long)([NSDate date].timeIntervalSince1970 + adjust)],
        @"oauth_version": @"1.0" } mutableCopy];
    values[@"oauth_signature"] = TPSign(@"POST", address, values, secret, @"");
    NSMutableArray *parts = [NSMutableArray array];
    for (NSString *name in [values.allKeys sortedArrayUsingSelector:@selector(compare:)])
        [parts addObject:[NSString stringWithFormat:@"%@=\"%@\"", TPEncode(name), TPEncode(values[name])]];

    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:address]];
    request.HTTPMethod = @"POST";
    request.timeoutInterval = 20;
    [request setValue:[@"OAuth " stringByAppendingString:[parts componentsJoinedByString:@", "]]
        forHTTPHeaderField:@"Authorization"];
    NSURLSession *session = [NSURLSession sessionWithConfiguration:[NSURLSessionConfiguration ephemeralSessionConfiguration]];
    [[session dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *answer, NSError *error) {
        NSHTTPURLResponse *response = [answer isKindOfClass:[NSHTTPURLResponse class]] ? (NSHTTPURLResponse *)answer : nil;
        NSInteger status = response.statusCode;
        NSTimeInterval late = TPLate(response);
        if (status == 401 && adjust == 0 && fabs(late) > 60) {
            TPSend(key, secret, late, finished);
            return;
        }
        NSString *text = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil, *token = nil;
        if (status == 200)
            for (NSString *pair in [text componentsSeparatedByString:@"&"])
                if ([pair hasPrefix:@"oauth_token="])
                    token = [pair substringFromIndex:12];
        NSURL *page = token.length ? [NSURL URLWithString:
            [@"https://api.twitter.com/oauth/authorize?oauth_token=" stringByAppendingString:token]] : nil;
        finished(page, response, late, data, error);
    }] resume];
    [session finishTasksAndInvalidate];
}

void TPRequest(TPFinished finished) {
    NSString *key, *secret;
    @synchronized ([NSURLSession class]) {
        key = TPKey;
        secret = TPSecret;
    }
    if (key && secret)
        TPSend(key, secret, 0, finished);
    else
        finished(nil, nil, 0, nil, nil);
}

#pragma mark - QRコード

@interface TPPage : UIViewController
@property (nonatomic, strong) UIImage *code;
@end

@implementation TPPage

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor whiteColor];
    CGFloat width = self.view.bounds.size.width, side = MIN(width - 60, 240);

    UILabel *title = [[UILabel alloc] initWithFrame:CGRectMake(20, 34, width - 40, 90)];
    title.numberOfLines = 0;
    title.textAlignment = NSTextAlignmentCenter;
    title.font = [UIFont systemFontOfSize:15];
    title.text = @"別のスマホのカメラで読み取ってください。\nXの「許可」の画面が出るかを見るだけです。\nまだログインや許可はしないでください。";
    [self.view addSubview:title];

    UIImageView *picture = [[UIImageView alloc] initWithFrame:CGRectMake((width - side) / 2, 134, side, side)];
    picture.image = self.code;
    picture.layer.magnificationFilter = kCAFilterNearest;   // にじませない
    [self.view addSubview:picture];

    UIButton *close = [UIButton buttonWithType:UIButtonTypeSystem];
    close.frame = CGRectMake(20, 134 + side + 14, width - 40, 44);
    close.titleLabel.font = [UIFont boldSystemFontOfSize:18];
    [close setTitle:@"閉じる" forState:UIControlStateNormal];
    [close addTarget:self action:@selector(close) forControlEvents:UIControlEventTouchUpInside];
    [self.view addSubview:close];
}

- (void)close {
    [self dismissViewControllerAnimated:YES completion:nil];
}

- (BOOL)shouldAutorotate {
    return NO;
}

- (UIInterfaceOrientationMask)supportedInterfaceOrientations {
    return UIInterfaceOrientationMaskPortrait;
}

@end

BOOL TPShow(NSURL *page, UIViewController *top) {
    CIFilter *filter = [CIFilter filterWithName:@"CIQRCodeGenerator"];
    [filter setValue:[page.absoluteString dataUsingEncoding:NSUTF8StringEncoding] forKey:@"inputMessage"];
    [filter setValue:@"M" forKey:@"inputCorrectionLevel"];
    CIImage *image = filter.outputImage;
    CGImageRef pixels = image ? [[CIContext contextWithOptions:nil] createCGImage:image fromRect:image.extent] : NULL;
    if (!pixels || !top) {
        CGImageRelease(pixels);
        return NO;
    }
    TPPage *controller = [TPPage new];
    controller.code = [UIImage imageWithCGImage:pixels];
    CGImageRelease(pixels);
    [top presentViewController:controller animated:YES completion:nil];
    return YES;
}
