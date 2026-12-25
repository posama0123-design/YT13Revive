TARGET := iphone:clang:9.3:9.0
ARCHS = armv7
INSTALL_TARGET_PROCESSES = SpringBoard
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

# 操作するアプリ
APPLICATION_NAME = ScreenRec
ScreenRec_FILES = App.m
ScreenRec_CFLAGS = -fobjc-arc
ScreenRec_FRAMEWORKS = Foundation UIKit CoreGraphics CoreMedia AVFoundation AVKit

# 録画の本体（SpringBoardに読み込まれる）
TWEAK_NAME = ScreenRecEngine
ScreenRecEngine_FILES = Engine.m
ScreenRecEngine_CFLAGS = -fobjc-arc
ScreenRecEngine_FRAMEWORKS = Foundation UIKit CoreGraphics QuartzCore CoreMedia CoreVideo AVFoundation

include $(THEOS_MAKE_PATH)/application.mk
include $(THEOS_MAKE_PATH)/tweak.mk
