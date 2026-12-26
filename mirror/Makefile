TARGET := iphone:clang:9.3:9.0
ARCHS = armv7
INSTALL_TARGET_PROCESSES = SpringBoard
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

# 操作するアプリ
APPLICATION_NAME = PCMirror
PCMirror_FILES = App.m
PCMirror_CFLAGS = -fobjc-arc -Wno-unused-function
PCMirror_FRAMEWORKS = Foundation UIKit CoreGraphics

# 画面を送る本体（SpringBoardに読み込まれる）
TWEAK_NAME = PCMirrorEngine
PCMirrorEngine_FILES = Engine.m
PCMirrorEngine_CFLAGS = -fobjc-arc
PCMirrorEngine_FRAMEWORKS = Foundation UIKit CoreGraphics QuartzCore CoreVideo ImageIO

include $(THEOS_MAKE_PATH)/application.mk
include $(THEOS_MAKE_PATH)/tweak.mk
