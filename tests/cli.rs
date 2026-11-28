use anyhow::Result;
use plist::Value;
use std::{fs, process::Command};

#[test]
fn compare_reports_semantic_changes_and_preserves_both_inputs() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let reference = temp.path().join("old config.plist");
    let current = temp.path().join("new config.plist");
    let compare = || {
        Command::new(env!("CARGO_BIN_EXE_oc-setup-easy"))
            .args([
                "--compare".as_ref(),
                reference.as_os_str(),
                current.as_os_str(),
            ])
            .output()
    };
    let xml = "<dict><key>A</key><array><integer>1</integer></array><key>A[0]</key><true/></dict>";
    let original = Value::from_reader_xml(xml.as_bytes())?;
    original.to_file_binary(&reference)?;
    let bytes = fs::read(&reference)?;
    fs::write(
        &current,
        "<dict>\n<key>A[0]</key><true/>\n<key>A</key><array><integer>1</integer></array></dict>",
    )?;
    let equal = compare()?;
    assert!(equal.status.success() && equal.stdout.is_empty());

    let changed = "<dict><key>A</key><array><string>1</string></array><key>B</key><false/></dict>";
    fs::write(&current, changed)?;
    let diff = compare()?;
    assert_eq!(diff.status.code(), Some(1));
    assert_eq!(
        String::from_utf8(diff.stdout)?,
        "~ /A[0]\n− [\"A[0]\"]\n+ /B\n"
    );
    assert_eq!(fs::read_to_string(&current)?, changed);
    assert_eq!(fs::read(&reference)?, bytes);
    for invalid in ["broken", "<array/>"] {
        fs::write(&current, invalid)?;
        let error = compare()?;
        assert_eq!(error.status.code(), Some(2));
        assert!(!error.stderr.is_empty() && error.stdout.is_empty());
    }
    let usage = Command::new(env!("CARGO_BIN_EXE_oc-setup-easy"))
        .args(["--compare", "only-one.plist"])
        .output()?;
    assert_eq!(usage.status.code(), Some(2));
    assert!(!usage.stderr.is_empty());
    Ok(())
}

#[test]
fn packaged_cli_defaults_to_english_and_respects_explicit_italian() -> Result<()> {
    // A separate bundle ID keeps macOS preferences for the real app untouched.
    struct Preferences(String);
    impl Drop for Preferences {
        fn drop(&mut self) {
            let _ = Command::new("/usr/bin/defaults")
                .args(["delete", &self.0])
                .output();
        }
    }
    let temp = tempfile::Builder::new().prefix("oc-language-").tempdir()?;
    let domain = Preferences(format!(
        "io.github.skensy.test.{}",
        temp.path().file_name().unwrap().to_string_lossy()
    ));
    let contents = temp.path().join("Test.app/Contents");
    fs::create_dir_all(contents.join("MacOS"))?;
    let exe = contents.join("MacOS/oc-setup-easy");
    fs::copy(env!("CARGO_BIN_EXE_oc-setup-easy"), &exe)?;
    let mut info = plist::Dictionary::new();
    info.insert("CFBundleIdentifier".into(), domain.0.as_str().into());
    info.insert("CFBundleExecutable".into(), "oc-setup-easy".into());
    info.insert("CFBundlePackageType".into(), "APPL".into());
    Value::Dictionary(info).to_file_xml(contents.join("Info.plist"))?;
    let write = |args: &[&str]| -> Result<()> {
        assert!(
            Command::new("/usr/bin/defaults")
                .args(["write", &domain.0])
                .args(args)
                .status()?
                .success()
        );
        Ok(())
    };
    write(&["AppleLanguages", "-array", "it-IT"])?;
    for (choice, expected) in [
        (None, "Usage:"),
        (Some("it"), "Uso:"),
        (Some("en"), "Usage:"),
        (Some("unknown"), "Usage:"),
    ] {
        if let Some(choice) = choice {
            write(&["InterfaceLanguage", "-string", choice])?;
        }
        let output = Command::new(&exe).arg("--help").output()?;
        assert!(output.status.success());
        assert!(String::from_utf8(output.stdout)?.starts_with(expected));
    }
    Ok(())
}
