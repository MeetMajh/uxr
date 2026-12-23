using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Diagnostics;
using Microsoft.Win32;

// UXR's input helper is intentionally narrow: it can send a small allow-list of
// keyboard and pointer events only while the exact selected HWND is foreground.
// It has no shell, process, filesystem, clipboard, or arbitrary window APIs.
internal static class Program
{
    private const uint InputKeyboard = 1;
    private const uint InputMouse = 0;
    private const uint KeyUp = 0x0002;
    private const uint MouseLeftDown = 0x0002, MouseLeftUp = 0x0004;
    private const uint MouseRightDown = 0x0008, MouseRightUp = 0x0010;
    private const uint MouseMiddleDown = 0x0020, MouseMiddleUp = 0x0040;
    private const uint MouseWheel = 0x0800, MouseHWheel = 0x1000;
    private static readonly HashSet<byte> Pressed = new();
    private static readonly Dictionary<string, byte> Keys = BuildKeyMap();
    private static nint Target;
    private static uint ExpectedProcessId;
    private static int MouseButtons;

    private static async Task<int> Main(string[] args)
    {
        if (args.Contains("--inventory", StringComparer.Ordinal))
        {
            Console.WriteLine(JsonSerializer.Serialize(DiscoverApplications()));
            return 0;
        }

        var hwndIndex = Array.IndexOf(args, "--hwnd");
        if (hwndIndex < 0 || hwndIndex + 1 >= args.Length ||
            !long.TryParse(args[hwndIndex + 1], out var hwndValue) || hwndValue <= 0)
            return 2;
        Target = (nint)hwndValue;
        if (!TryBindTargetProcess()) return 3;
        Console.WriteLine("UXR_INPUT_READY");
        Console.Out.Flush();

        Console.CancelKeyPress += (_, e) => { e.Cancel = true; ReleaseAll(); Environment.Exit(0); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) => ReleaseAll();

        var wasTargetForeground = false;
        var readTask = Console.In.ReadLineAsync();
        while (true)
        {
            // Poll focus while the input pipe is idle. This releases any held key or
            // mouse button if the local user switches away from the selected window.
            var completed = await Task.WhenAny(readTask, Task.Delay(100));
            if (completed != readTask)
            {
                if (wasTargetForeground && !TargetIsForeground())
                {
                    ReleaseAll();
                    wasTargetForeground = false;
                }
                continue;
            }
            var line = await readTask;
            if (line is null) break;
            readTask = Console.In.ReadLineAsync();
            if (line.Length > 4096) continue;
            try
            {
                using var document = JsonDocument.Parse(line);
                var root = document.RootElement;
                var type = GetString(root, "type");
                if (type == "release") { ReleaseAll(); continue; }
                if (!TargetIsForeground())
                {
                    if (wasTargetForeground) ReleaseAll();
                    wasTargetForeground = false;
                    continue;
                }
                wasTargetForeground = true;
                switch (type)
                {
                    case "desktop_key": HandleKey(root); break;
                    case "pointer": HandlePointer(root); break;
                    case "wheel": HandleWheel(root); break;
                }
            }
            catch (JsonException) { /* Invalid input envelopes are discarded. */ }
            catch (Exception) { /* The input process must not crash the agent UI. */ }
        }
        ReleaseAll();
        return 0;
    }


    private sealed record LocalApplication(
        string ApplicationId,
        string Name,
        string Publisher,
        string Version,
        string Source,
        string LaunchKind,
        string LaunchTarget,
        string WorkingDirectory);

    private static IReadOnlyList<LocalApplication> DiscoverApplications()
    {
        var found = new Dictionary<string, LocalApplication>(StringComparer.OrdinalIgnoreCase);
        var startMenuRoots = new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Microsoft", "Windows", "Start Menu", "Programs"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Microsoft", "Windows", "Start Menu", "Programs")
        }.Where(Directory.Exists).Distinct(StringComparer.OrdinalIgnoreCase);

        object? shell = null;
        try
        {
            var shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType is not null) shell = Activator.CreateInstance(shellType);
            foreach (var root in startMenuRoots)
            {
                IEnumerable<string> shortcuts;
                try { shortcuts = Directory.EnumerateFiles(root, "*.lnk", SearchOption.AllDirectories).Take(1500).ToArray(); }
                catch { continue; }
                foreach (var shortcutPath in shortcuts)
                {
                    try
                    {
                        if (shell is null) break;
                        dynamic shellObject = shell;
                        dynamic shortcut = shellObject.CreateShortcut(shortcutPath);
                        var target = Convert.ToString(shortcut.TargetPath) ?? string.Empty;
                        var working = Convert.ToString(shortcut.WorkingDirectory) ?? string.Empty;
                        if (string.IsNullOrWhiteSpace(target)) continue;
                        target = Environment.ExpandEnvironmentVariables(target.Trim().Trim('"'));
                        if (!Path.IsPathFullyQualified(target) || !File.Exists(target)) continue;
                        target = Path.GetFullPath(target);
                        if (!string.Equals(Path.GetExtension(target), ".exe", StringComparison.OrdinalIgnoreCase)) continue;
                        var executableName = Path.GetFileName(target);
                        if (BlockedExecutableNames.Contains(executableName)) continue;
                        var name = Path.GetFileNameWithoutExtension(shortcutPath);
                        if (string.IsNullOrWhiteSpace(name) || IsNoiseApplicationName(name)) continue;
                        working = string.IsNullOrWhiteSpace(working) || !Directory.Exists(working) ? Path.GetDirectoryName(target) ?? string.Empty : Environment.ExpandEnvironmentVariables(working);
                        var version = string.Empty;
                        try { version = FileVersionInfo.GetVersionInfo(target).FileVersion ?? string.Empty; } catch { }
                        AddApplication(found, name, FileVersionInfo.GetVersionInfo(target).CompanyName ?? string.Empty, version, "start-menu", "executable", target, working);
                    }
                    catch { /* A broken shortcut must not break the device inventory. */ }
                }
            }
        }
        finally
        {
            if (shell is not null && Marshal.IsComObject(shell)) Marshal.FinalReleaseComObject(shell);
        }

        foreach (var app in DiscoverPackagedStartApps())
            AddApplication(found, app.Name, app.Publisher, app.Version, "windows-apps-folder", "appsfolder", app.AppId, string.Empty);

        // Add conventional installed Win32 applications that have no Start Menu shortcut.
        // UninstallString is deliberately ignored: only an existing executable extracted
        // from DisplayIcon can become a launch candidate.
        foreach (var app in DiscoverRegistryApplications())
            AddApplication(found, app.Name, app.Publisher, app.Version, "registry", "executable", app.ExecutablePath, app.WorkingDirectory);

        return found.Values.OrderBy(x => x.Name, StringComparer.OrdinalIgnoreCase).Take(500).ToArray();
    }

    private sealed record RegistryApplication(string Name, string Publisher, string Version, string ExecutablePath, string WorkingDirectory);

    private static IReadOnlyList<RegistryApplication> DiscoverRegistryApplications()
    {
        var rows = new List<RegistryApplication>();
        var views = new[] { RegistryView.Registry64, RegistryView.Registry32 };
        foreach (var view in views)
        {
            try
            {
                using var baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view);
                ReadUninstallBranch(baseKey, @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", rows);
            }
            catch { /* Registry view unavailable. */ }
        }
        try
        {
            using var currentUser = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Default);
            ReadUninstallBranch(currentUser, @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", rows);
        }
        catch { /* Current-user install inventory unavailable. */ }
        return rows.Take(1000).ToArray();
    }

    private static void ReadUninstallBranch(RegistryKey baseKey, string path, List<RegistryApplication> rows)
    {
        using var branch = baseKey.OpenSubKey(path, writable: false);
        if (branch is null) return;
        foreach (var subKeyName in branch.GetSubKeyNames().Take(2000))
        {
            try
            {
                using var item = branch.OpenSubKey(subKeyName, writable: false);
                if (item is null) continue;
                var name = Convert.ToString(item.GetValue("DisplayName")) ?? string.Empty;
                if (string.IsNullOrWhiteSpace(name) || IsNoiseApplicationName(name)) continue;
                var icon = Convert.ToString(item.GetValue("DisplayIcon")) ?? string.Empty;
                var executable = ParseDisplayIconPath(icon);
                if (executable is null || !File.Exists(executable)) continue;
                if (BlockedExecutableNames.Contains(Path.GetFileName(executable))) continue;
                var working = Convert.ToString(item.GetValue("InstallLocation")) ?? string.Empty;
                working = Environment.ExpandEnvironmentVariables(working.Trim().Trim('"'));
                if (!Directory.Exists(working)) working = Path.GetDirectoryName(executable) ?? string.Empty;
                rows.Add(new RegistryApplication(
                    name,
                    Convert.ToString(item.GetValue("Publisher")) ?? string.Empty,
                    Convert.ToString(item.GetValue("DisplayVersion")) ?? string.Empty,
                    executable,
                    working));
            }
            catch { /* Ignore malformed or inaccessible uninstall records. */ }
        }
    }

    private static string? ParseDisplayIconPath(string displayIcon)
    {
        if (string.IsNullOrWhiteSpace(displayIcon)) return null;
        var value = Environment.ExpandEnvironmentVariables(displayIcon.Trim());
        string candidate;
        if (value.StartsWith('"'))
        {
            var end = value.IndexOf('"', 1);
            if (end <= 1) return null;
            candidate = value[1..end];
        }
        else
        {
            var exeEnd = value.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
            if (exeEnd < 0) return null;
            candidate = value[..(exeEnd + 4)].Trim();
        }
        candidate = candidate.Trim().Trim('"');
        if (!Path.IsPathFullyQualified(candidate) || !string.Equals(Path.GetExtension(candidate), ".exe", StringComparison.OrdinalIgnoreCase)) return null;
        return Path.GetFullPath(candidate);
    }

    private sealed record PackagedStartApp(string Name, string AppId, string Publisher = "", string Version = "");

    private static IReadOnlyList<PackagedStartApp> DiscoverPackagedStartApps()
    {
        // Get-StartApps is used as a read-only Windows shell inventory. The script is
        // constant; no user-supplied text is interpolated into a PowerShell command.
        try
        {
            using var process = new Process();
            process.StartInfo = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe"),
                Arguments = "-NoLogo -NoProfile -NonInteractive -Command \"Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            if (!process.Start()) return Array.Empty<PackagedStartApp>();
            var outputTask = process.StandardOutput.ReadToEndAsync();
            if (!process.WaitForExit(6000)) { process.Kill(true); return Array.Empty<PackagedStartApp>(); }
            var output = outputTask.GetAwaiter().GetResult();
            if (string.IsNullOrWhiteSpace(output) || output.Length > 2_000_000) return Array.Empty<PackagedStartApp>();
            using var document = JsonDocument.Parse(output);
            var rows = document.RootElement.ValueKind == JsonValueKind.Array
                ? document.RootElement.EnumerateArray().ToArray()
                : new[] { document.RootElement };
            return rows.Select(row => new PackagedStartApp(
                    row.TryGetProperty("Name", out var name) ? name.GetString() ?? string.Empty : string.Empty,
                    row.TryGetProperty("AppID", out var appId) ? appId.GetString() ?? string.Empty : string.Empty))
                .Where(x => !string.IsNullOrWhiteSpace(x.Name) && !string.IsNullOrWhiteSpace(x.AppId) && x.AppId.Length <= 512)
                .Where(x => !IsNoiseApplicationName(x.Name))
                .Take(500).ToArray();
        }
        catch { return Array.Empty<PackagedStartApp>(); }
    }

    private static readonly HashSet<string> BlockedExecutableNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "cmd.exe", "powershell.exe", "pwsh.exe", "wscript.exe", "cscript.exe", "mshta.exe",
        "rundll32.exe", "regsvr32.exe", "reg.exe", "schtasks.exe", "sc.exe", "wmic.exe",
        "control.exe", "mmc.exe", "taskmgr.exe", "explorer.exe", "conhost.exe", "OpenConsole.exe"
    };

    private static bool IsNoiseApplicationName(string name)
    {
        var value = name.Trim();
        return value.Length < 2 || value.Contains("uninstall", StringComparison.OrdinalIgnoreCase) ||
            value.Contains("repair", StringComparison.OrdinalIgnoreCase) ||
            value.Contains("modify", StringComparison.OrdinalIgnoreCase) ||
            value.Contains("readme", StringComparison.OrdinalIgnoreCase);
    }

    private static void AddApplication(Dictionary<string, LocalApplication> found, string name, string publisher,
        string version, string source, string launchKind, string launchTarget, string workingDirectory)
    {
        if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(launchTarget)) return;
        var stable = $"{launchKind}|{launchTarget.Trim().ToLowerInvariant()}";
        var appId = "winapp_" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(stable))).ToLowerInvariant()[..24];
        if (found.ContainsKey(appId)) return;
        found[appId] = new LocalApplication(appId, name.Trim()[..Math.Min(120, name.Trim().Length)],
            (publisher ?? string.Empty).Trim()[..Math.Min(160, (publisher ?? string.Empty).Trim().Length)],
            (version ?? string.Empty).Trim()[..Math.Min(60, (version ?? string.Empty).Trim().Length)], source,
            launchKind, launchTarget, workingDirectory);
    }

    private static bool TryBindTargetProcess()
    {
        if (!IsWindow(Target)) return false;
        var threadId = GetWindowThreadProcessId(Target, out var processId);
        if (threadId == 0 || processId == 0) return false;
        ExpectedProcessId = processId;
        return true;
    }

    private static bool TargetBelongsToExpectedProcess() => IsWindow(Target) && GetWindowThreadProcessId(Target, out var processId) != 0 && processId == ExpectedProcessId;
    private static bool TargetIsForeground() => TargetBelongsToExpectedProcess() && GetForegroundWindow() == Target;
    private static string? GetString(JsonElement root, string name) => root.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    private static bool GetBool(JsonElement root, string name) => root.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;
    private static double GetNumber(JsonElement root, string name) => root.TryGetProperty(name, out var v) && v.TryGetDouble(out var n) ? n : 0;

    private static void HandleKey(JsonElement root)
    {
        var code = GetString(root, "code");
        if (code is null || code == "F4") return;
        var pressed = GetBool(root, "pressed");
        if (code == "ShiftLeft") { SetModifier(0xA0, pressed); return; }
        if (code == "ShiftRight") { SetModifier(0xA1, pressed); return; }
        if (code == "ControlLeft") { SetModifier(0xA2, pressed); return; }
        if (code == "ControlRight") { SetModifier(0xA3, pressed); return; }
        if (!Keys.TryGetValue(code, out var vk)) return;
        var ctrl = GetBool(root, "ctrl");
        // Modifier keys are sent as explicit left/right key events. Modifier flags
        // here are used only to block clipboard shortcuts without synthesizing
        // generic modifier key state that could become stuck after key-up.
        if (ctrl && (code is "KeyC" or "KeyX" or "KeyV")) return;
        if (pressed)
        {
            if (Pressed.Add(vk)) SendKey(vk, false);
        }
        else if (Pressed.Remove(vk)) SendKey(vk, true);
    }

    private static void SetModifier(byte key, bool down)
    {
        if (down)
        {
            if (Pressed.Add(key)) SendKey(key, false);
        }
        else if (Pressed.Remove(key)) SendKey(key, true);
    }

    private static void HandlePointer(JsonElement root)
    {
        var x = Math.Clamp(GetNumber(root, "x"), 0, 1);
        var y = Math.Clamp(GetNumber(root, "y"), 0, 1);
        var buttons = (int)Math.Clamp(GetNumber(root, "buttons"), 0, 7);
        if (!GetClientRect(Target, out var rect)) return;
        var point = new Point { X = rect.Left + (int)Math.Round((rect.Right - rect.Left - 1) * x), Y = rect.Top + (int)Math.Round((rect.Bottom - rect.Top - 1) * y) };
        if (!ClientToScreen(Target, ref point)) return;
        SetCursorPos(point.X, point.Y);
        TransitionMouse(MouseButtons, buttons);
        MouseButtons = buttons;
    }

    private static void HandleWheel(JsonElement root)
    {
        var x = Math.Clamp(GetNumber(root, "x"), 0, 1);
        var y = Math.Clamp(GetNumber(root, "y"), 0, 1);
        if (GetClientRect(Target, out var rect))
        {
            var point = new Point { X = rect.Left + (int)Math.Round((rect.Right - rect.Left - 1) * x), Y = rect.Top + (int)Math.Round((rect.Bottom - rect.Top - 1) * y) };
            if (ClientToScreen(Target, ref point)) SetCursorPos(point.X, point.Y);
        }
        var deltaY = (int)Math.Clamp(GetNumber(root, "deltaY"), -1200, 1200);
        var deltaX = (int)Math.Clamp(GetNumber(root, "deltaX"), -1200, 1200);
        if (deltaY != 0) SendMouse(MouseWheel, unchecked((uint)deltaY));
        if (deltaX != 0) SendMouse(MouseHWheel, unchecked((uint)deltaX));
    }

    private static void TransitionMouse(int before, int after)
    {
        if (((before ^ after) & 1) != 0) SendMouse((after & 1) != 0 ? MouseLeftDown : MouseLeftUp, 0);
        if (((before ^ after) & 2) != 0) SendMouse((after & 2) != 0 ? MouseRightDown : MouseRightUp, 0);
        if (((before ^ after) & 4) != 0) SendMouse((after & 4) != 0 ? MouseMiddleDown : MouseMiddleUp, 0);
    }

    private static void ReleaseAll()
    {
        // Only release synthetic inputs created by this helper. Key-up and mouse-up
        // events prevent a held control from remaining logically stuck on focus loss.
        foreach (var key in Pressed.ToArray()) SendKey(key, true);
        Pressed.Clear();
        TransitionMouse(MouseButtons, 0);
        MouseButtons = 0;
    }

    private static void SendKey(byte vk, bool up)
    {
        var input = new Input { Type = InputKeyboard, Union = new InputUnion { Keyboard = new KeyboardInput { VirtualKey = vk, Flags = up ? KeyUp : 0 } } };
        SendInput(1, new[] { input }, Marshal.SizeOf<Input>());
    }

    private static void SendMouse(uint flags, uint data)
    {
        var input = new Input { Type = InputMouse, Union = new InputUnion { Mouse = new MouseInput { Flags = flags, MouseData = data } } };
        SendInput(1, new[] { input }, Marshal.SizeOf<Input>());
    }

    private static Dictionary<string, byte> BuildKeyMap()
    {
        var map = new Dictionary<string, byte>(StringComparer.Ordinal);
        for (var i = 0; i < 26; i++) map[$"Key{(char)('A' + i)}"] = (byte)(0x41 + i);
        for (var i = 0; i < 10; i++) map[$"Digit{i}"] = (byte)(0x30 + i);
        for (var i = 0; i < 10; i++) map[$"Numpad{i}"] = (byte)(0x60 + i);
        for (var i = 1; i <= 12; i++) map[$"F{i}"] = (byte)(0x70 + i - 1);
        map["ArrowLeft"] = 0x25; map["ArrowUp"] = 0x26; map["ArrowRight"] = 0x27; map["ArrowDown"] = 0x28;
        map["Enter"] = 0x0D; map["NumpadEnter"] = 0x0D; map["Backspace"] = 0x08; map["Tab"] = 0x09; map["Escape"] = 0x1B;
        map["Space"] = 0x20; map["Delete"] = 0x2E; map["Insert"] = 0x2D;
        map["Home"] = 0x24; map["End"] = 0x23; map["PageUp"] = 0x21; map["PageDown"] = 0x22;
        map["Minus"] = 0xBD; map["Equal"] = 0xBB; map["BracketLeft"] = 0xDB; map["BracketRight"] = 0xDD;
        map["Backslash"] = 0xDC; map["Semicolon"] = 0xBA; map["Quote"] = 0xDE; map["Comma"] = 0xBC;
        map["Period"] = 0xBE; map["Slash"] = 0xBF; map["Backquote"] = 0xC0;
        return map;
    }

    [StructLayout(LayoutKind.Sequential)] private struct Point { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct Input { public uint Type; public InputUnion Union; }
    [StructLayout(LayoutKind.Explicit)] private struct InputUnion { [FieldOffset(0)] public MouseInput Mouse; [FieldOffset(0)] public KeyboardInput Keyboard; }
    [StructLayout(LayoutKind.Sequential)] private struct MouseInput { public int X, Y; public uint MouseData, Flags, Time; public nint ExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] private struct KeyboardInput { public ushort VirtualKey, ScanCode; public uint Flags, Time; public nint ExtraInfo; }

    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool IsWindow(nint hWnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint hWnd, out uint processId);
    [DllImport("user32.dll")] private static extern bool GetClientRect(nint hWnd, out Rect rect);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(nint hWnd, ref Point point);
    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint count, Input[] inputs, int size);
}
