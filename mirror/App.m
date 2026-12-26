// 「PCに映す」アプリ。PCを探し、送信の開始と停止を行う。送る本体はSpringBoardの中で動く。
#define DR_NAME "Mirror"
#define DR_VERSION "0.1.0"
#import "../common/RemoteLog.h"
#import "Shared.h"
#import <spawn.h>

@interface MRController : UIViewController
@end

@implementation MRController {
    int _stateToken;
    uint64_t _state;
    NSString *_address;      // 今回見つかったPC
    BOOL _searching;
    UIButton *_button, *_again;
    UILabel *_pc, *_status;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"PCに映す";
    self.view.backgroundColor = [UIColor whiteColor];
    self.edgesForExtendedLayout = UIRectEdgeNone;
    CGFloat width = self.view.bounds.size.width;

    _pc = [self label:CGRectMake(16, 14, width - 32, 42) size:15 color:[UIColor blackColor]];
    _button = [UIButton buttonWithType:UIButtonTypeCustom];
    _button.frame = CGRectMake(width / 2 - 60, 66, 120, 120);
    _button.layer.cornerRadius = 60;
    _button.titleLabel.font = [UIFont boldSystemFontOfSize:24];
    [_button addTarget:self action:@selector(pressed) forControlEvents:UIControlEventTouchUpInside];
    [self.view addSubview:_button];
    _status = [self label:CGRectMake(16, 194, width - 32, 74) size:14 color:[UIColor darkGrayColor]];

    _again = [UIButton buttonWithType:UIButtonTypeSystem];
    _again.frame = CGRectMake(16, 270, width - 32, 36);
    [_again setTitle:@"PCを探し直す" forState:UIControlStateNormal];
    [_again addTarget:self action:@selector(search) forControlEvents:UIControlEventTouchUpInside];
    [self.view addSubview:_again];

    UILabel *note = [self label:CGRectMake(16, 308, width - 32, 88) size:12 color:[UIColor grayColor]];
    note.text = @"画面に出るものは、通知やメッセージも全部映ります。同じWi-Fiの中を暗号化せずに送るので、"
                 "パスワードを入れるときは止めてください。画面を消すか、上の赤い印を押すと止まります。";

    __weak MRController *weakSelf = self;
    notify_register_dispatch(MR_STATE, &_stateToken, dispatch_get_main_queue(), ^(int token) { [weakSelf refresh]; });
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(refresh)
                                                 name:UIApplicationDidBecomeActiveNotification object:nil];
    [self search];
}

- (UILabel *)label:(CGRect)frame size:(CGFloat)size color:(UIColor *)color {
    UILabel *label = [[UILabel alloc] initWithFrame:frame];
    label.font = [UIFont systemFontOfSize:size];
    label.textColor = color;
    label.textAlignment = NSTextAlignmentCenter;
    label.numberOfLines = 0;
    [self.view addSubview:label];
    return label;
}

- (void)search {
    if (_searching)
        return;
    _searching = YES;
    _address = nil;
    [self refresh];
    dispatch_async(DRQueue(), ^{
        memset(&DRPC, 0, sizeof(DRPC));
        DRLastSearch = nil;
        char text[INET_ADDRSTRLEN] = {0};
        NSString *found = DRFindPC() && inet_ntop(AF_INET, &DRPC.sin_addr, text, sizeof(text)) ? @(text) : nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            self->_searching = NO;
            self->_address = found;
            [self refresh];
        });
    });
}

- (void)refresh {
    _state = MRMissing;
    notify_get_state(_stateToken, &_state);
    BOOL busy = _state == MRConnecting || _state == MRSending, ready = _state != MRMissing;
    _pc.text = _searching ? @"PCを探しています…" : _address ? [NSString stringWithFormat:@"送り先のPC: %@", _address]
        : @"PCが見つかりません。PCで start.bat を開き、同じWi-Fiにつないでください。";
    _button.enabled = !ready || busy || _address;
    _button.backgroundColor = !_button.enabled ? [UIColor lightGrayColor]
        : busy ? [UIColor colorWithRed:1 green:0.23 blue:0.19 alpha:1] : [UIColor colorWithRed:0 green:0.48 blue:1 alpha:1];
    [_button setTitle:!ready ? @"準備" : busy ? @"停止" : @"開始" forState:UIControlStateNormal];
    _again.enabled = !_searching && !busy;
    switch (_state) {
        case MRMissing: _status.text = @"本体がまだ動いていません。「準備」を押すとホーム画面を再起動します。"; break;
        case MRConnecting: _status.text = @"PCに接続しています"; break;
        case MRSending: _status.text = @"PCに表示中です。PCのブラウザで次を開いてください。\nhttp://127.0.0.1:8013/screen"; break;
        case MRUnreachable: _status.text = @"PCに届きませんでした。サーバーが新しい版か、開いたままかを確かめてください。"; break;
        case MRNoImage: _status.text = @"画面を取り込めませんでした。"; break;
        default: _status.text = @"「開始」を押すと、この画面がPCに映ります。"; break;
    }
}

- (void)pressed {
    if (_state == MRMissing) {
        pid_t child;
        char *arguments[] = { "killall", "SpringBoard", NULL };
        if (posix_spawn(&child, "/usr/bin/killall", NULL, NULL, arguments, NULL) != 0)
            _status.text = @"自動で再起動できませんでした。リスプリングしてください。";
        return;
    }
    // ここに表示して確かめてもらったPCにだけ送る
    if (_address)
        [@{ MR_ADDRESS: _address } writeToFile:MR_SETTINGS atomically:YES];
    notify_post(MR_TOGGLE);
}

@end

@interface MRAppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation MRAppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    self.window.rootViewController = [[UINavigationController alloc] initWithRootViewController:[MRController new]];
    [self.window makeKeyAndVisible];
    return YES;
}

@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, @"MRAppDelegate");
    }
}
