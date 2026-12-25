// NetPhone: PCのブラウザやほかのiPhoneと、架空の番号で通話するアプリ（iPhone 4s / iOS 9用）
// 見た目はiOS 9の電話アプリに合わせている。
#import <AudioToolbox/AudioToolbox.h>
#import <UIKit/UIKit.h>
#import "NPAudio.h"
#import "NPSocket.h"

typedef NS_ENUM(NSInteger, NPState) { NPOffline, NPIdle, NPPreparing, NPCalling, NPRinging, NPTalking };

static NSString *const NPServerKey = @"server", *const NPTokenKey = @"token", *const NPCallsKey = @"calls";
static const NSUInteger NPDigits = 7;

// ブラウザ版(phone/web/index.html)と同じ図形。24×24の枠に M・L・C・Z だけで描いている
static NSString *const NPHandset = @"M5.2 3.6 L8.4 3 L10.4 8 L8 9.9 C9.4 12.8 11.2 14.6 14.1 16 L16 13.6 L21 15.6 L20.4 18.8 C20 20.4 19 21 17.6 21 C9.8 20.6 3.4 14.2 3 6.4 C3 5 3.6 4 5.2 3.6 Z";
static NSString *const NPErase = @"M8 5 L20 5 C21 5 21.5 5.5 21.5 6.5 L21.5 17.5 C21.5 18.5 21 19 20 19 L8 19 L2 12 Z M11.5 9 L17.5 15 M17.5 9 L11.5 15";
static NSString *const NPClock = @"M21 12 C21 17 17 21 12 21 C7 21 3 17 3 12 C3 7 7 3 12 3 C17 3 21 7 21 12 Z M12 6.5 L12 12 L16 14";
static NSString *const NPDots = @"M5 5 L5 5 M12 5 L12 5 M19 5 L19 5 M5 12 L5 12 M12 12 L12 12 M19 12 L19 12 M5 19 L5 19 M12 19 L12 19 M19 19 L19 19";
static NSString *const NPMute = @"M12 3 C10.3 3 9 4.3 9 6 L9 11 C9 12.7 10.3 14 12 14 C13.7 14 15 12.7 15 11 L15 6 C15 4.3 13.7 3 12 3 Z M5.5 11 C5.5 14.8 8.2 17.5 12 17.5 C15.8 17.5 18.5 14.8 18.5 11 M12 17.5 L12 21 M4 3 L20 21";
static NSString *const NPSpeaker = @"M4 9 L8 9 L13 5 L13 19 L8 15 L4 15 Z M16 9 C17.3 10.7 17.3 13.3 16 15 M18.5 6.5 C21.3 9.5 21.3 14.5 18.5 17.5";

static UIColor *NPColor(int rgb) {
    return [UIColor colorWithRed:(rgb >> 16 & 255) / 255.0 green:(rgb >> 8 & 255) / 255.0 blue:(rgb & 255) / 255.0 alpha:1];
}

static UIBezierPath *NPPath(NSString *shape) {
    UIBezierPath *path = [UIBezierPath bezierPath];
    NSScanner *scanner = [NSScanner scannerWithString:shape];
    NSCharacterSet *commands = [NSCharacterSet characterSetWithCharactersInString:@"MLCZ"];
    NSString *command = nil;
    while ([scanner scanCharactersFromSet:commands intoString:&command]) {
        if ([command hasPrefix:@"Z"])
            [path closePath];
        unichar kind = [command characterAtIndex:command.length - 1];
        double v[6] = {0};
        for (int i = 0; i < (kind == 'C' ? 6 : kind == 'Z' ? 0 : 2); i++)
            [scanner scanDouble:&v[i]];
        if (kind == 'M')
            [path moveToPoint:CGPointMake(v[0], v[1])];
        else if (kind == 'L')
            [path addLineToPoint:CGPointMake(v[0], v[1])];
        else if (kind == 'C')
            [path addCurveToPoint:CGPointMake(v[4], v[5]) controlPoint1:CGPointMake(v[0], v[1]) controlPoint2:CGPointMake(v[2], v[3])];
    }
    return path;
}

/// 図形を画像にする。色は表示する側の tintColor で決まる
static UIImage *NPIcon(NSString *shape, CGFloat size, CGFloat line, BOOL fill, CGFloat degrees) {
    UIGraphicsBeginImageContextWithOptions(CGSizeMake(size, size), NO, 0);
    CGContextRef context = UIGraphicsGetCurrentContext();
    CGContextTranslateCTM(context, size / 2, size / 2);
    CGContextRotateCTM(context, degrees * M_PI / 180);
    CGContextScaleCTM(context, size / 24, size / 24);
    CGContextTranslateCTM(context, -12, -12);
    UIBezierPath *path = NPPath(shape);
    path.lineWidth = line;
    path.lineCapStyle = kCGLineCapRound;
    path.lineJoinStyle = kCGLineJoinRound;
    [[UIColor blackColor] set];
    if (fill)
        [path fill];
    [path stroke];
    UIImage *image = UIGraphicsGetImageFromCurrentImageContext();
    UIGraphicsEndImageContext();
    return [image imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate];
}

static NSString *NPPretty(NSString *number) {
    return number.length > 3 ? [NSString stringWithFormat:@"%@-%@", [number substringToIndex:3], [number substringFromIndex:3]]
                             : number;
}

/// 丸いキー。押している間だけ灰色になる
@interface NPKey : UIButton
@end

@implementation NPKey

- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.backgroundColor = highlighted ? NPColor(0xd1d1d6) : [UIColor clearColor];
}

@end

@interface NPViewController : UIViewController <NPSocketDelegate, UITabBarDelegate, UITableViewDataSource, UITableViewDelegate>
@end

@implementation NPViewController {
    NPSocket *_socket;
    NPAudio *_audio;
    NPState _state;
    NSString *_entry, *_peer, *_number, *_note, *_address;
    NSDate *_started;
    NSTimer *_ringer, *_clock;
    BOOL _speaker, _replaced;
    NSTimeInterval _retry;
    NSMutableDictionary *_current;     // 今の通話の記録。終わったら履歴に移す
    NSArray *_calls;

    UIView *_pad, *_history, *_talk;
    UILabel *_mine, *_display, *_status, *_talkNumber, *_talkState, *_endName, *_none;
    UIButton *_call, *_erase, *_answer, *_hangup, *_mute, *_speakerButton, *_clear;
    UILabel *_answerName, *_muteName, *_speakerName;
    UITableView *_table;
    UITabBar *_tabs;
}

#pragma mark 画面の組み立て

- (UIStatusBarStyle)preferredStatusBarStyle {
    return _state >= NPPreparing ? UIStatusBarStyleLightContent : UIStatusBarStyleDefault;
}

- (UILabel *)label:(NSString *)text at:(CGRect)frame size:(CGFloat)size weight:(CGFloat)weight color:(UIColor *)color in:(UIView *)parent {
    UILabel *label = [[UILabel alloc] initWithFrame:frame];
    label.text = text;
    label.font = [UIFont systemFontOfSize:size weight:weight];
    label.textColor = color;
    label.textAlignment = NSTextAlignmentCenter;
    label.adjustsFontSizeToFitWidth = YES;
    label.minimumScaleFactor = 0.6;
    [parent addSubview:label];
    return label;
}

- (UIButton *)textButton:(NSString *)title at:(CGRect)frame size:(CGFloat)size action:(SEL)action in:(UIView *)parent {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.frame = frame;
    button.titleLabel.font = [UIFont systemFontOfSize:size];
    [button setTitle:title forState:UIControlStateNormal];
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [parent addSubview:button];
    return button;
}

/// 丸いボタン。color が nil なら枠だけ
- (UIButton *)round:(UIImage *)icon center:(CGPoint)center size:(CGFloat)size color:(UIColor *)color name:(NSString *)name
             action:(SEL)action in:(UIView *)parent {
    UIButton *button = [UIButton buttonWithType:color ? UIButtonTypeSystem : UIButtonTypeCustom];
    button.frame = CGRectMake(center.x - size / 2, center.y - size / 2, size, size);
    button.layer.cornerRadius = size / 2;
    button.backgroundColor = color;
    button.tintColor = [UIColor whiteColor];
    if (!color) {
        button.layer.borderWidth = 0.5;
        button.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.8].CGColor;
    }
    [button setImage:icon forState:UIControlStateNormal];
    button.accessibilityLabel = name;
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [parent addSubview:button];
    return button;
}

- (UILabel *)nameUnder:(UIButton *)button text:(NSString *)text {
    CGRect frame = CGRectMake(CGRectGetMidX(button.frame) - 50, CGRectGetMaxY(button.frame) + 5, 100, 20);
    return [self label:text at:frame size:13 weight:UIFontWeightRegular color:[UIColor whiteColor] in:button.superview];
}

- (void)buildPad:(CGRect)frame {
    _pad = [[UIView alloc] initWithFrame:frame];
    [self.view addSubview:_pad];
    CGFloat width = frame.size.width, middle = width / 2;
    // 4sの画面(縦480)を基準に、余った高さをキーの大きさと間隔に回す
    CGFloat extra = MIN(MAX(0, frame.size.height - 431), 100);
    CGFloat key = 60 + extra * 0.12, step = key + 5 + extra * 0.07, across = key + 28, first = 92 + extra * 0.2;

    _mine = [self label:@"自分の番号: ---" at:CGRectMake(70, 21, width - 140, 18) size:13 weight:UIFontWeightRegular color:[UIColor blackColor] in:_pad];
    [self textButton:@"接続先" at:CGRectMake(6, 16, 60, 28) size:14 action:@selector(askServer) in:_pad];
    _display = [self label:@"" at:CGRectMake(20, 39, width - 40, 38) size:34 weight:UIFontWeightLight color:[UIColor blackColor] in:_pad];
    _status = [self label:@"" at:CGRectMake(8, 76, width - 16, 15) size:12 weight:UIFontWeightRegular color:NPColor(0x8e8e93) in:_pad];

    NSArray *keys = @[ @"1", @"2 ABC", @"3 DEF", @"4 GHI", @"5 JKL", @"6 MNO", @"7 PQRS", @"8 TUV", @"9 WXYZ", @"*", @"0 +", @"#" ];
    for (NSUInteger i = 0; i < keys.count; i++) {
        NSArray *parts = [keys[i] componentsSeparatedByString:@" "];
        NPKey *button = [NPKey buttonWithType:UIButtonTypeCustom];
        button.frame = CGRectMake(middle + ((int)(i % 3) - 1) * across - key / 2, first + step * (i / 3), key, key);
        button.layer.cornerRadius = key / 2;
        button.layer.borderWidth = 0.5;
        button.layer.borderColor = NPColor(0x8e8e93).CGColor;
        button.accessibilityLabel = parts[0];
        [button addTarget:self action:@selector(press:) forControlEvents:UIControlEventTouchDown];
        BOOL sign = [parts[0] isEqualToString:@"*"] || [parts[0] isEqualToString:@"#"];
        [self label:parts[0] at:CGRectMake(0, sign ? 0 : key * 0.1, key, sign ? key : key * 0.58) size:sign ? 34 : 30
             weight:UIFontWeightLight color:[UIColor blackColor] in:button];
        if (parts.count > 1)
            [self label:parts[1] at:CGRectMake(0, key * 0.65, key, 12) size:9 weight:UIFontWeightRegular color:[UIColor blackColor] in:button];
        [_pad addSubview:button];
    }
    CGFloat bottom = first + step * 4 + key / 2;
    _call = [self round:NPIcon(NPHandset, 32, 1, YES, 0) center:CGPointMake(middle, bottom) size:key color:NPColor(0x4cd964)
                   name:@"発信" action:@selector(call) in:_pad];
    _erase = [UIButton buttonWithType:UIButtonTypeSystem];
    _erase.frame = CGRectMake(middle + across - 25, bottom - 25, 50, 50);
    _erase.tintColor = NPColor(0x8e8e93);
    _erase.accessibilityLabel = @"1文字消す";
    [_erase setImage:NPIcon(NPErase, 28, 1.5, NO, 0) forState:UIControlStateNormal];
    [_erase addTarget:self action:@selector(erase) forControlEvents:UIControlEventTouchUpInside];
    [_pad addSubview:_erase];
}

- (void)buildHistory:(CGRect)frame {
    _history = [[UIView alloc] initWithFrame:frame];
    _history.hidden = YES;
    [self.view addSubview:_history];
    CGFloat width = frame.size.width;
    UIView *bar = [[UIView alloc] initWithFrame:CGRectMake(0, 0, width, 64)];
    bar.backgroundColor = NPColor(0xf7f7f7);
    [_history addSubview:bar];
    UIView *line = [[UIView alloc] initWithFrame:CGRectMake(0, 63.5, width, 0.5)];
    line.backgroundColor = NPColor(0xb2b2b2);
    [bar addSubview:line];
    [self label:@"履歴" at:CGRectMake(80, 20, width - 160, 44) size:17 weight:UIFontWeightSemibold color:[UIColor blackColor] in:bar];
    _clear = [self textButton:@"消去" at:CGRectMake(width - 66, 20, 60, 44) size:17 action:@selector(clearCalls) in:bar];
    _table = [[UITableView alloc] initWithFrame:CGRectMake(0, 64, width, frame.size.height - 64) style:UITableViewStylePlain];
    _table.rowHeight = 50;
    _table.dataSource = self;
    _table.delegate = self;
    _table.tableFooterView = [UIView new];
    [_history addSubview:_table];
    _none = [self label:@"履歴はありません" at:CGRectMake(20, frame.size.height / 2, width - 40, 30) size:20 weight:UIFontWeightRegular
                  color:NPColor(0x8e8e93) in:_history];
}

- (void)buildTalk {
    CGSize size = self.view.bounds.size;
    _talk = [[UIView alloc] initWithFrame:self.view.bounds];
    CAGradientLayer *background = [CAGradientLayer layer];
    background.frame = _talk.bounds;
    background.colors = @[ (id)NPColor(0x46586b).CGColor, (id)NPColor(0x26323f).CGColor, (id)NPColor(0x10161d).CGColor ];
    [_talk.layer addSublayer:background];
    _talk.hidden = YES;
    [self.view addSubview:_talk];

    UIColor *white = [UIColor whiteColor], *red = NPColor(0xff3b30);
    CGFloat middle = size.width / 2, center = size.height * 0.48, bottom = size.height - 84;
    _talkNumber = [self label:@"" at:CGRectMake(10, 48, size.width - 20, 44) size:35 weight:UIFontWeightLight color:white in:_talk];
    _talkState = [self label:@"" at:CGRectMake(10, 92, size.width - 20, 24) size:17 weight:UIFontWeightLight color:white in:_talk];
    _mute = [self round:NPIcon(NPMute, 32, 1.4, NO, 0) center:CGPointMake(middle - 54, center) size:70 color:nil name:@"消音" action:@selector(toggleMute) in:_talk];
    _speakerButton = [self round:NPIcon(NPSpeaker, 32, 1.4, NO, 0) center:CGPointMake(middle + 54, center) size:70 color:nil name:@"スピーカー" action:@selector(toggleSpeaker) in:_talk];
    _muteName = [self nameUnder:_mute text:@"消音"];
    _speakerName = [self nameUnder:_speakerButton text:@"スピーカー"];
    _hangup = [self round:NPIcon(NPHandset, 34, 1, YES, 135) center:CGPointMake(middle, bottom) size:70 color:red name:@"終了" action:@selector(hangup) in:_talk];
    _endName = [self nameUnder:_hangup text:@"終了"];
    _answer = [self round:NPIcon(NPHandset, 34, 1, YES, 0) center:CGPointMake(middle + 80, bottom) size:70 color:NPColor(0x4cd964) name:@"応答" action:@selector(answer) in:_talk];
    _answerName = [self nameUnder:_answer text:@"応答"];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor whiteColor];
    CGSize size = self.view.bounds.size;
    CGRect area = CGRectMake(0, 0, size.width, size.height - 49);
    [self buildPad:area];
    [self buildHistory:area];

    _tabs = [[UITabBar alloc] initWithFrame:CGRectMake(0, size.height - 49, size.width, 49)];
    _tabs.items = @[ [[UITabBarItem alloc] initWithTitle:@"履歴" image:NPIcon(NPClock, 26, 1.6, NO, 0) tag:0],
                     [[UITabBarItem alloc] initWithTitle:@"キーパッド" image:NPIcon(NPDots, 26, 4.2, NO, 0) tag:1] ];
    _tabs.delegate = self;
    [self.view addSubview:_tabs];
    [self buildTalk];

    _entry = @"";
    _peer = @"";
    _retry = 2;
    _calls = [[NSUserDefaults standardUserDefaults] arrayForKey:NPCallsKey] ?: @[];
    _audio = [NPAudio new];
    _clock = [NSTimer scheduledTimerWithTimeInterval:1 target:self selector:@selector(tick) userInfo:nil repeats:YES];
    [self showTab:1];
    [self enter:NPOffline note:@"サーバーを探しています"];
    [self connect];
}

- (void)tick {
    if (_state == NPTalking)
        [self draw];
}

- (void)draw {
    BOOL ringing = _state == NPRinging, talking = _state == NPTalking;
    _mine.text = [@"自分の番号: " stringByAppendingString:_number ? NPPretty(_number) : @"---"];
    _display.text = NPPretty(_entry);
    _status.text = _note ?: (_state == NPOffline ? @"サーバーに接続しています" : @"");
    _erase.hidden = _entry.length == 0;
    _call.enabled = _state == NPIdle;
    _call.alpha = _call.enabled ? 1 : 0.4;

    _talk.hidden = _state < NPPreparing;
    _talkNumber.text = NPPretty(_peer);
    _answer.hidden = _answerName.hidden = !ringing;
    _mute.hidden = _muteName.hidden = _speakerButton.hidden = _speakerName.hidden = !talking;
    _endName.text = ringing ? @"拒否" : @"終了";
    _hangup.accessibilityLabel = _endName.text;
    CGFloat middle = _talk.bounds.size.width / 2 - (ringing ? 80 : 0);
    _hangup.center = CGPointMake(middle, _hangup.center.y);
    _endName.center = CGPointMake(middle, _endName.center.y);
    [self mark:_mute on:_audio.muted];
    [self mark:_speakerButton on:_speaker];

    int seconds = _started ? (int)-_started.timeIntervalSinceNow : 0;
    _talkState.text = ringing ? @"NetPhone 着信" : talking ? [NSString stringWithFormat:@"%d:%02d", seconds / 60, seconds % 60]
                    : _state == NPCalling ? @"呼び出し中…" : @"マイクを準備中…";
    [self setNeedsStatusBarAppearanceUpdate];
}

- (void)mark:(UIButton *)button on:(BOOL)on {
    button.backgroundColor = on ? [UIColor whiteColor] : [UIColor clearColor];
    button.tintColor = on ? NPColor(0x26323f) : [UIColor whiteColor];
}

#pragma mark 履歴（このiPhoneの中だけに残す）

- (void)showTab:(NSInteger)tab {
    _tabs.selectedItem = _tabs.items[(NSUInteger)tab];
    _pad.hidden = tab == 0;
    _history.hidden = tab == 1;
    [self drawCalls];
}

- (void)tabBar:(UITabBar *)tabBar didSelectItem:(UITabBarItem *)item {
    [self showTab:item.tag];
}

- (void)drawCalls {
    _none.hidden = _calls.count > 0;
    _clear.hidden = _calls.count == 0;
    [_table reloadData];
}

- (void)saveCalls:(NSArray *)calls {
    _calls = calls;
    [[NSUserDefaults standardUserDefaults] setObject:calls forKey:NPCallsKey];
    [self drawCalls];
}

- (void)clearCalls {
    [self saveCalls:@[]];
}

- (void)beginCall:(BOOL)incoming {
    _current = [@{ @"number": _peer, @"incoming": @(incoming), @"answered": @NO, @"at": [NSDate date] } mutableCopy];
}

- (void)finishCall {
    if (!_current)
        return;
    NSMutableArray *calls = [NSMutableArray arrayWithObject:[_current copy]];
    [calls addObjectsFromArray:_calls];
    _current = nil;
    [self saveCalls:[calls subarrayWithRange:NSMakeRange(0, MIN(calls.count, (NSUInteger)50))]];
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return (NSInteger)_calls.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)path {
    UITableViewCell *cell = [tableView dequeueReusableCellWithIdentifier:@"call"];
    UILabel *time = (UILabel *)cell.accessoryView;
    if (!cell) {
        cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:@"call"];
        cell.textLabel.font = [UIFont systemFontOfSize:17 weight:UIFontWeightSemibold];
        cell.detailTextLabel.font = [UIFont systemFontOfSize:12];
        cell.detailTextLabel.textColor = NPColor(0x8e8e93);
        time = [[UILabel alloc] initWithFrame:CGRectMake(0, 0, 60, 20)];
        time.font = [UIFont systemFontOfSize:14];
        time.textColor = NPColor(0x8e8e93);
        time.textAlignment = NSTextAlignmentRight;
        cell.accessoryView = time;
    }
    NSDictionary *call = _calls[(NSUInteger)path.row];
    BOOL incoming = [call[@"incoming"] boolValue], missed = incoming && ![call[@"answered"] boolValue];
    cell.textLabel.text = NPPretty(call[@"number"]);
    cell.textLabel.textColor = missed ? NPColor(0xff3b30) : [UIColor blackColor];
    cell.detailTextLabel.text = missed ? @"不在着信" : incoming ? @"着信" : @"発信";
    NSDateFormatter *format = [NSDateFormatter new];
    format.dateFormat = [[NSCalendar currentCalendar] isDateInToday:call[@"at"]] ? @"H:mm" : @"M/d";
    time.text = [format stringFromDate:call[@"at"]];
    return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)path {
    [tableView deselectRowAtIndexPath:path animated:YES];
    if (_state == NPIdle)
        _entry = _calls[(NSUInteger)path.row][@"number"];
    [self showTab:1];
    [self call];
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
    NSString *digit = key.accessibilityLabel;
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
        if (granted) {
            [self beginCall:NO];
            [self->_socket sendMessage:@{ @"type": @"dial", @"number": self->_peer }];
        } else
            [self enter:NPIdle note:@"設定のプライバシー → マイク で許可してください"];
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
            [self enter:NPIdle note:@"設定のプライバシー → マイク で許可してください"];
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
                [self enter:NPOffline note:@"サーバーが見つかりません（「接続先」から入力できます）"];
                [self retryLater];
            }
        });
    });
}

- (void)connectTo:(NSString *)address {
    _address = address;
    [self enter:NPOffline note:[@"接続しています: " stringByAppendingString:address]];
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
        self->_number = nil;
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
        _number = number;
        [self enter:NPIdle note:nil];
    } else if ([type isEqualToString:@"calling"]) {
        [self enter:NPCalling note:nil];
    } else if ([type isEqualToString:@"ringing"]) {
        _peer = number;
        [self beginCall:YES];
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
        _current[@"answered"] = @YES;
        [self enter:NPTalking note:nil];
        [self startAudio];
    } else if ([type isEqualToString:@"ended"]) {
        NSString *reason = [message[@"reason"] isKindOfClass:[NSString class]] ? message[@"reason"] : @"";
        NSDictionary *reasons = @{
            @"rejected": @"相手が電話に出ませんでした", @"busy": @"相手は話し中です",
            @"notfound": @"その番号は今つながっていません", @"timeout": @"応答がありませんでした",
            @"lost": @"接続が切れました", @"self": @"自分の番号にはかけられません"
        };
        [self finishCall];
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
    [self finishCall];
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
