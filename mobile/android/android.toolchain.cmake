# whisper.cpp (whisper-rs-sys) is built with CMake. The cmake crate only treats a build as an Android NDK one
# when the toolchain file has this name, so this wraps the NDK's file and fixes the ABI and API level.
set(ANDROID_ABI arm64-v8a)
set(ANDROID_PLATFORM android-26)
file(TO_CMAKE_PATH "$ENV{ANDROID_NDK_ROOT}" MEDUSA_NDK) # Windows paths have backslashes
include(${MEDUSA_NDK}/build/cmake/android.toolchain.cmake)
