// 「設定」アプリの中で、ログインの結果の番号を記録する。3本指の長押しで見られる。
// 同じLANでPCのサーバーが動いていれば、その画面にも出る。

#define DR_NAME "iCloud"
#define DR_VERSION "0.1.0"
#import "../common/RemoteLog.h"
#import "Event.h"

static NSString *ICMeaning(uint16_t status, int32_t code) {
    switch (code) {
        case -20101:
        case -22406: return @"Apple IDかパスワードが違います";
        case -20209: return @"このApple IDはロックされています。続けて試さないでください";
        case -21669: return @"確認コードが違います";
    }
    if (code)
        return @"Appleが断りました";
    if (status == 503)
        return @"サーバーに断られました（機種名の書き換えが効いていない可能性）";
    if (status == 409)
        return @"確認コードが必要です";
    return status == 200 ? @"受け付けられました" : @"想定外の返事です";
}

static void ICShow(uint64_t value) {
    uint8_t number, kind;
    uint16_t status;
    int32_t code;
    ICUnpack(value, &number, &kind, &status, &code);
    if (kind == ICLoaded && code == ICNotNeeded)
        DRLog(@"この機種では書き換えません");
    else if (kind == ICLoaded)
        DRLog(@"ログイン係で動作中: 機種名 %@ / 確認 %@ / 通信 %@ / 結果 %@", (code & ICHasModel) ? @"○" : @"×",
              (code & ICHasRequest) ? @"○" : @"×", (code & ICHasSession) ? @"○" : @"×",
              (code & ICHasResult) ? @"○" : @"×");
    else if (kind == ICAnswer)
        DRLog(@"Appleの返事 %d / %d: %@", status, code, ICMeaning(status, code));
    else if (kind == ICFailed)
        DRLog(@"通信エラー %d: Appleにつながりませんでした", code);
}

static void ICRead(int slot, int token) {
    static uint64_t seen[IC_SLOTS];   // メインキューでだけ触る
    uint64_t value = 0;
    if (notify_get_state(token, &value) != NOTIFY_STATUS_OK || !value || seen[slot] == value)
        return;
    seen[slot] = value;
    ICShow(value);
}

__attribute__((constructor)) static void ICStart(void) {
    @autoreleasepool {
        DRBegin();
        for (int slot = 0; slot < IC_SLOTS; slot++) {
            char name[64];
            int token = 0;
            ICSlotName(name, sizeof(name), slot);
            if (notify_register_dispatch(name, &token, dispatch_get_main_queue(), ^(int t) { ICRead(slot, t); })
                == NOTIFY_STATUS_OK)
                dispatch_async(dispatch_get_main_queue(), ^{ ICRead(slot, token); });
        }
    }
}
