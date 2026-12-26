# iPhone 4s（32bit）専用
TARGET := iphone:clang:9.3:9.0
ARCHS = armv7
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

# ログイン係(akd)に入る本体と、「設定」に入る記録表示を分ける。本体は画面の部品(UIKit)を使わない
TWEAK_NAME = iCloud9Revive iCloud9ReviveLog
iCloud9Revive_FILES = Daemon.m
iCloud9Revive_CFLAGS = -fno-objc-arc
iCloud9Revive_FRAMEWORKS = Foundation
iCloud9ReviveLog_FILES = Settings.m
iCloud9ReviveLog_CFLAGS = -fobjc-arc -Wno-unused-function
iCloud9ReviveLog_FRAMEWORKS = Foundation UIKit

include $(THEOS_MAKE_PATH)/tweak.mk
