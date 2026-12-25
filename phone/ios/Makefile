TARGET := iphone:clang:9.3:9.0
ARCHS = armv7
INSTALL_TARGET_PROCESSES = NetPhone
THEOS_PLATFORM_DEB_COMPRESSION_TYPE = gzip

include $(THEOS)/makefiles/common.mk

APPLICATION_NAME = NetPhone
NetPhone_FILES = main.m NPSocket.m NPAudio.m
NetPhone_CFLAGS = -fobjc-arc -Wno-deprecated-declarations
NetPhone_FRAMEWORKS = Foundation UIKit CoreGraphics QuartzCore CFNetwork AVFoundation AudioToolbox

include $(THEOS_MAKE_PATH)/application.mk
