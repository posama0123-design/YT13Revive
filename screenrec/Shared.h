// 録画の本体(Engine.m、SpringBoardの中)と、操作するアプリ(App.m)で共用する約束事
#import <Foundation/Foundation.h>
#import <notify.h>

#define SR_FOLDER @"/var/mobile/Documents/ScreenRec"
#define SR_SETTINGS SR_FOLDER @"/settings.plist"
#define SR_PROBLEM SR_FOLDER @"/problem.txt"

// アプリ → 本体: 始める、または止める
#define SR_TOGGLE "com.yt13revive.screenrec.toggle"
// 本体 → アプリ: 下の状態が変わった
#define SR_STATE "com.yt13revive.screenrec.state"

enum { SRMissing = 0, SRIdle, SRCountdown, SRRecording, SRSaving };

// 設定の名前
#define SR_FPS @"fps"                 // 15 か 30
#define SR_LANDSCAPE @"landscape"     // 横向きの画面として録る
#define SR_MARK @"mark"               // 録画中の赤い印を出す
