#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let args: Vec<_> = std::env::args().skip(1).collect();
        if args.first().is_some_and(|arg| arg == "--mcp") {
            if let Err(error) = sloy_core::mcp::run_stdio(&args[1..]) {
                eprintln!("{error}");
                std::process::exit(1);
            }
            return;
        }
    }
    sloy_lib::run()
}
