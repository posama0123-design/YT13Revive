// 画面録画の本体。SpringBoardの中で動き、画面を取り込んでH.264の動画にする。
// 合図を受けるまでは何もしない。
#import "Shared.h"
#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <UIKit/UIKit.h>
#import <mach/mach.h>

// 公開されていない機能。iOS 9.3のSDKの定義に名前があることを確認している
extern void CARenderServerRenderDisplay(mach_port_t server, CFStringRef display, void *surface, int x, int y);
extern void *CVPixelBufferGetIOSurface(CVPixelBufferRef buffer);
extern UIImage *_UICreateScreenUIImage(void) NS_RETURNS_RETAINED;

static const long long SRNeeded = 300LL << 20, SRReserve = 150LL << 20;   // 始めるのに必要な空きと、残す空き

@interface SREngine : NSObject
@end

@implementation SREngine {
    int _stateToken, _toggleToken, _lockToken;
    int _state;
    NSDictionary *_settings;
    // 印。メインスレッドでだけ触る
    UIWindow *_window;
    UILabel *_label;
    NSTimer *_clock;
    int _count;
    CFAbsoluteTime _began;
    // 録画。_queueの中でだけ触る
    dispatch_queue_t _queue;
    dispatch_source_t _timer;
    AVAssetWriter *_writer;
    AVAssetWriterInput *_input;
    AVAssetWriterInputPixelBufferAdaptor *_adaptor;
    CMTime _start, _last;
    size_t _width, _height;
    int _frames, _empty;
    BOOL _slow;                 // 予備の取り込み方を使う
}

+ (instancetype)shared {
    static SREngine *engine;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ engine = [SREngine new]; });
    return engine;
}

- (instancetype)init {
    if ((self = [super init])) {
        _queue = dispatch_queue_create("screenrec.capture", DISPATCH_QUEUE_SERIAL);
        notify_register_check(SR_STATE, &_stateToken);
        __weak SREngine *weakSelf = self;
        notify_register_dispatch(SR_TOGGLE, &_toggleToken, dispatch_get_main_queue(), ^(int token) { [weakSelf toggle]; });
        // 画面を消したら、真っ黒な映像を録り続けないように止める
        notify_register_dispatch("com.apple.springboard.lockcomplete", &_lockToken, dispatch_get_main_queue(), ^(int token) {
            SREngine *engine = weakSelf;
            if (engine && (engine->_state == SRRecording || engine->_state == SRCountdown))
                [engine toggle];
        });
        [self enter:SRIdle];
    }
    return self;
}

- (void)enter:(int)state {
    _state = state;
    notify_set_state(_stateToken, (uint64_t)state);
    notify_post(SR_STATE);
}

- (void)toggle {
    if (_state == SRIdle)
        [self countdown];
    else if (_state == SRCountdown)
        [self finishWithMessage:@"やめました" problem:nil];
    else if (_state == SRRecording)
        [self stop];
}

#pragma mark 印（メインスレッド）

- (void)show:(NSString *)text {
    if (!_window) {
        CGFloat width = [UIScreen mainScreen].bounds.size.width;
        _window = [[UIWindow alloc] initWithFrame:CGRectMake(width / 2 - 45, 1, 90, 18)];
        _window.windowLevel = UIWindowLevelStatusBar + 1000;
        _window.backgroundColor = [UIColor colorWithRed:1 green:0.23 blue:0.19 alpha:1];
        _window.layer.cornerRadius = 9;
        _window.clipsToBounds = YES;
        _window.rootViewController = [UIViewController new];
        _label = [[UILabel alloc] initWithFrame:_window.bounds];
        _label.font = [UIFont boldSystemFontOfSize:12];
        _label.textColor = [UIColor whiteColor];
        _label.textAlignment = NSTextAlignmentCenter;
        _label.adjustsFontSizeToFitWidth = YES;
        [_window addSubview:_label];
        [_window addGestureRecognizer:[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(toggle)]];
    }
    _label.text = text;
    _window.hidden = NO;
}

- (void)hideMark {
    _window.hidden = YES;
    _window = nil;
}

- (void)countdown {
    _settings = [NSDictionary dictionaryWithContentsOfFile:SR_SETTINGS] ?: @{};
    [[NSFileManager defaultManager] createDirectoryAtPath:SR_FOLDER withIntermediateDirectories:YES attributes:nil error:NULL];
    [[NSFileManager defaultManager] removeItemAtPath:SR_PROBLEM error:NULL];
    if ([self freeSpace] < SRNeeded) {
        [self finishWithMessage:@"空き容量なし" problem:@"空き容量が足りません。300MB以上空けてください。"];
        return;
    }
    _count = 3;
    [self enter:SRCountdown];
    [self show:@"3"];
    _clock = [NSTimer scheduledTimerWithTimeInterval:1 target:self selector:@selector(tick) userInfo:nil repeats:YES];
}

- (void)tick {
    if (_state == SRCountdown) {
        if (--_count > 0) {
            [self show:[NSString stringWithFormat:@"%d", _count]];
            return;
        }
        _began = CFAbsoluteTimeGetCurrent();
        [self enter:SRRecording];
        [self start];
    }
    int seconds = (int)(CFAbsoluteTimeGetCurrent() - _began);
    BOOL mark = _settings[SR_MARK] ? [_settings[SR_MARK] boolValue] : YES;
    if (mark)
        [self show:[NSString stringWithFormat:@"● %d:%02d", seconds / 60, seconds % 60]];
    else
        [self hideMark];
    if (seconds % 5 == 4 && [self freeSpace] < SRReserve)
        [self stop];
}

- (long long)freeSpace {
    NSDictionary *info = [[NSFileManager defaultManager] attributesOfFileSystemForPath:@"/var/mobile" error:NULL];
    return [info[NSFileSystemFreeSize] longLongValue];
}

/// 終わりを知らせて待ち受けに戻る。problem があればアプリで読めるように残す
- (void)finishWithMessage:(NSString *)message problem:(NSString *)problem {
    [_clock invalidate];
    _clock = nil;
    if (problem)
        [problem writeToFile:SR_PROBLEM atomically:YES encoding:NSUTF8StringEncoding error:NULL];
    [self enter:SRIdle];
    [self show:message];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if (self->_state == SRIdle)
            [self hideMark];
    });
}

#pragma mark 録画

- (void)start {
    CGSize size = [UIScreen mainScreen].nativeBounds.size;
    int fps = [_settings[SR_FPS] intValue] == 15 ? 15 : 30;
    BOOL landscape = [_settings[SR_LANDSCAPE] boolValue];
    dispatch_async(_queue, ^{
        NSString *problem = [self openWriter:size landscape:landscape fps:fps];
        if (problem) {
            [self closeWriter];
            dispatch_async(dispatch_get_main_queue(), ^{ [self finishWithMessage:@"録画失敗" problem:problem]; });
            return;
        }
        self->_timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, self->_queue);
        dispatch_source_set_timer(self->_timer, DISPATCH_TIME_NOW, NSEC_PER_SEC / (uint64_t)fps, 2 * NSEC_PER_MSEC);
        dispatch_source_set_event_handler(self->_timer, ^{ @autoreleasepool { [self capture]; } });
        dispatch_resume(self->_timer);
    });
}

- (NSString *)openWriter:(CGSize)size landscape:(BOOL)landscape fps:(int)fps {
    _width = (size_t)size.width & ~1u;
    _height = (size_t)size.height & ~1u;
    _frames = _empty = 0;
    _slow = NO;
    _start = _last = kCMTimeInvalid;

    NSDateFormatter *format = [NSDateFormatter new];
    format.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    format.dateFormat = @"yyyy-MM-dd_HH-mm-ss";
    NSString *name = [NSString stringWithFormat:@"%@/%@.mov", SR_FOLDER, [format stringFromDate:[NSDate date]]];
    NSError *error = nil;
    _writer = [AVAssetWriter assetWriterWithURL:[NSURL fileURLWithPath:name] fileType:AVFileTypeQuickTimeMovie error:&error];
    if (!_writer)
        return error.localizedDescription ?: @"動画ファイルを作れません";
    // 途中でSpringBoardが落ちても、それまでの分が残るようにする
    _writer.movieFragmentInterval = CMTimeMake(5, 1);

    _input = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:@{
        AVVideoCodecKey: AVVideoCodecH264, AVVideoWidthKey: @(_width), AVVideoHeightKey: @(_height),
        AVVideoCompressionPropertiesKey: @{
            AVVideoAverageBitRateKey: @(_width * _height * (fps == 30 ? 8 : 5)),
            AVVideoMaxKeyFrameIntervalKey: @(fps * 2) } }];
    _input.expectsMediaDataInRealTime = YES;
    if (landscape)   // ホームボタンを右にして持った向き
        _input.transform = CGAffineTransformMake(0, -1, 1, 0, 0, _width);
    if (![_writer canAddInput:_input])
        return @"この大きさの動画を作れません";
    [_writer addInput:_input];
    _adaptor = [AVAssetWriterInputPixelBufferAdaptor assetWriterInputPixelBufferAdaptorWithAssetWriterInput:_input
        sourcePixelBufferAttributes:@{
            (id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA),
            (id)kCVPixelBufferWidthKey: @(_width), (id)kCVPixelBufferHeightKey: @(_height),
            (id)kCVPixelBufferIOSurfacePropertiesKey: @{} }];
    if (![_writer startWriting])
        return _writer.error.localizedDescription ?: @"録画を始められません";
    return nil;
}

- (void)capture {
    if (!_input.readyForMoreMediaData)   // 圧縮が追いつかないときは1枚飛ばす
        return;
    CMTime now = CMClockGetTime(CMClockGetHostTimeClock());
    if (CMTIME_IS_VALID(_last) && CMTimeCompare(now, _last) <= 0)
        return;
    CVPixelBufferRef buffer = NULL;
    if (!_adaptor.pixelBufferPool
        || CVPixelBufferPoolCreatePixelBuffer(NULL, _adaptor.pixelBufferPool, &buffer) != kCVReturnSuccess)
        return;

    BOOL checking = _frames < 10 && !_slow;
    if (checking)
        [self clear:buffer];
    void *surface = CVPixelBufferGetIOSurface(buffer);
    if (_slow || !surface)
        [self drawScreen:buffer];
    else
        CARenderServerRenderDisplay(0, CFSTR("LCD"), surface, 0, 0);
    // 何も写らない状態が続いたら、遅いが確実な方法に切り替える
    if (checking && [self isEmpty:buffer] && ++_empty >= 5)
        _slow = YES;

    if (CMTIME_IS_INVALID(_start)) {
        _start = now;
        [_writer startSessionAtSourceTime:now];
    }
    BOOL added = [_adaptor appendPixelBuffer:buffer withPresentationTime:now];
    CVPixelBufferRelease(buffer);
    if (added) {
        _last = now;
        _frames++;
    } else if (_writer.status == AVAssetWriterStatusFailed) {
        NSString *problem = _writer.error.localizedDescription ?: @"録画の途中で失敗しました";
        [self closeWriter];
        dispatch_async(dispatch_get_main_queue(), ^{ [self finishWithMessage:@"録画失敗" problem:problem]; });
    }
}

- (void)clear:(CVPixelBufferRef)buffer {
    CVPixelBufferLockBaseAddress(buffer, 0);
    memset(CVPixelBufferGetBaseAddress(buffer), 0, CVPixelBufferGetBytesPerRow(buffer) * _height);
    CVPixelBufferUnlockBaseAddress(buffer, 0);
}

- (BOOL)isEmpty:(CVPixelBufferRef)buffer {
    BOOL empty = YES;
    CVPixelBufferLockBaseAddress(buffer, kCVPixelBufferLock_ReadOnly);
    const uint8_t *base = CVPixelBufferGetBaseAddress(buffer);
    size_t row = CVPixelBufferGetBytesPerRow(buffer);
    for (size_t y = 0; y < _height && empty; y += 8)
        for (size_t x = 0; x < _width && empty; x += 8)
            empty = *(const uint32_t *)(base + y * row + x * 4) == 0;
    CVPixelBufferUnlockBaseAddress(buffer, kCVPixelBufferLock_ReadOnly);
    return empty;
}

- (void)drawScreen:(CVPixelBufferRef)buffer {
    UIImage *image = _UICreateScreenUIImage();
    if (!image)
        return;
    CVPixelBufferLockBaseAddress(buffer, 0);
    CGColorSpaceRef colors = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(CVPixelBufferGetBaseAddress(buffer), _width, _height, 8,
        CVPixelBufferGetBytesPerRow(buffer), colors, kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst);
    if (context) {
        CGContextDrawImage(context, CGRectMake(0, 0, _width, _height), image.CGImage);
        CGContextRelease(context);
    }
    CGColorSpaceRelease(colors);
    CVPixelBufferUnlockBaseAddress(buffer, 0);
}

- (void)closeWriter {
    if (_timer)
        dispatch_source_cancel(_timer);
    _timer = nil;
    _writer = nil;
    _input = nil;
    _adaptor = nil;
}

- (void)stop {
    [_clock invalidate];
    _clock = nil;
    [self enter:SRSaving];
    [self show:@"保存中"];
    dispatch_async(_queue, ^{
        AVAssetWriter *writer = self->_writer;
        AVAssetWriterInput *input = self->_input;
        int frames = self->_frames;
        [self closeWriter];
        void (^done)(NSString *) = ^(NSString *problem) {
            dispatch_async(dispatch_get_main_queue(), ^{
                // 途中の失敗がすでに報告済みなら、二重に知らせない
                if (self->_state == SRSaving)
                    [self finishWithMessage:problem ? @"録画失敗" : @"保存しました" problem:problem];
            });
        };
        if (!writer || writer.status != AVAssetWriterStatusWriting || !frames) {
            [writer cancelWriting];
            done(@"画面を1枚も取り込めませんでした");
            return;
        }
        [input markAsFinished];
        [writer finishWritingWithCompletionHandler:^{
            done(writer.status == AVAssetWriterStatusCompleted ? nil
                 : writer.error.localizedDescription ?: @"動画を保存できませんでした");
        }];
    });
}

@end

__attribute__((constructor)) static void SRLoad(void) {
    // SpringBoardの起動を邪魔しないよう、起動が終わってから準備する
    [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil
        queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) { [SREngine shared]; }];
}
