// 画面録画アプリ。録画の開始と停止、設定、録った動画の再生・保存・削除を行う。
#import "Shared.h"
#import <AVFoundation/AVFoundation.h>
#import <AVKit/AVKit.h>
#import <UIKit/UIKit.h>
#import <spawn.h>

static UIColor *SRRed(void) {
    return [UIColor colorWithRed:1 green:0.23 blue:0.19 alpha:1];
}

/// 今の向きからさらに右へ90度回す。回した後も画面の左上が原点になるように位置を合わせる
static CGAffineTransform SRTurned(CGAffineTransform now, CGSize size) {
    CGAffineTransform turned = CGAffineTransformConcat(now, CGAffineTransformMake(0, 1, -1, 0, 0, 0));
    CGRect area = CGRectApplyAffineTransform(CGRectMake(0, 0, size.width, size.height), turned);
    turned.tx -= area.origin.x;
    turned.ty -= area.origin.y;
    return turned;
}

@interface SRListController : UITableViewController
@end

@implementation SRListController {
    int _stateToken;
    uint64_t _state;
    NSMutableDictionary *_settings;
    NSArray *_files;                 // 新しい順のファイル名
    NSCache *_thumbnails;
    UIButton *_button;
    UILabel *_status;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"画面録画";
    _thumbnails = [NSCache new];
    _settings = [@{ SR_FPS: @30, SR_LANDSCAPE: @NO, SR_MARK: @YES } mutableCopy];
    [_settings addEntriesFromDictionary:[NSDictionary dictionaryWithContentsOfFile:SR_SETTINGS] ?: @{}];

    CGFloat width = self.view.bounds.size.width;
    UIView *header = [[UIView alloc] initWithFrame:CGRectMake(0, 0, width, 168)];
    _button = [UIButton buttonWithType:UIButtonTypeCustom];
    _button.frame = CGRectMake(width / 2 - 42, 18, 84, 84);
    _button.layer.cornerRadius = 42;
    _button.layer.borderWidth = 5;
    _button.layer.borderColor = [UIColor whiteColor].CGColor;
    _button.titleLabel.font = [UIFont boldSystemFontOfSize:19];
    [_button addTarget:self action:@selector(pressed) forControlEvents:UIControlEventTouchUpInside];
    [header addSubview:_button];
    _status = [[UILabel alloc] initWithFrame:CGRectMake(16, 108, width - 32, 54)];
    _status.font = [UIFont systemFontOfSize:13];
    _status.textColor = [UIColor darkGrayColor];
    _status.textAlignment = NSTextAlignmentCenter;
    _status.numberOfLines = 3;
    [header addSubview:_status];
    self.tableView.tableHeaderView = header;

    __weak SRListController *weakSelf = self;
    notify_register_dispatch(SR_STATE, &_stateToken, dispatch_get_main_queue(), ^(int token) { [weakSelf refresh]; });
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(refresh)
                                                 name:UIApplicationDidBecomeActiveNotification object:nil];
    [self refresh];
}

- (void)refresh {
    _state = SRMissing;
    notify_get_state(_stateToken, &_state);
    NSString *problem = [NSString stringWithContentsOfFile:SR_PROBLEM encoding:NSUTF8StringEncoding error:NULL];
    BOOL busy = _state == SRCountdown || _state == SRRecording;
    _button.enabled = _state != SRSaving;
    _button.backgroundColor = _state == SRMissing ? [UIColor grayColor] : SRRed();
    [_button setTitle:_state == SRMissing ? @"準備" : busy ? @"停止" : @"録画" forState:UIControlStateNormal];
    if (_state == SRMissing)
        _status.text = @"録画の本体がまだ動いていません。「準備」を押すとホーム画面を再起動します（数秒で終わります）。";
    else if (busy)
        _status.text = @"録画中です。ホームボタンで録りたい画面へ移ってください。上の赤い印か「停止」で止まります。";
    else if (_state == SRSaving)
        _status.text = @"保存しています";
    else
        _status.text = problem.length ? [@"前回の録画: " stringByAppendingString:problem]
                                      : @"「録画」を押すと3秒後に始まります。音は入りません。";

    NSArray *all = [[NSFileManager defaultManager] contentsOfDirectoryAtPath:SR_FOLDER error:NULL];
    NSArray *movies = [all filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"SELF ENDSWITH '.mov' AND NOT SELF BEGINSWITH 'tmp'"]];
    movies = [movies sortedArrayUsingSelector:@selector(compare:)].reverseObjectEnumerator.allObjects;
    // 書いている途中の動画は、終わるまで一覧に出さない
    if ((_state == SRRecording || _state == SRSaving) && movies.count)
        movies = [movies subarrayWithRange:NSMakeRange(1, movies.count - 1)];
    _files = movies;
    [self.tableView reloadData];
}

- (void)pressed {
    if (_state != SRMissing) {
        notify_post(SR_TOGGLE);
        return;
    }
    pid_t child;
    char *arguments[] = { "killall", "SpringBoard", NULL };
    if (posix_spawn(&child, "/usr/bin/killall", NULL, NULL, arguments, NULL) != 0)
        _status.text = @"自動で再起動できませんでした。iPhoneの電源を入れ直すか、リスプリングしてください。";
}

- (void)saveSettings {
    [[NSFileManager defaultManager] createDirectoryAtPath:SR_FOLDER withIntermediateDirectories:YES attributes:nil error:NULL];
    [_settings writeToFile:SR_SETTINGS atomically:YES];
}

- (void)fpsChanged:(UISegmentedControl *)control {
    _settings[SR_FPS] = control.selectedSegmentIndex ? @30 : @15;
    [self saveSettings];
}

- (void)directionChanged:(UISegmentedControl *)control {
    _settings[SR_LANDSCAPE] = @(control.selectedSegmentIndex == 1);
    [self saveSettings];
}

- (void)markChanged:(UISwitch *)control {
    _settings[SR_MARK] = @(control.on);
    [self saveSettings];
}

#pragma mark 一覧

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView {
    return 2;
}

- (NSString *)tableView:(UITableView *)tableView titleForHeaderInSection:(NSInteger)section {
    return section ? @"録画した動画" : @"設定";
}

- (NSString *)tableView:(UITableView *)tableView titleForFooterInSection:(NSInteger)section {
    if (!section)
        return @"パスワードや通知も、画面に出ればそのまま録画されます。";
    return _files.count ? nil : @"まだありません";
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return section ? (NSInteger)_files.count : 3;
}

- (CGFloat)tableView:(UITableView *)tableView heightForRowAtIndexPath:(NSIndexPath *)path {
    return path.section ? 64 : 44;
}

- (UITableViewCell *)settingCell:(NSInteger)row {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleDefault reuseIdentifier:nil];
    cell.selectionStyle = UITableViewCellSelectionStyleNone;
    cell.textLabel.font = [UIFont systemFontOfSize:15];
    cell.textLabel.text = @[ @"なめらかさ", @"画面の向き", @"録画中の印" ][(NSUInteger)row];
    if (row == 2) {
        UISwitch *control = [UISwitch new];
        control.on = [_settings[SR_MARK] boolValue];
        [control addTarget:self action:@selector(markChanged:) forControlEvents:UIControlEventValueChanged];
        cell.accessoryView = control;
        return cell;
    }
    UISegmentedControl *control = [[UISegmentedControl alloc] initWithItems:row ? @[ @"縦", @"横" ] : @[ @"軽い", @"なめらか" ]];
    control.frame = CGRectMake(0, 0, 150, 29);
    control.selectedSegmentIndex = row ? [_settings[SR_LANDSCAPE] boolValue] : [_settings[SR_FPS] intValue] == 30;
    [control addTarget:self action:row ? @selector(directionChanged:) : @selector(fpsChanged:) forControlEvents:UIControlEventValueChanged];
    cell.accessoryView = control;
    return cell;
}

- (NSString *)pathFor:(NSString *)file {
    return [SR_FOLDER stringByAppendingPathComponent:file];
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)path {
    if (!path.section)
        return [self settingCell:path.row];
    UITableViewCell *cell = [tableView dequeueReusableCellWithIdentifier:@"movie"]
        ?: [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:@"movie"];
    NSString *file = _files[(NSUInteger)path.row], *full = [self pathFor:file];
    NSArray *parts = [file.stringByDeletingPathExtension componentsSeparatedByString:@"_"];
    cell.textLabel.font = [UIFont systemFontOfSize:15];
    cell.textLabel.text = parts.count == 2
        ? [NSString stringWithFormat:@"%@  %@", parts[0], [parts[1] stringByReplacingOccurrencesOfString:@"-" withString:@":"]] : file;
    double size = [[[NSFileManager defaultManager] attributesOfItemAtPath:full error:NULL] fileSize] / 1048576.0;
    int seconds = (int)CMTimeGetSeconds([AVURLAsset assetWithURL:[NSURL fileURLWithPath:full]].duration);
    cell.detailTextLabel.textColor = [UIColor grayColor];
    cell.detailTextLabel.text = [NSString stringWithFormat:@"%d:%02d  %.1fMB", seconds / 60, seconds % 60, size];
    cell.accessoryType = UITableViewCellAccessoryDisclosureIndicator;
    cell.imageView.image = [self thumbnailFor:file];
    return cell;
}

- (UIImage *)thumbnailFor:(NSString *)file {
    UIImage *known = [_thumbnails objectForKey:file];
    if (known)
        return known;
    UIGraphicsBeginImageContextWithOptions(CGSizeMake(54, 54), YES, 0);
    [[UIColor colorWithWhite:0.85 alpha:1] setFill];
    UIRectFill(CGRectMake(0, 0, 54, 54));
    AVAssetImageGenerator *generator = [AVAssetImageGenerator assetImageGeneratorWithAsset:
        [AVURLAsset assetWithURL:[NSURL fileURLWithPath:[self pathFor:file]]]];
    generator.appliesPreferredTrackTransform = YES;
    generator.maximumSize = CGSizeMake(160, 160);
    CGImageRef frame = [generator copyCGImageAtTime:CMTimeMake(1, 1) actualTime:NULL error:NULL];
    if (frame) {
        CGFloat w = CGImageGetWidth(frame), h = CGImageGetHeight(frame), scale = 54 / MAX(w, h);
        [[UIImage imageWithCGImage:frame] drawInRect:CGRectMake(27 - w * scale / 2, 27 - h * scale / 2, w * scale, h * scale)];
        CGImageRelease(frame);
    }
    UIImage *image = UIGraphicsGetImageFromCurrentImageContext();
    UIGraphicsEndImageContext();
    [_thumbnails setObject:image forKey:file];
    return image;
}

#pragma mark 動画の操作

- (void)tell:(NSString *)title message:(NSString *)message {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title message:message preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)path {
    if (!path.section)
        return;
    [tableView deselectRowAtIndexPath:path animated:YES];
    NSString *file = _files[(NSUInteger)path.row], *full = [self pathFor:file];
    UIAlertController *menu = [UIAlertController alertControllerWithTitle:file message:nil preferredStyle:UIAlertControllerStyleActionSheet];
    [menu addAction:[UIAlertAction actionWithTitle:@"再生" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        AVPlayerViewController *player = [AVPlayerViewController new];
        player.player = [AVPlayer playerWithURL:[NSURL fileURLWithPath:full]];
        [self presentViewController:player animated:YES completion:^{ [player.player play]; }];
    }]];
    [menu addAction:[UIAlertAction actionWithTitle:@"「写真」に保存" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        if (UIVideoAtPathIsCompatibleWithSavedPhotosAlbum(full))
            UISaveVideoAtPathToSavedPhotosAlbum(full, self, @selector(video:didFinishSavingWithError:contextInfo:), NULL);
        else
            [self tell:@"保存できません" message:@"「写真」に入れられない動画です。"];
    }]];
    [menu addAction:[UIAlertAction actionWithTitle:@"右に90度回す" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        [self turn:file];
    }]];
    [menu addAction:[UIAlertAction actionWithTitle:@"削除" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *action) {
        [self remove:file];
    }]];
    [menu addAction:[UIAlertAction actionWithTitle:@"キャンセル" style:UIAlertActionStyleCancel handler:nil]];
    menu.popoverPresentationController.sourceView = [tableView cellForRowAtIndexPath:path];
    [self presentViewController:menu animated:YES completion:nil];
}

- (void)video:(NSString *)path didFinishSavingWithError:(NSError *)error contextInfo:(void *)info {
    if (error)
        [self tell:@"保存できません" message:@"設定 → プライバシー → 写真 で、画面録画を許可してください。"];
    else
        [self tell:@"保存しました" message:@"「写真」アプリで見られます。"];
}

/// 画質を落とさずに、向きの情報だけを書き換える
- (void)turn:(NSString *)file {
    NSURL *from = [NSURL fileURLWithPath:[self pathFor:file]], *to = [NSURL fileURLWithPath:[self pathFor:@"tmp.mov"]];
    AVURLAsset *asset = [AVURLAsset assetWithURL:from];
    AVAssetTrack *track = [asset tracksWithMediaType:AVMediaTypeVideo].firstObject;
    AVMutableComposition *movie = [AVMutableComposition composition];
    AVMutableCompositionTrack *copy = [movie addMutableTrackWithMediaType:AVMediaTypeVideo preferredTrackID:kCMPersistentTrackID_Invalid];
    if (!track || ![copy insertTimeRange:track.timeRange ofTrack:track atTime:kCMTimeZero error:NULL]) {
        [self tell:@"回せません" message:@"動画を読めませんでした。"];
        return;
    }
    copy.preferredTransform = SRTurned(track.preferredTransform, track.naturalSize);
    [[NSFileManager defaultManager] removeItemAtURL:to error:NULL];
    AVAssetExportSession *work = [AVAssetExportSession exportSessionWithAsset:movie presetName:AVAssetExportPresetPassthrough];
    work.outputURL = to;
    work.outputFileType = AVFileTypeQuickTimeMovie;
    [work exportAsynchronouslyWithCompletionHandler:^{
        dispatch_async(dispatch_get_main_queue(), ^{
            BOOL ok = work.status == AVAssetExportSessionStatusCompleted
                && [[NSFileManager defaultManager] replaceItemAtURL:from withItemAtURL:to backupItemName:nil options:0 resultingItemURL:NULL error:NULL];
            if (!ok)
                [self tell:@"回せません" message:work.error.localizedDescription ?: @"もう一度試してください。元の動画は残っています。"];
            [self->_thumbnails removeObjectForKey:file];
            [self refresh];
        });
    }];
}

- (void)remove:(NSString *)file {
    [[NSFileManager defaultManager] removeItemAtPath:[self pathFor:file] error:NULL];
    [_thumbnails removeObjectForKey:file];
    [self refresh];
}

- (BOOL)tableView:(UITableView *)tableView canEditRowAtIndexPath:(NSIndexPath *)path {
    return path.section == 1;
}

- (void)tableView:(UITableView *)tableView commitEditingStyle:(UITableViewCellEditingStyle)style forRowAtIndexPath:(NSIndexPath *)path {
    if (style == UITableViewCellEditingStyleDelete)
        [self remove:_files[(NSUInteger)path.row]];
}

@end

@interface SRAppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation SRAppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    self.window.tintColor = SRRed();
    self.window.rootViewController = [[UINavigationController alloc] initWithRootViewController:
        [[SRListController alloc] initWithStyle:UITableViewStyleGrouped]];
    [self.window makeKeyAndVisible];
    return YES;
}

@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, @"SRAppDelegate");
    }
}
