#import <UIKit/UIKit.h>

/// 署名の計算が正しいか。仕様書の例で確かめる
BOOL TPSignatureWorks(void);

/// アプリが自分を名乗った通信なら、その情報をメモリに置く。使える情報が取れたらYES
BOOL TPRemember(NSURLSessionTask *task);

/// 許可画面のアドレスを1つ申請する。responseもerrorもないときは、名乗る情報がまだない。
/// lateは、iPhoneの時計がXの時計より何秒遅れているか
void TPRequest(void (^finished)(NSURL *page, NSHTTPURLResponse *response, NSTimeInterval late, NSData *body, NSError *error));

/// 許可画面のアドレスをQRコードで見せる
BOOL TPShow(NSURL *page, UIViewController *top);
