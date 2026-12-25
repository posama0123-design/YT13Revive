#import "NPAudio.h"
#import <AVFoundation/AVFoundation.h>
#import <AudioToolbox/AudioToolbox.h>
#import <AudioUnit/AudioUnit.h>
#import <libkern/OSAtomic.h>

enum { NPRate = 16000, NPFrame = 320, NPRing = 16384 /* 2の累乗 */, NPMaxRender = 4096 };

static uint8_t NPEncode(int s) {
    int sign = s < 0 ? 0x80 : 0;
    s = s < 0 ? -s : s;
    s = (s > 32635 ? 32635 : s) + 132;
    int e = 7;
    for (int m = 0x4000; e > 0 && !(s & m); m >>= 1)
        e--;
    return (uint8_t)~(sign | e << 4 | ((s >> (e + 3)) & 15));
}

static int16_t NPDecode(uint8_t b) {
    int u = (uint8_t)~b;
    int s = ((((u & 15) << 3) + 132) << ((u >> 4) & 7)) - 132;
    return (int16_t)(u & 0x80 ? -s : s);
}

@implementation NPAudio {
    AudioUnit _unit;
    BOOL _running;
    // 再生待ちの音声。書くのは通信用スレッド、読むのは音声用スレッドだけなので、鍵は要らない
    int16_t _ring[NPRing];
    volatile uint32_t _written, _played;
    BOOL _playing;
    int16_t _input[NPMaxRender];
    uint8_t _frame[NPFrame];
    int _filled;
}

+ (void)askPermission:(void (^)(BOOL))done {
    [[AVAudioSession sharedInstance] requestRecordPermission:^(BOOL granted) {
        dispatch_async(dispatch_get_main_queue(), ^{ done(granted); });
    }];
}

static OSStatus NPRender(void *context, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *time,
                         UInt32 bus, UInt32 count, AudioBufferList *buffers) {
    NPAudio *audio = (__bridge NPAudio *)context;
    int16_t *out = buffers->mBuffers[0].mData;
    uint32_t written = audio->_written, played = audio->_played;
    OSMemoryBarrier();
    if (written - played > NPRate / 2)           // 0.5秒以上たまったら、追いつくまで飛ばす
        played = written - NPFrame * 6;
    if (written - played >= NPFrame * 5)         // 100msためてから鳴らす
        audio->_playing = YES;
    for (UInt32 i = 0; i < count; i++) {
        if (audio->_playing && played != written) {
            out[i] = audio->_ring[played++ & (NPRing - 1)];
        } else {
            audio->_playing = NO;
            out[i] = 0;
        }
    }
    OSMemoryBarrier();
    audio->_played = played;
    return noErr;
}

static OSStatus NPCapture(void *context, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *time,
                          UInt32 bus, UInt32 count, AudioBufferList *unused) {
    NPAudio *audio = (__bridge NPAudio *)context;
    if (count > NPMaxRender)
        return noErr;
    AudioBufferList list;
    list.mNumberBuffers = 1;
    list.mBuffers[0].mNumberChannels = 1;
    list.mBuffers[0].mDataByteSize = count * 2;
    list.mBuffers[0].mData = audio->_input;
    OSStatus status = AudioUnitRender(audio->_unit, flags, time, 1, count, &list);
    if (status != noErr)
        return status;
    for (UInt32 i = 0; i < count; i++) {
        audio->_frame[audio->_filled++] = audio->_muted ? 0xff : NPEncode(audio->_input[i]);
        if (audio->_filled == NPFrame) {
            audio->_filled = 0;
            void (^captured)(NSData *) = audio->_captured;
            if (captured)
                captured([NSData dataWithBytes:audio->_frame length:NPFrame]);
        }
    }
    return noErr;
}

- (NSString *)start {
    if (_running)
        return nil;
    NSError *error = nil;
    AVAudioSession *session = [AVAudioSession sharedInstance];
    if (![session setCategory:AVAudioSessionCategoryPlayAndRecord
                  withOptions:AVAudioSessionCategoryOptionAllowBluetooth error:&error]
        || ![session setMode:AVAudioSessionModeVoiceChat error:&error])
        return error.localizedDescription ?: @"音声を準備できません";
    [session setPreferredSampleRate:NPRate error:NULL];
    [session setPreferredIOBufferDuration:0.02 error:NULL];
    if (![session setActive:YES error:&error])
        return error.localizedDescription ?: @"音声を準備できません";

    AudioComponentDescription wanted = {0};
    wanted.componentType = kAudioUnitType_Output;
    wanted.componentSubType = kAudioUnitSubType_VoiceProcessingIO;
    wanted.componentManufacturer = kAudioUnitManufacturer_Apple;
    AudioComponent component = AudioComponentFindNext(NULL, &wanted);
    if (!component || AudioComponentInstanceNew(component, &_unit) != noErr)
        return @"通話用の音声機能を使えません";

    AudioStreamBasicDescription format = {0};
    format.mSampleRate = NPRate;
    format.mFormatID = kAudioFormatLinearPCM;
    format.mFormatFlags = kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked;
    format.mChannelsPerFrame = 1;
    format.mFramesPerPacket = 1;
    format.mBitsPerChannel = 16;
    format.mBytesPerFrame = format.mBytesPerPacket = 2;
    UInt32 on = 1, most = NPMaxRender;
    AURenderCallbackStruct render = { NPRender, (__bridge void *)self };
    AURenderCallbackStruct capture = { NPCapture, (__bridge void *)self };
    _written = _played = 0;
    _playing = NO;
    _filled = 0;
    // 1番はマイク、0番はスピーカー
    OSStatus status = AudioUnitSetProperty(_unit, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Input, 1, &on, sizeof(on));
    if (!status) status = AudioUnitSetProperty(_unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 1, &format, sizeof(format));
    if (!status) status = AudioUnitSetProperty(_unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &format, sizeof(format));
    if (!status) status = AudioUnitSetProperty(_unit, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &most, sizeof(most));
    if (!status) status = AudioUnitSetProperty(_unit, kAudioOutputUnitProperty_SetInputCallback, kAudioUnitScope_Global, 1, &capture, sizeof(capture));
    if (!status) status = AudioUnitSetProperty(_unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &render, sizeof(render));
    if (!status) status = AudioUnitInitialize(_unit);
    if (!status) status = AudioOutputUnitStart(_unit);
    _running = YES;
    if (status) {
        [self stop];
        return [NSString stringWithFormat:@"音声を始められません（%d）", (int)status];
    }
    return nil;
}

- (void)stop {
    if (!_running)
        return;
    _running = NO;
    AudioOutputUnitStop(_unit);
    AudioUnitUninitialize(_unit);
    AudioComponentInstanceDispose(_unit);
    _unit = NULL;
    [[AVAudioSession sharedInstance] setActive:NO
        withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:NULL];
}

- (void)play:(NSData *)audio {
    const uint8_t *bytes = audio.bytes;
    uint32_t written = _written;
    if (written - _played + audio.length > NPRing)
        return;   // 再生が止まっている間は捨てる
    for (NSUInteger i = 0; i < audio.length; i++)
        _ring[written++ & (NPRing - 1)] = NPDecode(bytes[i]);
    OSMemoryBarrier();
    _written = written;
}

- (void)useSpeaker:(BOOL)speaker {
    [[AVAudioSession sharedInstance] overrideOutputAudioPort:
        speaker ? AVAudioSessionPortOverrideSpeaker : AVAudioSessionPortOverrideNone error:NULL];
}

- (void)dealloc {
    [self stop];
}

@end
