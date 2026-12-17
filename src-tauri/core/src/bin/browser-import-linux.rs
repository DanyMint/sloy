fn main() {
    #[cfg(target_os = "linux")]
    if let Err(error) = sloy_core::browser_import_linux::run(std::env::args_os().skip(1).collect())
    {
        eprintln!("{error}");
        std::process::exit(1);
    }
    #[cfg(not(target_os = "linux"))]
    {
        eprintln!("Browser import is available only on Linux");
        std::process::exit(1);
    }
}
