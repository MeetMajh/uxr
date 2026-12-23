#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>
#include <libvirtualhid/libvirtualhid.hpp>

using json = nlohmann::json;

namespace {
float axis_value(const json& values, std::size_t index) {
  if (!values.is_array() || index >= values.size() || !values[index].is_number()) return 0.0F;
  const auto value = values[index].get<float>();
  if (!std::isfinite(value)) return 0.0F;
  return std::clamp(value, -1.0F, 1.0F);
}
float button_value(const json& values, std::size_t index) {
  if (!values.is_array() || index >= values.size() || !values[index].is_number()) return 0.0F;
  const auto value = values[index].get<float>();
  if (!std::isfinite(value)) return 0.0F;
  return std::clamp(value, 0.0F, 1.0F);
}

lvh::GamepadState make_state(const json& message) {
  lvh::GamepadState state{};
  const auto axes = message.value("axes", json::array());
  const auto buttons = message.value("buttons", json::array());

  // Browser Gamepad API standard mapping.
  state.left_stick = { axis_value(axes, 0), -axis_value(axes, 1) };
  state.right_stick = { axis_value(axes, 2), -axis_value(axes, 3) };
  state.left_trigger = button_value(buttons, 6);
  state.right_trigger = button_value(buttons, 7);

  constexpr std::array<lvh::GamepadButton, 4> face = {
    lvh::GamepadButton::a, lvh::GamepadButton::b,
    lvh::GamepadButton::x, lvh::GamepadButton::y
  };
  for (std::size_t i = 0; i < face.size(); ++i) state.buttons.set(face[i], button_value(buttons, i) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::left_shoulder, button_value(buttons, 4) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::right_shoulder, button_value(buttons, 5) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::back, button_value(buttons, 8) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::start, button_value(buttons, 9) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::left_stick, button_value(buttons, 10) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::right_stick, button_value(buttons, 11) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::dpad_up, button_value(buttons, 12) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::dpad_down, button_value(buttons, 13) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::dpad_left, button_value(buttons, 14) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::dpad_right, button_value(buttons, 15) >= 0.5F);
  state.buttons.set(lvh::GamepadButton::guide, button_value(buttons, 16) >= 0.5F);
  return state;
}
}

int main() {
  try {
    lvh::RuntimeOptions runtime_options;
    runtime_options.backend = lvh::BackendKind::platform_default;
    auto runtime = lvh::Runtime::create(runtime_options);

    // Xbox 360 is selected for compatibility with legacy XInput consumers.
    // Other profiles can be added as explicit resource/device policy settings.
    auto created = runtime->create_gamepad(lvh::profiles::xbox_360());
    if (!created) {
      std::cerr << "UXR_GAMEPAD_ERROR " << created.status.message() << std::endl;
      return 3;
    }
    auto& gamepad = *created.gamepad;
    std::cout << "UXR_GAMEPAD_READY" << std::endl;

    std::string line;
    while (std::getline(std::cin, line)) {
      if (line.size() > 8192) continue;
      try {
        const auto message = json::parse(line);
        if (!message.is_object()) continue;
        const auto type = message.value("type", std::string{});
        if (type == "release") {
          gamepad.submit(lvh::GamepadState{});
          continue;
        }
        if (type != "gamepad") continue;
        const auto axes = message.value("axes", json::array());
        const auto buttons = message.value("buttons", json::array());
        if (!axes.is_array() || axes.size() > 8 || !buttons.is_array() || buttons.size() > 24) continue;
        gamepad.submit(make_state(message));
      } catch (const json::exception&) {
        // Invalid or stale input packets are ignored; the helper remains alive.
      }
    }
    gamepad.submit(lvh::GamepadState{});
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "UXR_GAMEPAD_ERROR " << error.what() << std::endl;
    return 4;
  }
}
