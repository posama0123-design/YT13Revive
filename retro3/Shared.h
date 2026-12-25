// アプリ(App.m)と、ホームボタンの連携(Home.m)の約束事
#import <Foundation/Foundation.h>
#import <notify.h>

#define RT_BUNDLE @"com.yt13revive.retro3"
#define RT_HOME "com.yt13revive.retro3.home"    // ホームボタンが押された
#define RT_HOOK "com.yt13revive.retro3.hook"    // 連携が動いていれば、状態が1になる
