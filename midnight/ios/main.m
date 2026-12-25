// 真夜中オペレーターのiPhoneアプリ。PCのサーバーを探し、オペレーターの画面(web/op.html)を全画面で開く。
#import <UIKit/UIKit.h>
#import "../../common/LanSearch.h"

static NSString *const MNServerKey = @"server";
static const int MNPort = 8030;

/// 入力された接続先をURLにする。使えない形なら nil
static NSURL *MNPage(NSString *text) {
    text = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].lowercaseString;
    BOOL secure = [text hasPrefix:@"https://"] || [text rangeOfString:@".trycloudflare.com"].location != NSNotFound;
    for (NSString *prefix in @[ @"https://", @"http://" ])
        if ([text hasPrefix:prefix])
            text = [text substringFromIndex:prefix.length];
    text = [text componentsSeparatedByString:@"/"][0];
    NSCharacterSet *bad = [[NSCharacterSet characterSetWithCharactersInString:@"abcdefghijklmnopqrstuvwxyz0123456789.-:"] invertedSet];
    if (!text.length || [text rangeOfCharacterFromSet:bad].location != NSNotFound)
        return nil;
    if (!secure && [text rangeOfString:@":"].location == NSNotFound)
        text = [text stringByAppendingFormat:@":%d", MNPort];
    return [NSURL URLWithString:[NSString stringWithFormat:@"%@://%@/op", secure ? @"https" : @"http", text]];
}

@interface MNViewController : UIViewController <UIWebViewDelegate>
@end

@implementation MNViewController {
    UIWebView *_web;
    UIView *_cover;          // ページが開くまでの画面
    UILabel *_message;
    UIButton *_again, *_enter;
    BOOL _searching;
}

- (BOOL)prefersStatusBarHidden {
    return YES;
}

- (UIButton *)button:(NSString *)title y:(CGFloat)y action:(SEL)action {
    UIColor *amber = [UIColor colorWithRed:1 green:0.71 blue:0.24 alpha:1];
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.frame = CGRectMake(20, y, _cover.bounds.size.width - 40, 46);
    button.layer.borderWidth = 1;
    button.layer.borderColor = amber.CGColor;
    button.tintColor = amber;
    [button setTitle:title forState:UIControlStateNormal];
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [_cover addSubview:button];
    return button;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    UIColor *dark = [UIColor colorWithRed:0.04 green:0.03 blue:0 alpha:1];
    self.view.backgroundColor = dark;
    // ページ側に、アプリの中で開いていることを知らせる（「接続先を変える」を出すため）
    NSString *agent = [[UIWebView new] stringByEvaluatingJavaScriptFromString:@"navigator.userAgent"];
    [[NSUserDefaults standardUserDefaults] registerDefaults:@{ @"UserAgent": [agent stringByAppendingString:@" MidnightApp"] }];
    _web = [[UIWebView alloc] initWithFrame:self.view.bounds];
    _web.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _web.backgroundColor = dark;
    _web.opaque = NO;
    _web.delegate = self;
    _web.scrollView.scrollEnabled = NO;
    _web.dataDetectorTypes = UIDataDetectorTypeNone;
    _web.mediaPlaybackRequiresUserAction = NO;
    [self.view addSubview:_web];

    _cover = [[UIView alloc] initWithFrame:self.view.bounds];
    _cover.backgroundColor = dark;
    [self.view addSubview:_cover];
    CGFloat height = _cover.bounds.size.height;
    _message = [[UILabel alloc] initWithFrame:CGRectMake(20, height * 0.2, _cover.bounds.size.width - 40, 150)];
    _message.numberOfLines = 0;
    _message.textAlignment = NSTextAlignmentCenter;
    _message.textColor = [UIColor colorWithRed:1 green:0.71 blue:0.24 alpha:1];
    _message.font = [UIFont systemFontOfSize:16];
    [_cover addSubview:_message];
    _again = [self button:@"もう一度探す" y:height * 0.6 action:@selector(connect)];
    _enter = [self button:@"接続先を入力する" y:height * 0.6 + 58 action:@selector(askServer)];
    [self connect];
}

- (void)show:(NSString *)message buttons:(BOOL)buttons {
    _message.text = message;
    _again.hidden = _enter.hidden = !buttons;
    _cover.hidden = NO;
}

- (void)connect {
    NSString *saved = [[NSUserDefaults standardUserDefaults] stringForKey:MNServerKey];
    if (saved) {
        [self open:saved];
        return;
    }
    if (_searching)
        return;
    _searching = YES;
    [self show:@"監視室につないでいます…\n\n同じWi-FiのPCを探しています" buttons:NO];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSString *found = LanSearch(@"MIDNIGHT", MNPort);
        dispatch_async(dispatch_get_main_queue(), ^{
            self->_searching = NO;
            if (found)
                [self open:found];
            else
                [self show:@"PCのサーバーが見つかりません。\n\nPCで midnight フォルダの start.bat を動かし、同じWi-Fiにつないでください。" buttons:YES];
        });
    });
}

- (void)open:(NSString *)address {
    [self show:[@"監視室につないでいます…\n\n" stringByAppendingString:address] buttons:NO];
    NSURLRequest *request = [NSURLRequest requestWithURL:MNPage(address) cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:12];
    [_web loadRequest:request];
}

- (void)askServer {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"接続先"
        message:@"友達のサーバーなら https://○○.trycloudflare.com を入れます。" preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.text = [[NSUserDefaults standardUserDefaults] stringForKey:MNServerKey];
        field.placeholder = @"192.168.0.10:8030";
        field.keyboardType = UIKeyboardTypeURL;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    __weak UIAlertController *weakAlert = alert;
    void (^use)(NSString *) = ^(NSString *address) {
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        if (address)
            [defaults setObject:address forKey:MNServerKey];
        else
            [defaults removeObjectForKey:MNServerKey];
        [defaults synchronize];
        [self connect];
    };
    [alert addAction:[UIAlertAction actionWithTitle:@"この接続先を使う" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        NSString *text = weakAlert.textFields.firstObject.text ?: @"";
        if (MNPage(text))
            use(text);
        else
            [self show:@"接続先の形が正しくありません。" buttons:YES];
    }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"自動で探す" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) { use(nil); }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"やめる" style:UIAlertActionStyleCancel handler:nil]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (BOOL)webView:(UIWebView *)webView shouldStartLoadWithRequest:(NSURLRequest *)request navigationType:(UIWebViewNavigationType)type {
    if ([request.URL.scheme isEqualToString:@"midnight"]) {
        [self askServer];
        return NO;
    }
    return YES;
}

- (void)webViewDidFinishLoad:(UIWebView *)webView {
    // 別のサーバーのページやエラー画面を、ゲームとして出さない
    if ([[webView stringByEvaluatingJavaScriptFromString:@"typeof Midnight"] isEqualToString:@"function"])
        _cover.hidden = YES;
    else
        [self show:@"真夜中オペレーターのサーバーではないようです。" buttons:YES];
}

- (void)webView:(UIWebView *)webView didFailLoadWithError:(NSError *)error {
    if (error.code == NSURLErrorCancelled)
        return;
    [self show:[@"つながりませんでした。\n\n" stringByAppendingString:error.localizedDescription ?: @""] buttons:YES];
}

@end

@interface MNAppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation MNAppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    application.idleTimerDisabled = YES;   // 見張っている間に画面が消えないようにする
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    self.window.rootViewController = [MNViewController new];
    [self.window makeKeyAndVisible];
    return YES;
}

@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, @"MNAppDelegate");
    }
}
