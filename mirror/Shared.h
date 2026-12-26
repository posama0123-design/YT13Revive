// 操作するアプリと、SpringBoardの中で動く本体が共有する決まり
#import <Foundation/Foundation.h>
#import <notify.h>

#define MR_TOGGLE "com.yt13revive.mirror.toggle"   // アプリから本体へ: 開始と停止の切り替え
#define MR_STATE "com.yt13revive.mirror.state"     // 本体からアプリへ: 今の状態（下の番号）
#define MR_SETTINGS @"/var/mobile/Library/Preferences/com.yt13revive.mirror.settings.plist"
#define MR_ADDRESS @"address"                      // 送り先のPC。アプリで確かめたものだけが入る
#define MR_PORT 8013

enum { MRMissing = 0, MRIdle = 1, MRConnecting = 2, MRSending = 3, MRUnreachable = 4, MRNoImage = 5 };
