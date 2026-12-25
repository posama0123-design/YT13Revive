# 4s(armv7)と、iOS 9の64bit機(arm64)の両方で動くようにする
TARGET := iphone:clang:9.3:9.0
ARCHS = armv7 arm64
INSTALL_TARGET_PROCESSES = YouTube
# iOS 9のdpkgで確実に展開できる圧縮形式にする
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

TWEAK_NAME = YT13Revive
YT13Revive_FILES = Tweak.m
YT13Revive_CFLAGS = -fobjc-arc
YT13Revive_FRAMEWORKS = Foundation UIKit

include $(THEOS_MAKE_PATH)/tweak.mk
