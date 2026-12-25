// 同じWi-Fiで動いている自作サーバーを探す。答える側は common/hosting.py の Discovery。
#import <Foundation/Foundation.h>
#import <arpa/inet.h>
#import <netinet/in.h>
#import <sys/socket.h>
#import <unistd.h>

/// 見つかれば "192.168.0.10:8030" の形で返す。メインスレッドでは呼ばないこと。
static NSString *LanSearch(NSString *name, int port) {
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0)
        return nil;
    int one = 1;
    struct timeval wait = { .tv_sec = 0, .tv_usec = 600000 };
    setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &one, sizeof(one));
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait));
    struct sockaddr_in to = {0};
    to.sin_len = sizeof(to);
    to.sin_family = AF_INET;
    to.sin_port = htons(port);
    to.sin_addr.s_addr = INADDR_BROADCAST;
    NSData *question = [[name stringByAppendingString:@"?"] dataUsingEncoding:NSASCIIStringEncoding];
    NSString *expected = [name stringByAppendingString:@"!"], *result = nil;
    for (int attempt = 0; attempt < 3 && !result; attempt++) {
        sendto(fd, question.bytes, question.length, 0, (struct sockaddr *)&to, sizeof(to));
        char answer[32] = {0}, text[INET_ADDRSTRLEN];
        struct sockaddr_in from = {0};
        socklen_t size = sizeof(from);
        ssize_t n = recvfrom(fd, answer, sizeof(answer) - 1, 0, (struct sockaddr *)&from, &size);
        NSString *reply = n > 0 ? [NSString stringWithUTF8String:answer] : nil;
        if ([reply hasPrefix:expected] && inet_ntop(AF_INET, &from.sin_addr, text, sizeof(text)))
            result = [NSString stringWithFormat:@"%s:%d", text, [reply substringFromIndex:expected.length].intValue];
    }
    close(fd);
    return result;
}
