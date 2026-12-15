//! 同目录私有临时文件，写入前再次核对原文。错误不携带路径、配置或解析器输出。
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use tempfile::{Builder, NamedTempFile};

const UNSAFE: &str = "无法安全读取配置，请检查文件位置、格式与权限";
const CHANGED: &str = "配置已变化，请重新检测后再试";
const FAILED: &str = "无法保存配置，请检查目录权限与可用空间";
const LIMIT: u64 = 16 * 1024 * 1024;

fn metadata(path: &Path) -> Result<Option<fs::Metadata>, &'static str> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(UNSAFE),
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
            return Err(UNSAFE);
        }
    }
    if meta.is_symlink() {
        return Err(UNSAFE);
    }
    Ok(Some(meta))
}

pub(super) fn read(path: &Path) -> Result<Option<String>, &'static str> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(UNSAFE);
    }
    for parent in path.ancestors().skip(1) {
        if metadata(parent)?.is_some_and(|m| !m.is_dir()) {
            return Err(UNSAFE);
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata(path)?.is_some_and(|m| m.nlink() > 1) {
            return Err(UNSAFE);
        }
    }
    #[cfg(not(unix))]
    metadata(path)?;
    read_config(path)
}

// 既有只读检测仍可识别用户链接的配置，自动写入另行检查每一级目录。
pub(super) fn read_config(path: &Path) -> Result<Option<String>, &'static str> {
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(UNSAFE),
    };
    if !meta.is_file() || meta.len() > LIMIT {
        return Err(UNSAFE);
    }
    let mut text = String::new();
    File::open(path)
        .and_then(|f| f.take(LIMIT + 1).read_to_string(&mut text))
        .map_err(|_error| {
            #[cfg(all(test, windows))]
            eprintln!("read configuration OS={:?}", _error.raw_os_error());
            UNSAFE
        })?;
    if text.len() as u64 > LIMIT {
        return Err(UNSAFE);
    }
    Ok(Some(text))
}

#[cfg(unix)]
fn create_private(path: &Path) -> std::io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    File::options()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}

#[cfg(windows)]
fn create_private(path: &Path) -> std::io::Result<File> {
    use std::os::windows::{ffi::OsStrExt, io::FromRawHandle};
    use windows::core::{w, PCWSTR};
    use windows::Win32::{
        Foundation::{LocalFree, GENERIC_WRITE, HLOCAL},
        Security::{
            Authorization::{
                ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
            },
            PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
        },
        Storage::FileSystem::{CreateFileW, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_DELETE},
    };

    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut sd = PSECURITY_DESCRIPTOR::default();
    // SAFETY: 创建时只授权文件所有者，禁止继承。描述符在 CreateFileW 返回后释放，
    // 新句柄交给 File 独占，允许 tempfile 在文件打开期间原子改名。
    unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            w!("D:P(A;;FA;;;OW)"),
            SDDL_REVISION_1,
            &mut sd,
            None,
        )
        .map_err(std::io::Error::other)?;
        let attrs = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0,
            ..Default::default()
        };
        let handle = CreateFileW(
            PCWSTR(name.as_ptr()),
            GENERIC_WRITE.0,
            FILE_SHARE_DELETE,
            Some(&attrs),
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            None,
        );
        LocalFree(Some(HLOCAL(sd.0)));
        let handle = handle.map_err(std::io::Error::other)?;
        Ok(File::from_raw_handle(handle.0))
    }
}

fn stage(dir: &Path, suffix: &str, text: &str) -> Result<NamedTempFile, &'static str> {
    let mut file = Builder::new()
        .prefix(".sandglass-")
        .suffix(suffix)
        .make_in(dir, create_private)
        .map_err(|_| FAILED)?;
    file.write_all(text.as_bytes())
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| FAILED)?;
    Ok(file)
}

// 保留原子替换时实际移出的文件，不能用上一次读取的字符串冒充备份。
#[cfg(target_os = "macos")]
fn replace(path: &Path, staged: NamedTempFile) -> Result<PathBuf, &'static str> {
    use std::{
        ffi::CString,
        os::unix::{
            ffi::OsStrExt,
            fs::{OpenOptionsExt, PermissionsExt},
        },
    };
    let name = |p: &Path| CString::new(p.as_os_str().as_bytes()).map_err(|_| UNSAFE);
    let target = name(path)?;
    let source = name(staged.path())?;
    let (_, backup) = staged.keep().map_err(|_| FAILED)?;
    // SAFETY: 两个路径在本次调用期间均为有效的、同目录的 NUL 结尾字符串。
    if unsafe { libc::renamex_np(source.as_ptr(), target.as_ptr(), libc::RENAME_SWAP) } != 0 {
        let _ = fs::remove_file(backup);
        return Err(FAILED);
    }
    File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(&backup)
        .and_then(|f| f.set_permissions(fs::Permissions::from_mode(0o600)))
        .map_err(|_| RECOVER)?;
    Ok(backup)
}

#[cfg(windows)]
fn replace(path: &Path, staged: NamedTempFile) -> Result<PathBuf, &'static str> {
    use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt};
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::GENERIC_READ;
    use windows::Win32::Storage::FileSystem::{
        ReplaceFileW, FILE_FLAG_OPEN_REPARSE_POINT, REPLACE_FILE_FLAGS, WRITE_DAC,
    };
    let temp = staged.into_temp_path(); // ReplaceFileW 要求独占打开替换文件
    let backup = path.with_file_name(format!(".sandglass-{}.bak", uuid::Uuid::new_v4()));
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let (target, source, previous) = (wide(path), wide(&temp), wide(&backup));
    // SAFETY: 三个 UTF-16 缓冲区均以 NUL 结尾，生命周期覆盖整个同步调用。
    unsafe {
        ReplaceFileW(
            PCWSTR(target.as_ptr()),
            PCWSTR(source.as_ptr()),
            PCWSTR(previous.as_ptr()),
            REPLACE_FILE_FLAGS(0),
            None,
            None,
        )
    }
    .map_err(|_error| {
        #[cfg(test)]
        eprintln!("ReplaceFileW HRESULT={:x}", _error.code().0);
        if backup.exists() {
            RECOVER
        } else {
            FAILED
        }
    })?;
    // GENERIC_READ 同时包含 READ_CONTROL 和读取文件属性的权限，仍只允许修改 DACL。
    let file = File::options()
        .access_mode(GENERIC_READ.0 | WRITE_DAC.0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
        .share_mode(0)
        .open(&backup)
        .map_err(|_error| {
            #[cfg(test)]
            eprintln!("open backup OS={:?}", _error.raw_os_error());
            RECOVER
        })?;
    crate::agent::restrict_config(&file).map_err(|_error| {
        #[cfg(test)]
        eprintln!("protect backup HRESULT={:x}", _error.code().0);
        RECOVER
    })?;
    Ok(backup)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn replace(_: &Path, _: NamedTempFile) -> Result<PathBuf, &'static str> {
    Err("当前系统请手动登记")
}

const RECOVER: &str = "替换时配置发生变化，请核对同目录 .sandglass-*.bak 备份后再恢复";

fn replace_existing(
    path: &Path,
    staged: NamedTempFile,
    before: &str,
    after: &str,
) -> Result<(String, bool), &'static str> {
    let backup = replace(path, staged)?;
    let name = backup
        .file_name()
        .ok_or(RECOVER)?
        .to_string_lossy()
        .into_owned();
    let actual = read(&backup).ok().flatten().ok_or_else(|| {
        #[cfg(test)]
        eprintln!("read displaced configuration failed");
        RECOVER
    })?;
    if read(path).map_err(|_| RECOVER)?.as_deref() != Some(after) {
        // 替换后又有其他写入，不能拿旧版本覆盖它。
        return Ok((name, true));
    }
    if actual == before {
        return Ok((name, false));
    }
    // 校验和替换之间被改写。仅当目标仍是本次写入时恢复，恢复本身也保留实际换出的文件。
    let restore = stage(path.parent().ok_or(RECOVER)?, ".bak", &actual).map_err(|_| RECOVER)?;
    if read(path).map_err(|_| RECOVER)?.as_deref() == Some(after) {
        let displaced = replace(path, restore).map_err(|_| RECOVER)?;
        if read(&displaced).map_err(|_| RECOVER)?.as_deref() == Some(after) {
            let _ = fs::remove_file(displaced);
        } else {
            return Err(RECOVER);
        }
    }
    Ok((name, true))
}

pub(super) fn save(
    path: &Path,
    before: Option<&str>,
    after: &str,
    check_policy: impl Fn() -> Result<(), &'static str>,
) -> Result<(Option<String>, bool), &'static str> {
    let dir = path.parent().ok_or(UNSAFE)?;
    if read(path)?.as_deref() != before {
        return Err(CHANGED);
    }
    if metadata(path)?.is_some_and(|m| m.permissions().readonly()) || after.len() as u64 > LIMIT {
        return Err(FAILED);
    }
    fs::create_dir_all(dir).map_err(|_| FAILED)?;
    let new = stage(dir, if before.is_some() { ".bak" } else { ".tmp" }, after)?;
    check_policy()?;
    if read(path)?.as_deref() != before {
        return Err(CHANGED);
    }
    if let Some(old) = before {
        let (name, conflict) = replace_existing(path, new, old, after)?;
        return Ok((Some(name), conflict));
    }
    new.persist_noclobber(path).map_err(|_| FAILED)?;
    if read(path)?.as_deref() != Some(after) {
        return Err(CHANGED);
    }
    Ok((None, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn windows_displaced_config_is_private_to_the_current_user() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap().join("配置 文件.json");
        fs::write(&path, "{}").unwrap();
        let (backup, conflict) = save(&path, Some("{}"), "{ }", || Ok(())).unwrap();
        assert!(!conflict);
        let backup = path.with_file_name(backup.unwrap());
        assert_eq!(fs::read(&backup).unwrap(), b"{}");
        assert_private_backup(&backup);
    }

    #[cfg(windows)]
    fn assert_private_backup(path: &Path) {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL},
            Security::{
                Authorization::{GetSecurityInfo, SE_FILE_OBJECT},
                EqualSid, GetAce, GetSecurityDescriptorControl, GetTokenInformation, TokenUser,
                ACCESS_ALLOWED_ACE, ACE_HEADER, DACL_SECURITY_INFORMATION, INHERITED_ACE,
                PSECURITY_DESCRIPTOR, PSID, SE_DACL_PROTECTED, TOKEN_QUERY, TOKEN_USER,
            },
            System::Threading::{GetCurrentProcess, OpenProcessToken},
        };
        let file = File::open(path).expect("reopen saved backup");
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        let mut acl = std::ptr::null_mut();
        let mut ace = std::ptr::null_mut();
        let (mut control, mut revision) = (0, 0);
        let mut token = HANDLE::default();
        let mut user = [0u64; 16];
        let mut length = 0;
        // SAFETY: ACL 与 ACE 均由 descriptor 持有，检查完 SID 才释放。用户缓冲区按 u64 对齐。
        unsafe {
            GetSecurityInfo(
                HANDLE(file.as_raw_handle()),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                None,
                None,
                Some(&mut acl),
                None,
                Some(&mut descriptor),
            )
            .ok()
            .expect("read backup DACL");
            GetSecurityDescriptorControl(descriptor, &mut control, &mut revision).unwrap();
            assert_ne!(control & SE_DACL_PROTECTED.0, 0, "DACL must be protected");
            assert!(!acl.is_null(), "missing DACL");
            assert_eq!((*acl).AceCount, 1, "exactly one account must have access");
            GetAce(acl, 0, &mut ace).unwrap();
            let header = &*ace.cast::<ACE_HEADER>();
            assert_eq!(header.AceType, 0, "ACCESS_ALLOWED_ACE_TYPE");
            assert_eq!(
                u32::from(header.AceFlags) & INHERITED_ACE.0,
                0,
                "no inherited ACE"
            );
            assert!(usize::from(header.AceSize) >= std::mem::size_of::<ACCESS_ALLOWED_ACE>());
            let sid = std::ptr::addr_of_mut!((*ace.cast::<ACCESS_ALLOWED_ACE>()).SidStart);
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).unwrap();
            GetTokenInformation(
                token,
                TokenUser,
                Some(user.as_mut_ptr().cast()),
                std::mem::size_of_val(&user) as u32,
                &mut length,
            )
            .unwrap();
            CloseHandle(token).unwrap();
            let current = (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
            let same = EqualSid(PSID(sid.cast()), current);
            LocalFree(Some(HLOCAL(descriptor.0)));
            assert!(same.is_ok(), "only current user may access the backup");
        }
    }

    #[test]
    fn a_change_after_the_last_read_survives_the_replace() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap().join("临时 config.json");
        fs::write(&path, "before").unwrap();
        let staged = stage(path.parent().unwrap(), ".bak", "ours").unwrap();
        let before = read(&path).unwrap().unwrap();
        fs::write(&path, "racing client").unwrap();
        let (name, conflict) = replace_existing(&path, staged, &before, "ours").unwrap();
        assert!(conflict);
        assert_eq!(
            fs::read_to_string(path.with_file_name(name)).unwrap(),
            "racing client"
        );
        assert_eq!(fs::read_to_string(path).unwrap(), "racing client");
    }
}
