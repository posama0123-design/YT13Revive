// 「設定」アプリの中で、ログインの様子を番号で記録する。3本指の長押しで見られる。
// 同じLANでPCのサーバーが動いていれば、その画面にも出る。
//
// ログイン係(akd)に書き換えが入っていないときは、起動し直して入れる。
// パスワード、Apple ID、コード、トークンは扱わない。

#define DR_NAME "iCloud"
#define DR_VERSION "0.1.2"
#import "../common/RemoteLog.h"
#import <mach-o/dyld.h>
#import <signal.h>
#import <sys/param.h>
#import <sys/sysctl.h>
#import "Event.h"

#pragma mark - 番号の意味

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

static BOOL ICReplied[IC_PROCESSES];   // 点呼に返事があったか。メインキューでだけ触る

static void ICShow(int process, uint64_t value) {
    uint8_t number, kind;
    uint16_t status;
    int32_t code;
    ICUnpack(value, &number, &kind, &status, &code);
    const char *who = ICProcesses[process];
    if (kind == ICLoaded) {
        BOOL first = !ICReplied[process];
        ICReplied[process] = YES;
        if (first && code == ICNotNeeded)
            DRLog(@"%s: この機種では書き換えません", who);
        else if (first)
            DRLog(@"%s: 書き換え中 機種名%@ 確認%@ 通信%@ 結果%@", who, (code & ICHasModel) ? @"○" : @"×",
                  (code & ICHasRequest) ? @"○" : @"×", (code & ICHasSession) ? @"○" : @"×",
                  (code & ICHasResult) ? @"○" : @"×");
    } else if (kind == ICAnswer) {
        DRLog(@"%s: Appleの返事 %d / %d %@", who, status, code, ICMeaning(status, code));
    } else if (kind == ICFailed) {
        DRLog(@"%s: 通信エラー %d", who, code);
    } else if (kind == ICSignIn) {
        NSString *domain = @[ @"成功", @"AKAuthenticationError", @"NSURLError", @"その他のエラー" ][MIN(status, 3)];
        DRLog(@"%s: サインインの結果 %@ %d", who, domain, code);
    }
}

static void ICRead(int process, int slot, int token, BOOL quiet) {
    static uint64_t seen[IC_PROCESSES][IC_SLOTS];   // メインキューでだけ触る
    uint64_t value = 0;
    if (notify_get_state(token, &value) != NOTIFY_STATUS_OK || !value || seen[process][slot] == value)
        return;
    seen[process][slot] = value;
    if (!quiet)
        ICShow(process, value);
}

#pragma mark - 担当プロセスの見張り

/// 動いているプロセスの番号を調べる。いなければ0
static void ICFindProcesses(pid_t pids[IC_PROCESSES]) {
    memset(pids, 0, sizeof(pid_t) * IC_PROCESSES);
    int name[] = { CTL_KERN, KERN_PROC, KERN_PROC_ALL };
    size_t size = 0;
    if (sysctl(name, 3, NULL, &size, NULL, 0) != 0 || !size)
        return;
    size += 16 * sizeof(struct kinfo_proc);   // 調べている間に増えた分の余裕
    NSMutableData *buffer = [NSMutableData dataWithLength:size];
    if (sysctl(name, 3, buffer.mutableBytes, &size, NULL, 0) != 0)
        return;
    const struct kinfo_proc *list = buffer.bytes;
    for (size_t i = 0; i < size / sizeof(struct kinfo_proc); i++)
        for (int process = 0; process < IC_PROCESSES; process++)
            if (strncmp(list[i].kp_proc.p_comm, ICProcesses[process], MAXCOMLEN) == 0)
                pids[process] = list[i].kp_proc.p_pid;
}

/// 点呼に返事がなければ、書き換えが入っていないので起動し直す。「設定」を開いている間に、係ごとに1回だけ行う
static void ICRollCall(int process, pid_t pid) {
    static BOOL restarted[IC_PROCESSES];
    ICReplied[process] = NO;
    notify_post(IC_PING);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 1500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        pid_t now[IC_PROCESSES];
        ICFindProcesses(now);
        if (ICReplied[process] || now[process] != pid)
            return;
        if (restarted[process] || pid == getpid()) {   // 何度も落とし続けない
            DRLog(@"%s: 書き換えが入っていません", ICProcesses[process]);
            return;
        }
        restarted[process] = YES;
        // SIGTERMは無視される（4sの実機で確認）ので、SIGKILLを使う。iOSがすぐに起動し直す
        int result = kill(pid, SIGKILL) == 0 ? 0 : errno;
        DRLog(@"%s: 書き換えが入っていないので起動し直します (%d)", ICProcesses[process], result);
    });
}

static void ICWatch(void) {
    static pid_t last[IC_PROCESSES];
    static BOOL started;
    pid_t now[IC_PROCESSES];
    ICFindProcesses(now);
    for (int process = 0; process < IC_PROCESSES; process++) {
        if (started && now[process] == last[process])
            continue;
        DRLog(@"%s: %@", ICProcesses[process], now[process]
              ? [NSString stringWithFormat:@"動作中 (%d)", now[process]] : @"動いていません");
        last[process] = now[process];
        if (now[process])
            ICRollCall(process, now[process]);
    }
    started = YES;
}

#pragma mark - 環境の記録

/// 担当プロセスが落ちていれば、落ちた場所を記録する。個人の情報は読まない
static void ICReportCrashes(void) {
    NSFileManager *files = [NSFileManager defaultManager];
    for (NSString *folder in @[ @"/var/mobile/Library/Logs/CrashReporter", @"/Library/Logs/CrashReporter" ]) {
        NSArray *names = [[files contentsOfDirectoryAtPath:folder error:NULL]
            sortedArrayUsingSelector:@selector(compare:)];
        for (NSString *who in @[ @"akd", @"accountsd" ]) {
            NSString *newest = [[names filteredArrayUsingPredicate:
                [NSPredicate predicateWithFormat:@"SELF BEGINSWITH %@", who]] lastObject];
            if (!newest)
                continue;
            NSString *text = [NSString stringWithContentsOfFile:[folder stringByAppendingPathComponent:newest]
                                                       encoding:NSUTF8StringEncoding error:NULL];
            DRLog(@"落ちた記録: %@", [newest stringByReplacingOccurrencesOfString:@"-" withString:@" "]);
            NSInteger left = 0;
            for (NSString *line in [text componentsSeparatedByString:@"\n"]) {
                BOOL reason = [line hasPrefix:@"Exception Type"] || [line hasPrefix:@"Termination"]
                    || [line hasPrefix:@"Highlighted Thread"];
                if ([line hasPrefix:@"Thread"] && [line rangeOfString:@"Crashed:"].location != NSNotFound)
                    left = 8;
                if (reason || left > 0)
                    DRLog(@"  %@", line);
                left--;
            }
        }
    }
}

static void ICReportEnvironment(void) {
    NSFileManager *files = [NSFileManager defaultManager];
    BOOL kit = NO, support = NO;
    for (uint32_t i = 0; i < _dyld_image_count(); i++) {
        const char *path = _dyld_get_image_name(i);
        kit |= path && strstr(path, "/AuthKit.framework/") != NULL;
        support |= path && strstr(path, "/AppleIDAuthSupport.framework/") != NULL;
    }
    DRLog(@"環境: akd本体%@ killall%@ AuthKit%@ AuthSupport%@",
          [files fileExistsAtPath:@"/System/Library/PrivateFrameworks/AuthKit.framework/akd"] ? @"○" : @"×",
          [files fileExistsAtPath:@"/usr/bin/killall"] ? @"○" : @"×", kit ? @"○" : @"×", support ? @"○" : @"×");
    NSArray *daemons = [files contentsOfDirectoryAtPath:@"/System/Library/LaunchDaemons" error:NULL];
    DRLog(@"係の一覧: %@", [[daemons filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:
        @"SELF CONTAINS[c] 'akd' OR SELF CONTAINS[c] 'auth' OR SELF CONTAINS[c] 'account'"]]
        componentsJoinedByString:@" "]);
}

#pragma mark - 開始

__attribute__((constructor)) static void ICStart(void) {
    @autoreleasepool {
        DRBegin();
        for (int process = 0; process < IC_PROCESSES; process++)
            for (int slot = 0; slot < IC_SLOTS; slot++) {
                char name[64];
                int token = 0;
                ICSlotName(name, sizeof(name), process, slot);
                if (notify_register_dispatch(name, &token, dispatch_get_main_queue(),
                                             ^(int t) { ICRead(process, slot, t, NO); }) == NOTIFY_STATUS_OK)
                    ICRead(process, slot, token, YES);   // 前回の古い結果は出さない
            }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 1 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            ICReportEnvironment();
            ICReportCrashes();
            ICWatch();
            static dispatch_source_t timer;
            timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
            dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), NSEC_PER_SEC, NSEC_PER_SEC / 4);
            dispatch_source_set_event_handler(timer, ^{ ICWatch(); });
            dispatch_resume(timer);
        });
    }
}
