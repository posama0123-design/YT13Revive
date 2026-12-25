#import <Foundation/Foundation.h>

@protocol NPSocketDelegate <NSObject>
- (void)socketReceivedMessage:(NSDictionary *)message;   // メインスレッド
- (void)socketReceivedAudio:(NSData *)audio;             // 通信用のスレッド
- (void)socketClosed:(NSString *)reason;                 // メインスレッド。1回だけ
@end

/// 中継サーバーとのWebSocket。iOS 9には標準のWebSocketがないため、必要な分だけを実装している。
@interface NPSocket : NSObject
- (instancetype)initWithDelegate:(id<NPSocketDelegate>)delegate;
/// "192.168.0.10:8020" か "https://○○.trycloudflare.com"
- (void)connectTo:(NSString *)address;
- (void)sendMessage:(NSDictionary *)message;
- (void)sendAudio:(NSData *)audio;
/// 閉じる。この後 delegate には何も届かない。
- (void)close;
@end

/// 同じWi-Fiにあるサーバーを探す。見つからなければ nil。メインスレッドでは呼ばないこと。
NSString *NPDiscoverServer(void);
/// 入力されたアドレスを整える。使えない形なら nil。
NSString *NPCleanAddress(NSString *text);
