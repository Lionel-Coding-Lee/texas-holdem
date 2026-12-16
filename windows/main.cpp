#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0a00
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <dwmapi.h>
#include <strsafe.h>
#include "WebView2.h"

namespace {
constexpr wchar_t title[] = L"德州扑克";
constexpr wchar_t className[] = L"TexasHoldem.Offline.Main.1";
constexpr wchar_t host[] = L"table.holdem.example";
constexpr wchar_t gameUrl[] = L"https://table.holdem.example/index.html";
constexpr UINT failMessage = WM_APP + 1;
constexpr UINT fullscreenMessage = WM_APP + 2;
constexpr UINT_PTR startupTimer = 1;
constexpr DWORD windowStyle = WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN;
constexpr size_t pathCapacity = 1024;
using Path = wchar_t[pathCapacity];

HWND window;
HBRUSH background;
ICoreWebView2Controller *controller;
ICoreWebView2 *web;
Path content, page, profile, loader;
bool closing, failed, fullscreen, loaded;
WINDOWPLACEMENT previous{};

bool directory(PCWSTR name) {
    return CreateDirectoryW(name, nullptr) ||
        (GetLastError() == ERROR_ALREADY_EXISTS &&
         (GetFileAttributesW(name) & FILE_ATTRIBUTE_DIRECTORY));
}

bool join(Path &dst, PCWSTR dir, PCWSTR filename) {
    return SUCCEEDED(StringCchPrintfW(dst, pathCapacity, L"%ls\\%ls", dir, filename));
}

// Publish resources by atomic rename. Never open user-provided DLLs from
// the working directory. A running browser's profile is kept separately.
bool publish(PCWSTR dir, const Path &destination, int resource) {
    HRSRC info = FindResourceW(nullptr, MAKEINTRESOURCEW(resource), RT_RCDATA);
    if (!info) return false;
    DWORD size = SizeofResource(nullptr, info);
    const auto *data = static_cast<const BYTE *>(LockResource(LoadResource(nullptr, info)));
    if (!data || !size) return false;
    Path temp;
    if (FAILED(StringCchPrintfW(temp, pathCapacity, L"%ls\\resource-%d-%lu.tmp",
                                 dir, resource, GetCurrentProcessId()))) return false;
    HANDLE file = CreateFileW(temp, GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                              FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    DWORD written = 0;
    bool ok = WriteFile(file, data, size, &written, nullptr) && written == size;
    CloseHandle(file);
    if (ok && MoveFileExW(temp, destination, MOVEFILE_REPLACE_EXISTING)) return true;
    DeleteFileW(temp);
    return false;
}

bool prepareFiles() {
    wchar_t local[MAX_PATH];
    Path root, runtime, notices;
    if (FAILED(SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA | CSIDL_FLAG_CREATE,
                                 nullptr, SHGFP_TYPE_CURRENT, local))) return false;
    if (!join(root, local, L"TexasHoldemOffline") || !directory(root) ||
        !join(content, root, L"Table") || !directory(content) ||
        !join(page, content, L"index.html") || !publish(content, page, 101) ||
        !join(notices, root, L"Licenses.txt") || !publish(root, notices, 103) ||
        !join(profile, root, L"Profile")) return false;
#if defined(_M_ARM64) || defined(__aarch64__)
    constexpr auto architecture = L"arm64";
#else
    constexpr auto architecture = L"x64";
#endif
    // Failure to write the loader can still use the offline browser path.
    if (!join(runtime, root, architecture) || !directory(runtime) ||
        !join(loader, runtime, L"WebView2Loader.dll") || !publish(runtime, loader, 102)) {
        loader[0] = 0;
    }
    return true;
}

void resize() {
    if (!controller || closing) return;
    RECT rect;
    GetClientRect(window, &rect);
    controller->put_Bounds(rect);
    controller->put_IsVisible(!IsIconic(window));
}

void setFullscreen(bool on) {
    if (on == fullscreen || closing) return;
    if (on) {
        MONITORINFO monitor{};
        monitor.cbSize = sizeof(monitor);
        previous.length = sizeof(previous);
        if (!GetWindowPlacement(window, &previous) ||
            !GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &monitor)) return;
        fullscreen = true;
        const RECT r = monitor.rcMonitor;
        SetWindowLongPtrW(window, GWL_STYLE, WS_POPUP | WS_VISIBLE | WS_CLIPCHILDREN);
        SetWindowPos(window, HWND_TOP, r.left, r.top, r.right-r.left, r.bottom-r.top,
                     SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
    } else {
        fullscreen = false;
        SetWindowLongPtrW(window, GWL_STYLE, windowStyle | WS_VISIBLE);
        SetWindowPlacement(window, &previous);
        SetWindowPos(window, nullptr, 0,0,0,0,
                     SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);
    }
    resize();
}

void stopWeb() {
    if (controller) controller->Close();
    if (web) web->Release();
    if (controller) controller->Release();
    controller = nullptr;
    web = nullptr;
}

// WebView2 callbacks must return before showing a modal UI or closing the
// controller. Report errors to the owning STA via its normal message loop.
HRESULT fail(HRESULT error) {
    if (!closing && !failed) {
        failed = true;
        PostMessageW(window, failMessage, static_cast<WPARAM>(error), 0);
    }
    return S_OK;
}

// Each COM handler lives for the whole process, including asynchronous startup
// and shutdown. No reference to the controller is captured by a callback.
template<class Interface, const IID &id>
struct Handler : Interface {
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (!IsEqualIID(iid, IID_IUnknown) && !IsEqualIID(iid, id)) return E_NOINTERFACE;
        *out = static_cast<Interface *>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return 2; }
    ULONG STDMETHODCALLTYPE Release() override { return 1; }
};

struct Starting final : Handler<ICoreWebView2NavigationStartingEventHandler,
                                IID_ICoreWebView2NavigationStartingEventHandler> {
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *args) override {
        LPWSTR uri = nullptr;
        bool allow = SUCCEEDED(args->get_Uri(&uri)) && uri && lstrcmpW(uri, gameUrl)==0;
        CoTaskMemFree(uri);
        if (!allow) args->put_Cancel(TRUE);
        return S_OK;
    }
} starting;

struct Navigated final : Handler<ICoreWebView2NavigationCompletedEventHandler,
                                 IID_ICoreWebView2NavigationCompletedEventHandler> {
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs *args) override {
        if (closing || failed) return S_OK;
        BOOL ok = FALSE;
        args->get_IsSuccess(&ok);
        if (!ok && !loaded) return fail(E_FAIL);
        loaded = true;
        KillTimer(window, startupTimer);
        resize();
        if (controller && GetForegroundWindow() == window)
            controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return S_OK;
    }
} navigated;

struct FullscreenChanged final : Handler<ICoreWebView2ContainsFullScreenElementChangedEventHandler,
                                         IID_ICoreWebView2ContainsFullScreenElementChangedEventHandler> {
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2 *sender, IUnknown *) override {
        BOOL on = FALSE;
        if (!closing && SUCCEEDED(sender->get_ContainsFullScreenElement(&on)))
            PostMessageW(window, fullscreenMessage, on, 0);
        return S_OK;
    }
} fullscreenChanged;

struct ProcessFailed final : Handler<ICoreWebView2ProcessFailedEventHandler,
                                     IID_ICoreWebView2ProcessFailedEventHandler> {
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *args) override {
        COREWEBVIEW2_PROCESS_FAILED_KIND kind;
        if (SUCCEEDED(args->get_ProcessFailedKind(&kind)) &&
            (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED ||
             kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED)) return fail(E_ABORT);
        return S_OK;
    }
} processFailed;

struct Created final : Handler<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
                               IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler> {
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT hr, ICoreWebView2Controller *result) override {
        if (closing || failed) return S_OK;
        if (FAILED(hr) || !result) return fail(hr);
        controller = result;
        controller->AddRef();
        hr = controller->get_CoreWebView2(&web);
        if (FAILED(hr) || !web) return fail(hr);
        ICoreWebView2_3 *mapping = nullptr;
        hr = web->QueryInterface(IID_ICoreWebView2_3, reinterpret_cast<void **>(&mapping));
        if (FAILED(hr) || !mapping) return fail(hr);
        // WebView2 resolves this reserved hostname directly from the local
        // Table directory. Its fixed origin keeps localStorage across updates.
        hr = mapping->SetVirtualHostNameToFolderMapping(host, content, COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY);
        mapping->Release();
        if (FAILED(hr)) return fail(hr);
        ICoreWebView2Settings *settings = nullptr;
        if (SUCCEEDED(web->get_Settings(&settings)) && settings) {
            settings->put_IsStatusBarEnabled(FALSE);
            settings->put_AreDefaultContextMenusEnabled(FALSE);
            settings->put_AreHostObjectsAllowed(FALSE);
            settings->put_IsWebMessageEnabled(FALSE);
            settings->put_IsZoomControlEnabled(FALSE);
            settings->Release();
        }
        EventRegistrationToken token{};
        hr = web->add_NavigationStarting(&starting, &token);
        if (FAILED(hr)) return fail(hr);
        hr = web->add_NavigationCompleted(&navigated, &token);
        if (FAILED(hr)) return fail(hr);
        web->add_ContainsFullScreenElementChanged(&fullscreenChanged, &token);
        web->add_ProcessFailed(&processFailed, &token);
        resize();
        hr = web->Navigate(gameUrl);
        if (FAILED(hr)) return fail(hr);
        return S_OK;
    }
} created;

struct Environment final : Handler<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
                                   IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler> {
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT hr, ICoreWebView2Environment *result) override {
        if (closing || failed) return S_OK;
        if (FAILED(hr) || !result) return fail(hr);
        hr = result->CreateCoreWebView2Controller(window, &created);
        return FAILED(hr) ? fail(hr) : S_OK;
    }
} environment;

int scaled(int value, UINT dpi) { return MulDiv(value, dpi ? dpi : 96, 96); }
int smaller(int a, int b) { return a < b ? a : b; }

LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM w, LPARAM l) {
    switch (message) {
    case WM_GETMINMAXINFO: {
        auto *limits = reinterpret_cast<MINMAXINFO *>(l);
        UINT dpi = GetDpiForWindow(hwnd);
        MONITORINFO monitor{};
        monitor.cbSize = sizeof(monitor);
        if (!fullscreen && GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor)) {
            RECT r = monitor.rcWork;
            limits->ptMinTrackSize.x = smaller(scaled(860,dpi), r.right-r.left);
            limits->ptMinTrackSize.y = smaller(scaled(620,dpi), r.bottom-r.top);
        }
        return 0;
    }
    case WM_DPICHANGED: {
        const auto *rect = reinterpret_cast<RECT *>(l);
        SetWindowPos(hwnd, nullptr, rect->left, rect->top, rect->right-rect->left,
                     rect->bottom-rect->top, SWP_NOZORDER | SWP_NOACTIVATE);
        return 0;
    }
    case WM_SIZE: resize(); return 0;
    case WM_MOVE:
        if (controller) controller->NotifyParentWindowPositionChanged();
        return 0;
    case WM_SETFOCUS:
        if (controller && loaded && !closing)
            controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return 0;
    case WM_PAINT: {
        PAINTSTRUCT paint;
        HDC dc = BeginPaint(hwnd, &paint);
        if (!loaded) {
            RECT rect;
            GetClientRect(hwnd, &rect);
            SetTextColor(dc, RGB(245,212,145));
            SetBkMode(dc, TRANSPARENT);
            SelectObject(dc, GetStockObject(DEFAULT_GUI_FONT));
            DrawTextW(dc, L"正在准备牌桌…", -1, &rect, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        }
        EndPaint(hwnd, &paint);
        return 0;
    }
    case fullscreenMessage: setFullscreen(w != 0); return 0;
    case WM_TIMER:
        if (w==startupTimer && !loaded) fail(HRESULT_FROM_WIN32(ERROR_TIMEOUT));
        return 0;
    case failMessage: {
        if (closing) return 0;
        KillTimer(hwnd, startupTimer);
        wchar_t messageText[420];
        StringCchPrintfW(messageText, 420,
            L"无法启动内置牌桌（0x%08lX）。\n\n可检查 Microsoft Edge WebView2 运行时，"
            L"或使用默认浏览器打开离线版。浏览器版与应用分别存档。\n\n现在用浏览器打开吗？", (DWORD)w);
        if (MessageBoxW(hwnd, messageText, title, MB_YESNO | MB_ICONINFORMATION)==IDYES) {
            if (reinterpret_cast<INT_PTR>(ShellExecuteW(hwnd, L"open", page, nullptr, nullptr, SW_SHOWNORMAL)) <= 32)
                MessageBoxW(hwnd,L"无法打开浏览器。请检查默认浏览器设置。",title,MB_OK | MB_ICONERROR);
        }
        SendMessageW(hwnd, WM_CLOSE, 0, 0);
        return 0;
    }
    case WM_CLOSE:
        if (!closing) {
            closing = true;
            stopWeb();
            DestroyWindow(hwnd);
        }
        return 0;
    case WM_DESTROY: PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(hwnd, message, w, l);
}
} // namespace

int WINAPI WinMain(HINSTANCE instance, HINSTANCE, LPSTR, int) {
    HANDLE single = CreateMutexW(nullptr, FALSE, L"Local\\TexasHoldem.Offline.Main.1");
    if (single && GetLastError()==ERROR_ALREADY_EXISTS) {
        HWND existing = FindWindowW(className, nullptr);
        if (existing) {
            if (IsIconic(existing)) ShowWindow(existing, SW_RESTORE);
            SetForegroundWindow(existing);
        }
        CloseHandle(single);
        return 0;
    }
    if (!prepareFiles()) {
        MessageBoxW(nullptr, L"无法在本地应用数据目录准备牌桌。请检查磁盘空间与写入权限。",
                    title, MB_ICONERROR | MB_OK);
        return 1;
    }
    HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    bool initialized = SUCCEEDED(hr);
    background = CreateSolidBrush(RGB(8,16,21));
    WNDCLASSW cls{};
    cls.lpfnWndProc = windowProc;
    cls.hInstance = instance;
    cls.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    cls.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    cls.hbrBackground = background;
    cls.lpszClassName = className;
    RECT work{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0);
    UINT dpi = GetDpiForSystem();
    RECT preferred{0,0,scaled(1280,dpi),scaled(820,dpi)};
    AdjustWindowRectExForDpi(&preferred, windowStyle, FALSE, 0, dpi);
    int width = smaller(preferred.right-preferred.left, work.right-work.left);
    int height = smaller(preferred.bottom-preferred.top, work.bottom-work.top);
    if (RegisterClassW(&cls)) {
        window = CreateWindowExW(0, className, title, windowStyle,
            work.left+(work.right-work.left-width)/2, work.top+(work.bottom-work.top-height)/2,
            width, height, nullptr, nullptr, instance, nullptr);
    }
    if (!window) {
        MessageBoxW(nullptr, L"无法创建游戏窗口。", title, MB_ICONERROR | MB_OK);
        return 1;
    }
    BOOL dark = TRUE;
    DwmSetWindowAttribute(window, 20, &dark, sizeof(dark));
    ShowWindow(window, SW_SHOWNORMAL);
    UpdateWindow(window);
    SetTimer(window, startupTimer, 25000, nullptr);
    HMODULE module = loader[0] ? LoadLibraryExW(loader, nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32) : nullptr;
    using Factory = decltype(&CreateCoreWebView2EnvironmentWithOptions);
    auto proc = module ? GetProcAddress(module, "CreateCoreWebView2EnvironmentWithOptions") : nullptr;
    auto createEnvironment = __builtin_bit_cast(Factory, proc);
    if (!initialized) fail(hr);
    else if (!createEnvironment) fail(HRESULT_FROM_WIN32(ERROR_MOD_NOT_FOUND));
    else {
        hr = createEnvironment(nullptr, profile, nullptr, &environment);
        if (FAILED(hr)) fail(hr);
    }
    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)>0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    if (initialized) CoUninitialize();
    // WebView2 may still finish work on a background thread as the application
    // exits. Let the OS unload the loader with the rest of this process.
    if (single) CloseHandle(single);
    return 0;
}
