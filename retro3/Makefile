TARGET := iphone:clang:9.3:9.0
ARCHS = armv7
INSTALL_TARGET_PROCESSES = SpringBoard
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

# OS 3の画面を出すアプリ
APPLICATION_NAME = RetroOS
RetroOS_FILES = App.m
RetroOS_CFLAGS = -fobjc-arc
RetroOS_FRAMEWORKS = Foundation UIKit CoreGraphics AudioToolbox

# ホームボタンの連携（SpringBoardに読み込まれる）
TWEAK_NAME = RetroHome
RetroHome_FILES = Home.m
RetroHome_CFLAGS = -fobjc-arc
RetroHome_FRAMEWORKS = Foundation UIKit

include $(THEOS_MAKE_PATH)/application.mk
include $(THEOS_MAKE_PATH)/tweak.mk
