# 4sを含む32bit機専用
TARGET := iphone:clang:9.3:9.0
ARCHS = armv7
INSTALL_TARGET_PROCESSES = Discord
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

TWEAK_NAME = Discord9Revive
Discord9Revive_FILES = Tweak.m
Discord9Revive_CFLAGS = -fobjc-arc
Discord9Revive_FRAMEWORKS = Foundation UIKit

include $(THEOS_MAKE_PATH)/tweak.mk
