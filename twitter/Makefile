# 4sを含む32bit機専用
TARGET := iphone:clang:9.3:9.0
ARCHS = armv7
INSTALL_TARGET_PROCESSES = Twitter
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

TWEAK_NAME = Twitter9Revive
Twitter9Revive_FILES = Tweak.m Permission.m
Twitter9Revive_CFLAGS = -fobjc-arc
Twitter9Revive_FRAMEWORKS = Foundation UIKit Security CoreImage CoreGraphics QuartzCore

include $(THEOS_MAKE_PATH)/tweak.mk
