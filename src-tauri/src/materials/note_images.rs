//! 笔记只存 Markdown 引用。独立于交付副本，保留旧备份、撤销和其他笔记共用的图片。
use super::{blocking, delivery, Failure};
use image::{
    codecs::{jpeg::JpegDecoder, png::PngDecoder, webp::WebPDecoder},
    ImageDecoder, ImageError, ImageFormat, Limits,
};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Cursor, Read, Write},
    path::{Path, PathBuf},
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    Manager, WebviewWindow,
};
use tempfile::NamedTempFile;

const MAX_BYTES: usize = 16 * 1024 * 1024;

fn directory(window: &WebviewWindow) -> Result<PathBuf, Failure> {
    if window.label() != "main" {
        return Err(Failure::Outside);
    }
    Ok(window
        .path()
        .app_data_dir()
        .map_err(|_| Failure::Unreadable)?
        .join("note-images"))
}

fn invalid(err: ImageError) -> Failure {
    match err {
        ImageError::Limits(_) => Failure::TooLarge,
        _ => Failure::Corrupt,
    }
}

// 不相信剪贴板标注和恢复时拷入的文件。先限制画布，再在首次保存时完整解码。
fn validate(bytes: &[u8], decode: bool) -> Result<(), Failure> {
    if bytes.len() > MAX_BYTES {
        return Err(Failure::TooLarge);
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    let input = Cursor::new(bytes);
    let mut decoder: Box<dyn ImageDecoder + '_> = match image::guess_format(bytes) {
        Ok(ImageFormat::Png) => {
            let png = PngDecoder::with_limits(input, limits.clone()).map_err(invalid)?;
            if png.is_apng().map_err(invalid)? {
                return Err(Failure::Unsupported);
            }
            Box::new(png)
        }
        Ok(ImageFormat::Jpeg) => Box::new(JpegDecoder::new(input).map_err(invalid)?),
        Ok(ImageFormat::WebP) => {
            let webp = WebPDecoder::new(input).map_err(invalid)?;
            if webp.has_animation() {
                return Err(Failure::Unsupported);
            }
            Box::new(webp)
        }
        _ => return Err(Failure::Unsupported),
    };
    decoder.set_limits(limits).map_err(invalid)?;
    let (w, h) = decoder.dimensions();
    if u64::from(w) * u64::from(h) > 16_777_216 {
        return Err(Failure::TooLarge);
    }
    if decode {
        image::DynamicImage::from_decoder(decoder).map_err(invalid)?;
    }
    Ok(())
}

fn read(dir: &Path, hash: &str) -> Result<Vec<u8>, Failure> {
    let path = delivery::existing(dir, hash)?;
    let file = fs::File::open(path)?;
    if file.metadata()?.len() > MAX_BYTES as u64 {
        return Err(Failure::TooLarge);
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    if format!("{:x}", Sha256::digest(&bytes)) != hash {
        return Err(Failure::Corrupt);
    }
    validate(&bytes, false)?;
    Ok(bytes)
}

fn save(dir: &Path, bytes: &[u8]) -> Result<String, Failure> {
    validate(bytes, true)?;
    let hash = format!("{:x}", Sha256::digest(bytes));
    fs::create_dir_all(dir)?;
    delivery::checked_dir(dir)?;
    let mut temp = NamedTempFile::new_in(dir)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    match temp.persist_noclobber(dir.join(&hash)) {
        Ok(_) => (),
        Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => {
            read(dir, &hash)?;
        }
        Err(e) => return Err(e.error.into()),
    }
    Ok(hash)
}

#[tauri::command]
pub async fn save_note_image(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<String, Failure> {
    let dir = directory(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(Failure::Unsupported);
    };
    if bytes.len() > MAX_BYTES {
        return Err(Failure::TooLarge);
    }
    let bytes = bytes.clone();
    blocking(move || save(&dir, &bytes)).await
}

#[tauri::command]
pub async fn read_note_image(window: WebviewWindow, hash: String) -> Result<Response, Failure> {
    let dir = directory(&window)?;
    blocking(move || read(&dir, &hash).map(Response::new)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(format: ImageFormat, width: u32) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, 2)
            .write_to(&mut out, format)
            .unwrap();
        out.into_inner()
    }

    #[test]
    fn pastes_are_deduplicated_and_portable_without_overwriting_bad_copies() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("note-images");
        for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::WebP] {
            let data = sample(format, 4);
            let hash = save(&dir, &data).unwrap();
            assert_eq!(save(&dir, &data).unwrap(), hash);
            assert_eq!(read(&dir, &hash).unwrap(), data);
            let dest = tmp.path().join(&hash);
            fs::rename(dir.join(&hash), &dest).unwrap();
            assert_eq!(read(&dir, &hash), Err(Failure::Missing));
            assert_eq!(read(tmp.path(), &hash).unwrap(), data);
            fs::write(&dest, b"changed").unwrap();
            assert_eq!(read(tmp.path(), &hash), Err(Failure::Corrupt));
            assert_eq!(save(tmp.path(), &data), Err(Failure::Corrupt));
            assert_eq!(fs::read(dest).unwrap(), b"changed");
        }
    }

    #[test]
    fn rejects_bad_images_and_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(read(dir, "../outside"), Err(Failure::Outside));
        assert_eq!(save(dir, b"<svg/>"), Err(Failure::Unsupported));
        assert!(save(dir, &sample(ImageFormat::Png, 4)[..38]).is_err());
        assert_eq!(
            save(dir, &sample(ImageFormat::Png, 8193)),
            Err(Failure::TooLarge)
        );
        assert_eq!(save(dir, &vec![0; MAX_BYTES + 1]), Err(Failure::TooLarge));
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_linked_directory_and_file() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("note-images");
        let data = sample(ImageFormat::Png, 2);
        let hash = save(tmp.path(), &data).unwrap();
        symlink(tmp.path(), &dir).unwrap();
        assert_eq!(save(&dir, &data), Err(Failure::Outside));
        assert_eq!(read(&dir, &hash), Err(Failure::Outside));
        fs::remove_file(&dir).unwrap();
        fs::create_dir(&dir).unwrap();
        symlink(tmp.path().join(&hash), dir.join(&hash)).unwrap();
        assert_eq!(read(&dir, &hash), Err(Failure::Outside));
    }
}
