// SpringBoardに読み込まれ、Retro OS 3を使っている間だけ、ホームボタンの1回押しをアプリに渡す。
// 2回押し（アプリの切り替え）には触れないので、いつでもiOS 9に戻れる。
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import "Shared.h"

static id RTCall(id target, NSString *name) {
    SEL selector = NSSelectorFromString(name);
    return [target respondsToSelector:selector] ? ((id (*)(id, SEL))[target methodForSelector:selector])(target, selector) : nil;
}

static BOOL RTAsk(id target, NSString *name) {
    SEL selector = NSSelectorFromString(name);
    return [target respondsToSelector:selector] && ((BOOL (*)(id, SEL))[target methodForSelector:selector])(target, selector);
}

/// Retro OS 3が一番手前にあり、ロック画面や通知センターなどが重なっていないか
static BOOL RTInFront(void) {
    id front = RTCall([UIApplication sharedApplication], @"_accessibilityFrontMostApplication");
    if (![RTCall(front, @"bundleIdentifier") isEqual:RT_BUNDLE])
        return NO;
    if (RTAsk(RTCall(NSClassFromString(@"SBLockScreenManager"), @"sharedInstance"), @"isUILocked"))
        return NO;
    NSDictionary *covers = @{ @"SBNotificationCenterController": @"isVisible", @"SBControlCenterController": @"isVisible",
                              @"SBMainSwitcherViewController": @"isVisible", @"SBAssistantController": @"isVisible" };
    for (NSString *name in covers) {
        id owner = NSClassFromString(name);
        id shared = RTCall(owner, @"sharedInstanceIfExists") ?: RTCall(owner, @"sharedInstance");
        if (RTAsk(shared, covers[name]))
            return NO;
    }
    return YES;
}

static BOOL (*RTOriginalClick)(id, SEL);
static BOOL RTClick(id self, SEL _cmd) {
    if (!RTInFront())
        return RTOriginalClick(self, _cmd);
    notify_post(RT_HOME);
    return YES;
}

__attribute__((constructor)) static void RTLoad(void) {
    @autoreleasepool {
        Class owner = NSClassFromString(@"SBUIController");
        SEL click = NSSelectorFromString(@"clickedMenuButton");
        Method method = owner ? class_getInstanceMethod(owner, click) : NULL;
        if (!method)
            return;   // このiOSでは使えない。アプリ側は別の戻り方を案内する
        RTOriginalClick = (BOOL (*)(id, SEL))method_getImplementation(method);
        if (!class_addMethod(owner, click, (IMP)RTClick, method_getTypeEncoding(method)))
            method_setImplementation(method, (IMP)RTClick);
        static int token;
        notify_register_check(RT_HOOK, &token);
        notify_set_state(token, 1);
    }
}
