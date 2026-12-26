// ログイン係(akd)から「設定」へ、結果の番号だけを渡す。
// iOSの通知(notify)に付けられる64bitの数字を使うので、ファイルにもネットにも何も書かない。
// パスワード、Apple ID、コード、トークンは渡さない。

#import <notify.h>
#import <stdint.h>
#import <stdio.h>

#define IC_SLOTS 8

enum { ICLoaded = 1, ICAnswer = 2, ICFailed = 3 };

/// ICLoadedのとき、codeに入る印
enum { ICHasModel = 1, ICHasRequest = 2, ICHasSession = 4, ICHasResult = 8, ICNotNeeded = 16 };

static inline void ICSlotName(char *out, size_t size, int slot) {
    snprintf(out, size, "com.yt13revive.icloud.%d", slot);
}

static inline uint64_t ICPack(uint8_t number, uint8_t kind, uint16_t status, int32_t code) {
    return ((uint64_t)number << 56) | ((uint64_t)kind << 48) | ((uint64_t)status << 32) | (uint32_t)code;
}

static inline void ICUnpack(uint64_t value, uint8_t *number, uint8_t *kind, uint16_t *status, int32_t *code) {
    *number = (uint8_t)(value >> 56);
    *kind = (uint8_t)(value >> 48);
    *status = (uint16_t)(value >> 32);
    *code = (int32_t)(uint32_t)value;
}
