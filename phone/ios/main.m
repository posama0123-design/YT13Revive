// NetPhone: PCのブラウザやほかのiPhoneと、架空の番号で通話するアプリ（iPhone 4s / iOS 9用）
#import <AudioToolbox/AudioToolbox.h>
#import <UIKit/UIKit.h>
#import "NPAudio.h"
#import "NPSocket.h"

typedef NS_ENUM(NSInteger, NPState) { NPOffline, NPIdle, NPPreparing, NPCalling, NPRinging, NPTalking };

static NSString *const NPServerKey = @"server", *const NPTokenKey = @"token";
static const NSUInteger NPDigits = 7;

static UIColor *NPColor(int rgb) {
    return [UIColor colorWithRed:(rgb >> 16 & 255) / 255.0 green:(rgb >> 8 & 255) / 255.0 blue:(rgb & 255) / 255.0 alpha:1];
}

static NSString *NPPretty(NSString *number) {
    return number.length > 3 ? [NSString stringWithFormat:@"%@-%@", [number substringToIndex:3], [number substringFromIndex:3]]
                             : number;
}

@interface NPViewController : UIViewController <NPSocketDelegate>
@end

@implementation NPViewController {
    NPSocket *_socket;
    NPAudio *_audio;
    NPState _state;
    NSString *_entry, *_peer, *_note, *_address;
    NSDate *_started;
    NSTimer *_ringer, *_clock;
    BOOL _speaker, _replaced;
    NSTimeInterval _retry;

    UILabel *_mine, *_display, *_status;
    UIView *_screen;
    UIButton *_call, *_erase, *_answer, *_hangup, *_mute, *_speakerButton;
}

#pragma mark 画面の組み立て

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleLightContent;
}

- (UILabel *)label:(CGRect)frame font:(UIFont *)font color:(int)color align:(NSTextAlignment)align in:(UIView *)parent {
    UILabel *label = [[UILabel alloc] initWithFrame:frame];
    label.font = font;
    label.textColor = NPColor(color);
    label.textAlignment = align;
    label.adjustsFontSizeToFitWidth = YES;
    label.minimumScaleFactor = 0.6;
    [parent addSubview:label];
    return label;
}

- (UIButton *)button:(NSString *)title frame:(CGRect)frame color:(int)color text:(int)text action:(SEL)action {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeCustom];
    button.frame = frame;
    button.backgroundColor = NPColor(color);
    button.layer.cornerRadius = 10;
    button.titleLabel.font = [UIFont boldSystemFontOfSize:17];
    [button setTitle:title forState:UIControlStateNormal];
    [button setTitleColor:NPColor(text) forState:UIControlStateNormal];
    [button setTitleColor:[NPColor(text) colorWithAlphaComponent:0.4] forState:UIControlStateHighlighted];
    [button setTitleColor:[NPColor(text) colorWithAlphaComponent:0.5] forState:UIControlStateDisabled];
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [self.view addSubview:button];
    return button;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = NPColor(0x2c8457);
    CGSize size = self.view.bounds.size;
    CGFloat width = 288, left = (size.width - width) / 2, top = MAX(26, (size.height - 444) / 2);
    CGFloat third = (width - 20) / 3, half = (width - 10) / 2;

    [self label:CGRectMake(left, top, 90, 26) font:[UIFont systemFontOfSize:13] color:0xf2f8f4 align:NSTextAlignmentLeft in:self.view].text = @"あなたの番号";
    _mine = [self label:CGRectMake(left + 90, top, 130, 26) font:[UIFont fontWithName:@"Menlo-Bold" size:21] color:0xffffff align:NSTextAlignmentLeft in:self.view];
    _mine.text = @"---";
    UIButton *settings = [self button:@"接続先" frame:CGRectMake(left + width - 60, top - 4, 60, 34) color:0x1d5f3d text:0xffffff action:@selector(askServer)];
    settings.titleLabel.font = [UIFont boldSystemFontOfSize:13];

    _screen = [[UIView alloc] initWithFrame:CGRectMake(left, top + 38, width, 82)];
    _screen.layer.cornerRadius = 8;
    [self.view addSubview:_screen];
    _display = [self label:CGRectMake(12, 6, width - 24, 38) font:[UIFont fontWithName:@"Menlo-Bold" size:31] color:0x17251b align:NSTextAlignmentRight in:_screen];
    _status = [self label:CGRectMake(12, 44, width - 24, 34) font:[UIFont systemFontOfSize:13] color:0x17251b align:NSTextAlignmentLeft in:_screen];
    _status.numberOfLines = 2;

    NSString *keys = @"123456789*0#";
    for (NSUInteger i = 0; i < keys.length; i++) {
        CGRect frame = CGRectMake(left + (third + 10) * (i % 3), top + 132 + 58 * (i / 3), third, 50);
        UIButton *key = [self button:[keys substringWithRange:NSMakeRange(i, 1)] frame:frame color:0xeef1ef text:0x17251b action:@selector(press:)];
        key.titleLabel.font = [UIFont fontWithName:@"Menlo-Bold" size:23];
    }
    CGRect one = CGRectMake(left, top + 372, half, 52), two = CGRectMake(left + half + 10, top + 372, half, 52);
    _call = [self button:@"かける" frame:one color:0x1d6fd1 text:0xffffff action:@selector(call)];
    _erase = [self button:@"1文字消す" frame:two color:0x1d5f3d text:0xffffff action:@selector(erase)];
    _answer = [self button:@"出る" frame:one color:0x1d6fd1 text:0xffffff action:@selector(answer)];
    _hangup = [self button:@"切る" frame:two color:0xc5342a text:0xffffff action:@selector(hangup)];
    CGFloat quarter = (half - 6) / 2;
    _mute = [self button:@"消音" frame:CGRectMake(left, top + 372, quarter, 52) color:0x1d5f3d text:0xffffff action:@selector(toggleMute)];
    _speakerButton = [self button:@"スピーカー" frame:CGRectMake(left + quarter + 6, top + 372, quarter, 52) color:0x1d5f3d text:0xffffff action:@selector(toggleSpeaker)];
    for (UIButton *small in @[ _mute, _speakerButton ])
        small.titleLabel.font = [UIFont boldSystemFontOfSize:12];

    _entry = @"";
    _peer = @"";
    _retry = 2;
    _audio = [NPAudio new];
    _clock = [NSTimer scheduledTimerWithTimeInterval:1 target:self selector:@selector(tick) userInfo:nil repeats:YES];
    [self enter:NPOffline note:@"サーバーを探しています"];
    [self connect];
}

- (void)tick {
    if (_state == NPTalking)
        [self draw];
}

- (void)draw {
    BOOL waiting = _state == NPIdle || _state == NPOffline;
    _display.text = NPPretty(waiting ? _entry : _peer);
    _call.hidden = _erase.hidden = !waiting;
    _call.enabled = _state == NPIdle;
    _answer.hidden = _state != NPRinging;
    _hangup.hidden = waiting;
    _mute.hidden = _speakerButton.hidden = _state != NPTalking;
    [_hangup setTitle:_state == NPRinging ? @"出ない" : @"切る" forState:UIControlStateNormal];
    _mute.backgroundColor = NPColor(_audio.muted ? 0xc58a1a : 0x1d5f3d);
    _speakerButton.backgroundColor = NPColor(_speaker ? 0xc58a1a : 0x1d5f3d);
    _screen.backgroundColor = NPColor(_state == NPRinging ? 0xffe28a : 0xc9d6bd);

    int seconds = _started ? (int)-_started.timeIntervalSinceNow : 0;
    switch (_state) {
        case NPOffline: _status.text = _note ?: @"サーバーに接続しています"; break;
        case NPIdle: _status.text = _note ?: @"番号を押して「かける」を押してください"; break;
        case NPPreparing: _status.text = @"マイクを準備しています"; break;
        case NPCalling: _status.text = @"呼び出しています"; break;
        case NPRinging: _status.text = @"電話がかかってきました"; break;
        case NPTalking:
            _status.text = [NSString stringWithFormat:@"通話中 %d:%02d%@", seconds / 60, seconds % 60,
                _audio.muted ? @"（こちらの声は消えています）" : @""];
            break;
    }
}

- (void)enter:(NPState)state note:(NSString *)note {
    _state = state;
    _note = note;
    if (state == NPRinging && !_ringer) {
        _ringer = [NSTimer scheduledTimerWithTimeInterval:2.5 target:self selector:@selector(ring) userInfo:nil repeats:YES];
        [self ring];
    } else if (state != NPRinging) {
        [_ringer invalidate];
        _ringer = nil;
    }
    if (state == NPIdle || state == NPOffline || state == NPRinging)
        [self stopAudio];
    // 通話中は画面を消さず、耳に当てたら画面を暗くする
    [UIApplication sharedApplication].idleTimerDisabled = state >= NPPreparing;
    [UIDevice currentDevice].proximityMonitoringEnabled = state == NPTalking && !_speaker;
    [self draw];
}

- (void)ring {
    AudioServicesPlayAlertSound(1005);
}

#pragma mark 操作

- (void)press:(UIButton *)key {
    NSString *digit = [key titleForState:UIControlStateNormal];
    BOOL number = ![digit isEqualToString:@"*"] && ![digit isEqualToString:@"#"];
    if (_state <= NPIdle)   // 通話中は、音声の設定を乱さないよう鳴らさない
        AudioServicesPlaySystemSound(number ? 1200 + (SystemSoundID)digit.intValue : [digit isEqualToString:@"*"] ? 1210 : 1211);
    if (_state == NPIdle && number && _entry.length < NPDigits) {
        _entry = [_entry stringByAppendingString:digit];
        _note = nil;
        [self draw];
    }
}

- (void)erase {
    if (_entry.length)
        _entry = [_entry substringToIndex:_entry.length - 1];
    if (_state == NPIdle)
        _note = nil;
    [self draw];
}

- (void)call {
    if (_state != NPIdle)
        return;
    if (_entry.length != NPDigits) {
        [self enter:NPIdle note:@"7桁の番号を入れてください"];
        return;
    }
    _peer = _entry;
    [self enter:NPPreparing note:nil];
    [NPAudio askPermission:^(BOOL granted) {
        if (self->_state != NPPreparing)
            return;
        if (granted)
            [self->_socket sendMessage:@{ @"type": @"dial", @"number": self->_peer }];
        else
            [self enter:NPIdle note:@"設定 → プライバシー → マイク で、NetPhoneを許可してください"];
    }];
}

- (void)answer {
    if (_state != NPRinging)
        return;
    [NPAudio askPermission:^(BOOL granted) {
        if (self->_state != NPRinging)
            return;
        [self->_socket sendMessage:@{ @"type": granted ? @"answer" : @"hangup" }];
        if (!granted)
            [self enter:NPIdle note:@"設定 → プライバシー → マイク で、NetPhoneを許可してください"];
    }];
}

- (void)hangup {
    if (_state == NPPreparing)
        [self enter:NPIdle note:nil];
    // 許可の確認中にかけた合図が届いている場合もあるので、必ず切る合図を送る
    [_socket sendMessage:@{ @"type": @"hangup" }];
}

- (void)toggleMute {
    _audio.muted = !_audio.muted;
    [self draw];
}

- (void)toggleSpeaker {
    _speaker = !_speaker;
    [_audio useSpeaker:_speaker];
    [UIDevice currentDevice].proximityMonitoringEnabled = !_speaker;
    [self draw];
}

- (void)startAudio {
    NPSocket *socket = _socket;
    _audio.muted = NO;
    _speaker = NO;
    _audio.captured = ^(NSData *audio) { [socket sendAudio:audio]; };
    NSString *problem = [_audio start];
    if (problem) {
        [_socket sendMessage:@{ @"type": @"hangup" }];
        [self enter:NPIdle note:problem];
    }
}

- (void)stopAudio {
    [_audio stop];
    _audio.captured = nil;
    _started = nil;
}

#pragma mark 接続

- (void)connect {
    [_socket close];
    _socket = nil;
    NSString *saved = [[NSUserDefaults standardUserDefaults] stringForKey:NPServerKey];
    if (saved) {
        [self connectTo:saved];
        return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSString *found = NPDiscoverServer();
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self->_socket)
                return;
            if (found) {
                [self connectTo:found];
            } else {
                [self enter:NPOffline note:@"サーバーが見つかりません。「接続先」を押して入力してください"];
                [self retryLater];
            }
        });
    });
}

- (void)connectTo:(NSString *)address {
    _address = address;
    [self enter:NPOffline note:[NSString stringWithFormat:@"接続しています\n%@", address]];
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSString *token = [defaults stringForKey:NPTokenKey];
    if (!token) {
        token = [[NSUUID UUID].UUIDString stringByReplacingOccurrencesOfString:@"-" withString:@""];
        [defaults setObject:token forKey:NPTokenKey];
        [defaults synchronize];
    }
    _socket = [[NPSocket alloc] initWithDelegate:self];
    [_socket connectTo:address];
    [_socket sendMessage:@{ @"type": @"hello", @"token": token }];   // 接続ができしだい送られる
}

- (void)retryLater {
    [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(connect) object:nil];
    [self performSelector:@selector(connect) withObject:nil afterDelay:_retry];
    _retry = MIN(_retry * 2, 30);
}

- (void)askServer {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"接続先"
        message:@"同じWi-FiのPCなら「自動で探す」。外からなら https://○○.trycloudflare.com を入れます。"
        preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.text = self->_address;
        field.placeholder = @"192.168.0.10:8020";
        field.keyboardType = UIKeyboardTypeURL;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    __weak UIAlertController *weakAlert = alert;
    void (^use)(NSString *) = ^(NSString *address) {
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        if (address)
            [defaults setObject:address forKey:NPServerKey];
        else
            [defaults removeObjectForKey:NPServerKey];
        [defaults synchronize];
        self->_retry = 2;
        self->_replaced = NO;
        self->_mine.text = @"---";
        [self enter:NPOffline note:@"サーバーを探しています"];
        [self connect];
    };
    [alert addAction:[UIAlertAction actionWithTitle:@"この接続先を使う" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        NSString *address = NPCleanAddress(weakAlert.textFields.firstObject.text ?: @"");
        if (address) {
            use(address);
        } else {
            self->_note = @"接続先の形が正しくありません";
            [self draw];
        }
    }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"自動で探す" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) { use(nil); }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"やめる" style:UIAlertActionStyleCancel handler:nil]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)socketReceivedMessage:(NSDictionary *)message {
    NSString *type = message[@"type"], *number = message[@"number"];
    if (![type isKindOfClass:[NSString class]])
        return;
    if (![number isKindOfClass:[NSString class]])
        number = @"";
    if ([type isEqualToString:@"welcome"]) {
        _retry = 2;
        _mine.text = NPPretty(number);
        [self enter:NPIdle note:nil];
    } else if ([type isEqualToString:@"calling"]) {
        [self enter:NPCalling note:nil];
    } else if ([type isEqualToString:@"ringing"]) {
        _peer = number;
        [self enter:NPRinging note:nil];
        if ([UIApplication sharedApplication].applicationState != UIApplicationStateActive) {
            UILocalNotification *notice = [UILocalNotification new];
            notice.alertBody = [@"着信 " stringByAppendingString:NPPretty(number)];
            notice.soundName = UILocalNotificationDefaultSoundName;
            [[UIApplication sharedApplication] presentLocalNotificationNow:notice];
        }
    } else if ([type isEqualToString:@"connected"]) {
        _peer = number;
        _started = [NSDate date];
        [self enter:NPTalking note:nil];
        [self startAudio];
    } else if ([type isEqualToString:@"ended"]) {
        NSString *reason = [message[@"reason"] isKindOfClass:[NSString class]] ? message[@"reason"] : @"";
        NSDictionary *reasons = @{
            @"rejected": @"相手が電話に出ませんでした", @"busy": @"相手は話し中です",
            @"notfound": @"その番号は今つながっていません", @"timeout": @"応答がありませんでした",
            @"lost": @"接続が切れました", @"self": @"自分の番号にはかけられません"
        };
        [self enter:NPIdle note:reasons[reason] ?: @"通話が終わりました"];
    } else if ([type isEqualToString:@"replaced"]) {
        _replaced = YES;
    }
}

- (void)socketReceivedAudio:(NSData *)audio {
    [_audio play:audio];
}

- (void)socketClosed:(NSString *)reason {
    _socket = nil;
    [self enter:NPOffline note:reason];
    if (!_replaced)
        [self retryLater];
}

@end

@interface NPAppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation NPAppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    self.window.rootViewController = [NPViewController new];
    [self.window makeKeyAndVisible];
    [application registerUserNotificationSettings:
        [UIUserNotificationSettings settingsForTypes:UIUserNotificationTypeAlert | UIUserNotificationTypeSound categories:nil]];
    return YES;
}

@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, @"NPAppDelegate");
    }
}
