# LOCY — this app was made by Abalayla (Ammar)
cmake_minimum_required(VERSION 3.18)

project("locy-llama" VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED true)

if(NOT DEFINED LOCY_LLAMA_DIR)
    set(LOCY_LLAMA_DIR "$ENV{LOCY_LLAMA_DIR}")
endif()

if(NOT EXISTS "${LOCY_LLAMA_DIR}/include/llama.h")
    message(FATAL_ERROR "llama.cpp sources not found at '${LOCY_LLAMA_DIR}'. Set locy.llamaDir in android/local.properties.")
endif()

message(STATUS "Using llama.cpp from ${LOCY_LLAMA_DIR}")

set(LLAMA_BUILD_MTMD ON CACHE BOOL "Build libmtmd for LOCY vision" FORCE)

add_subdirectory(${LOCY_LLAMA_DIR} build-llama EXCLUDE_FROM_ALL)

add_library(locyllama SHARED
    locy_llama.cpp
    locy_vision.cpp)

target_include_directories(locyllama PRIVATE
    ${LOCY_LLAMA_DIR}/include
    ${LOCY_LLAMA_DIR}/ggml/include
    ${LOCY_LLAMA_DIR}/tools/mtmd)

target_link_libraries(locyllama
    llama
    mtmd
    android
    log)
