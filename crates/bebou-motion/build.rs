//! Compiles the macOS Objective-C VideoToolbox + CVMetalTextureCache zero-copy bridge.

fn main() {
    println!("cargo:rerun-if-changed=native/vt_bridge.m");

    #[cfg(target_os = "macos")]
    {
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
            cc::Build::new()
                .file("native/vt_bridge.m")
                .flag("-fobjc-arc")
                .flag("-O3")
                .flag("-Wall")
                .flag("-Wextra")
                .flag("-Wno-unused-parameter")
                .compile("bebou_vt_bridge");

            for framework in [
                "AVFoundation",
                "VideoToolbox",
                "CoreVideo",
                "CoreMedia",
                "Metal",
                "Foundation",
                "IOSurface",
            ] {
                println!("cargo:rustc-link-lib=framework={framework}");
            }
        }
    }
}
