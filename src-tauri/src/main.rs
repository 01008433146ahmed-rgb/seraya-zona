// Prevents additional console window on Windows in release builds (VK Play requirement).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Force ANGLE D3D11 backend on Windows WebView2 to prevent WebGL shader drop-outs
    // on older NVIDIA/AMD/Intel drivers and keep frame pacing stable without Electron overhead.
    #[cfg(target_os = "windows")]
    {
        const REQUIRED_FLAG: &str = "--use-angle=d3d11";
        let current = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
        if !current.contains(REQUIRED_FLAG) {
            let merged = if current.trim().is_empty() {
                format!("{REQUIRED_FLAG} --enable-webgl --ignore-gpu-blocklist")
            } else {
                format!("{current} {REQUIRED_FLAG}")
            };
            std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
        }
    }

    seraya_zona_lib::run();
}
