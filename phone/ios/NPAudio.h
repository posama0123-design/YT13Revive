#import <Foundation/Foundation.h>

/// マイクとスピーカー。相手の声がマイクに回り込まないよう、iOSの通話用の仕組み（エコー除去つき）を使う。
@interface NPAudio : NSObject
/// 20ms分（320バイト、16kHz・μ-law）たまるたびに、音声用のスレッドから呼ばれる
@property (nonatomic, copy) void (^captured)(NSData *audio);
@property (nonatomic) BOOL muted;
/// マイクの許可を求める。結果はメインスレッドに返る
+ (void)askPermission:(void (^)(BOOL granted))done;
/// 始める。失敗したら理由を返す
- (NSString *)start;
- (void)stop;
- (void)play:(NSData *)audio;
- (void)useSpeaker:(BOOL)speaker;
@end
