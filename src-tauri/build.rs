fn main() {
    // the public key that update signatures are checked against (tools/update_sign.py pubkey writes it)
    println!("cargo:rerun-if-changed=update-key.pub");
    if let Ok(k) = std::fs::read_to_string("update-key.pub") {
        println!("cargo:rustc-env=NC_UPDATE_PUBKEY={}", k.trim());
    }
    #[cfg(feature = "desktop")]
    tauri_build::build()
}
