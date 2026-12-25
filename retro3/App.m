// Retro OS のiPhoneアプリ。画面そのものは www/ のHTMLで、ここはiPhoneの機能との橋渡しをする。
//   画面 → アプリ: retro://合図 （音、ほかのアプリを開く、Safariの表示、終了）
//   アプリ → 画面: OS.power / OS.home / OS.lock / OS.webPage / OS.alert
#import <AudioToolbox/AudioToolbox.h>
#import <UIKit/UIKit.h>
#import <spawn.h>
#import "Shared.h"

@interface RTViewController : UIViewController <UIWebViewDelegate>
@end

@implementation RTViewController {
    UIWebView *_screen, *_web;      // OS 3の画面と、Safariの中身
    NSMutableDictionary *_sounds;
    int _homeToken, _hookToken;
    NSDate *_left;
}

- (BOOL)prefersStatusBarHidden {
    return YES;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor blackColor];
    _sounds = [NSMutableDictionary dictionary];
    NSString *agent = [[UIWebView new] stringByEvaluatingJavaScriptFromString:@"navigator.userAgent"];
    [[NSUserDefaults standardUserDefaults] registerDefaults:@{ @"UserAgent": [agent stringByAppendingString:@" RetroNative"] }];

    _screen = [[UIWebView alloc] initWithFrame:self.view.bounds];
    _screen.backgroundColor = [UIColor blackColor];
    _screen.opaque = NO;
    _screen.delegate = self;
    _screen.scrollView.scrollEnabled = NO;
    _screen.scrollView.bounces = NO;
    _screen.dataDetectorTypes = UIDataDetectorTypeNone;
    _screen.keyboardDisplayRequiresUserAction = NO;
    _screen.mediaPlaybackRequiresUserAction = NO;
    [self.view addSubview:_screen];
    NSURL *page = [[NSBundle mainBundle] URLForResource:@"index" withExtension:@"html" subdirectory:@"www"];
    [_screen loadRequest:[NSURLRequest requestWithURL:page]];

    // 本体のホームボタンが押されたという合図(Home.m)
    notify_register_check(RT_HOOK, &_hookToken);
    __weak RTViewController *weakSelf = self;
    notify_register_dispatch(RT_HOME, &_homeToken, dispatch_get_main_queue(), ^(int token) { [weakSelf run:@"OS.home()"]; });

    [UIDevice currentDevice].batteryMonitoringEnabled = YES;
    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    [center addObserver:self selector:@selector(battery) name:UIDeviceBatteryLevelDidChangeNotification object:nil];
    [center addObserver:self selector:@selector(battery) name:UIDeviceBatteryStateDidChangeNotification object:nil];
    [center addObserver:self selector:@selector(leaving) name:UIApplicationDidEnterBackgroundNotification object:nil];
    [center addObserver:self selector:@selector(back) name:UIApplicationDidBecomeActiveNotification object:nil];
}

#pragma mark 画面へ伝える

- (void)run:(NSString *)script {
    [_screen stringByEvaluatingJavaScriptFromString:[@"window.OS && " stringByAppendingString:script]];
}

/// JavaScriptの中に安全に埋め込める形にする
- (NSString *)quote:(NSString *)text {
    NSData *data = [NSJSONSerialization dataWithJSONObject:@[ text ?: @"" ] options:0 error:NULL];
    NSString *list = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    list = [list stringByReplacingOccurrencesOfString:@"\u2028" withString:@" "];
    list = [list stringByReplacingOccurrencesOfString:@"\u2029" withString:@" "];
    return [list stringByAppendingString:@"[0]"];
}

- (void)tell:(NSString *)title message:(NSString *)message {
    [self run:[NSString stringWithFormat:@"OS.alert(%@, %@)", [self quote:title], [self quote:message]]];
}

- (void)battery {
    UIDevice *device = [UIDevice currentDevice];
    BOOL charging = device.batteryState == UIDeviceBatteryStateCharging || device.batteryState == UIDeviceBatteryStateFull;
    [self run:[NSString stringWithFormat:@"OS.power(%.2f, %@)", MAX(0, device.batteryLevel), charging ? @"true" : @"false"]];
}

- (void)leaving {
    _left = [NSDate date];
}

- (void)back {
    // しばらく離れていたら、ロック画面から始める
    if (_left && -_left.timeIntervalSinceNow > 60)
        [self run:@"OS.lock()"];
    _left = nil;
    [self battery];
}

#pragma mark 画面からの合図

- (BOOL)webView:(UIWebView *)webView shouldStartLoadWithRequest:(NSURLRequest *)request navigationType:(UIWebViewNavigationType)type {
    NSURL *url = request.URL;
    if (webView == _web)   // 外のページから、アプリの機能を呼べないようにする
        return [@[ @"http", @"https", @"about" ] containsObject:url.scheme.lowercaseString ?: @""];
    if ([url.scheme isEqualToString:@"retro"]) {
        NSString *all = [url.absoluteString substringFromIndex:@"retro://".length];
        dispatch_async(dispatch_get_main_queue(), ^{ [self receive:[all componentsSeparatedByString:@"/"]]; });
        return NO;
    }
    return url.isFileURL;
}

- (void)receive:(NSArray *)words {
    NSString *what = words[0], *detail = words.count > 1 ? words[1] : @"";
    if ([what isEqualToString:@"ready"]) {
        [self battery];
        [self checkHomeButton];
    } else if ([what isEqualToString:@"sound"]) {
        [self play:detail];
    } else if ([what isEqualToString:@"open"]) {
        [self openApp:detail];
    } else if ([what isEqualToString:@"web"]) {
        [self web:detail address:words.count > 2 ? [words[2] stringByRemovingPercentEncoding] : nil];
    } else if ([what isEqualToString:@"respring"]) {
        pid_t child;
        char *arguments[] = { "killall", "SpringBoard", NULL };
        if (posix_spawn(&child, "/usr/bin/killall", NULL, NULL, arguments, NULL) != 0)
            [self tell:@"再起動できません" message:@"iPhoneの電源を入れ直してください。"];
    } else if ([what isEqualToString:@"quit"]) {
        SEL suspend = NSSelectorFromString(@"suspend");
        UIApplication *app = [UIApplication sharedApplication];
        if ([app respondsToSelector:suspend])
            ((void (*)(id, SEL))[app methodForSelector:suspend])(app, suspend);
    }
}

- (void)checkHomeButton {
    uint64_t loaded = 0;
    notify_get_state(_hookToken, &loaded);
    if (loaded)
        return;
    [self run:@"setTimeout(function () { OS.alert('ホームボタンの準備', 'iPhoneのホームボタンでRetro OSのホームに戻れるようにするには、ホーム画面の再起動が必要です（数秒）。\\n\\n後にする場合は、画面の一番上を素早く2回押すと戻れます。', [{ text: '後で' }, { text: '再起動', go: function () { OS.call('respring'); } }]); }, 1900)"];
}

/// iPhoneに元から入っている効果音を使う。なければ鳴らさない
- (void)play:(NSString *)name {
    NSString *file = @{ @"lock": @"lock.caf", @"unlock": @"unlock.caf", @"tick": @"Tock.caf" }[name];
    if (!file)
        return;
    NSNumber *known = _sounds[name];
    if (!known) {
        SystemSoundID sound = 0;
        NSURL *url = [NSURL fileURLWithPath:[@"/System/Library/Audio/UISounds/" stringByAppendingString:file]];
        AudioServicesCreateSystemSoundID((__bridge CFURLRef)url, &sound);
        known = _sounds[name] = @(sound);
    }
    if (known.unsignedIntValue)
        AudioServicesPlaySystemSound(known.unsignedIntValue);
}

- (void)openApp:(NSString *)bundle {
    Class workspace = NSClassFromString(@"LSApplicationWorkspace");
    SEL shared = NSSelectorFromString(@"defaultWorkspace"), open = NSSelectorFromString(@"openApplicationWithBundleID:");
    id manager = [workspace respondsToSelector:shared] ? ((id (*)(id, SEL))[workspace methodForSelector:shared])(workspace, shared) : nil;
    BOOL opened = [manager respondsToSelector:open] && ((BOOL (*)(id, SEL, id))[manager methodForSelector:open])(manager, open, bundle);
    if (!opened)
        [self tell:@"開けません" message:@"このiPhoneには入っていないアプリです。"];
}

#pragma mark Safari

- (void)web:(NSString *)action address:(NSString *)address {
    if ([action isEqualToString:@"show"]) {
        if (!_web) {
            // Retro OSの画面(320×480)の中の、アドレス欄と下のバーの間に重ねる
            CGSize size = self.view.bounds.size;
            _web = [[UIWebView alloc] initWithFrame:CGRectMake(size.width / 2 - 160, size.height / 2 - 160, 320, 356)];
            _web.scalesPageToFit = YES;
            _web.delegate = self;
            [self.view addSubview:_web];
        }
        _web.hidden = NO;
    } else if ([action isEqualToString:@"hide"]) {
        _web.hidden = YES;
        [_web stopLoading];
    } else if ([action isEqualToString:@"go"]) {
        NSURL *url = [NSURL URLWithString:address ?: @""];
        if (!url)
            url = [NSURL URLWithString:[address stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet URLFragmentAllowedCharacterSet]]];
        if (url)
            [_web loadRequest:[NSURLRequest requestWithURL:url]];
        else
            [self tell:@"ページを開けません" message:@"アドレスが正しくありません。"];
    } else if ([action isEqualToString:@"back"]) {
        [_web goBack];
    } else if ([action isEqualToString:@"forward"]) {
        [_web goForward];
    } else if ([action isEqualToString:@"reload"]) {
        [_web reload];
    }
}

- (void)webViewDidFinishLoad:(UIWebView *)webView {
    if (webView != _web || _web.hidden)
        return;
    NSString *title = [_web stringByEvaluatingJavaScriptFromString:@"document.title"];
    [self run:[NSString stringWithFormat:@"OS.webPage && OS.webPage(%@, %@)", [self quote:title], [self quote:_web.request.URL.absoluteString]]];
}

- (void)webView:(UIWebView *)webView didFailLoadWithError:(NSError *)error {
    // 読み込みのやり直しや、別のアプリへの移動で出るものは知らせない
    if (webView == _web && !_web.hidden && error.code != NSURLErrorCancelled && error.code != 102)
        [self tell:@"ページを開けません" message:error.localizedDescription];
}

@end

@interface RTAppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation RTAppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    self.window.rootViewController = [RTViewController new];
    [self.window makeKeyAndVisible];
    return YES;
}

@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, @"RTAppDelegate");
    }
}
