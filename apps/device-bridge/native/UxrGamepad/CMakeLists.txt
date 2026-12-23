cmake_minimum_required(VERSION 3.25)
project(uxr_gamepad LANGUAGES CXX)

include(FetchContent)

# One C++ runtime for the helper and everything it links: static, so the
# helper runs on a host without the Visual C++ redistributable installed.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Pin both dependencies. The UXR helper consumes the public libvirtualhid API;
# the separately licensed Windows driver package is installed by the user/admin.
FetchContent_Declare(
  libvirtualhid
  GIT_REPOSITORY https://github.com/LizardByte/libvirtualhid.git
  GIT_TAG v2026.829.2338.54
  GIT_SHALLOW TRUE
)
FetchContent_Declare(
  nlohmann_json
  GIT_REPOSITORY https://github.com/nlohmann/json.git
  GIT_TAG v3.12.0
  GIT_SHALLOW TRUE
)
set(BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LIBVIRTUALHID_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LIBVIRTUALHID_BUILD_WINDOWS_DRIVER OFF CACHE BOOL "" FORCE)
set(LIBVIRTUALHID_ENABLE_PACKAGING OFF CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(libvirtualhid nlohmann_json)

add_executable(UxrGamepad main.cpp)
target_link_libraries(UxrGamepad PRIVATE libvirtualhid::libvirtualhid nlohmann_json::nlohmann_json)
target_compile_definitions(UxrGamepad PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX)
if(MSVC)
  target_compile_options(UxrGamepad PRIVATE /W4 /permissive- /EHsc)
  set_property(TARGET UxrGamepad PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()
