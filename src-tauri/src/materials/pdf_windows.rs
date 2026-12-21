// Keep the same page-count + PNG response as Core Graphics, on a blocking worker.
use super::Failure;
use std::path::Path;
use windows::{
    core::HSTRING,
    Data::Pdf::{PdfDocument, PdfPageRenderOptions},
    Storage::{
        StorageFile,
        Streams::{DataReader, InMemoryRandomAccessStream},
    },
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};

impl From<windows::core::Error> for Failure {
    fn from(_: windows::core::Error) -> Self {
        Failure::Unreadable
    }
}

pub fn render(path: &Path, number: usize, peek: bool) -> Result<Vec<u8>, Failure> {
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: balanced with RoInitialize on this thread, after all WinRT objects drop.
            unsafe { RoUninitialize() }
        }
    }
    unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
    let _apartment = Apartment;
    let file =
        StorageFile::GetFileFromPathAsync(&HSTRING::from(dunce::simplified(path)))?.join()?;
    let doc = PdfDocument::LoadFromFileAsync(&file)?.join()?;
    let count = doc.PageCount()?;
    if !(1..=count as usize).contains(&number) {
        return Err(Failure::Changed);
    }
    let page = doc.GetPage(number as u32 - 1)?;
    let size = page.Size()?;
    let (max_w, max_h) = if peek { (800, 800) } else { (1600, 2200) };
    let scale = (max_w as f32 / size.Width).min(max_h as f32 / size.Height);
    if !scale.is_finite() || scale <= 0.0 {
        return Err(Failure::Unreadable);
    }
    let options = PdfPageRenderOptions::new()?;
    options.SetDestinationWidth(((size.Width * scale).round() as u32).clamp(1, max_w))?;
    options.SetDestinationHeight(((size.Height * scale).round() as u32).clamp(1, max_h))?;
    let stream = InMemoryRandomAccessStream::new()?;
    page.RenderWithOptionsToStreamAsync(&stream, &options)?
        .join()?;
    let len = stream.Size()?;
    if len > 24 * 1024 * 1024 {
        return Err(Failure::TooLarge);
    }
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    if reader.LoadAsync(len as u32)?.join()? != len as u32 {
        return Err(Failure::Unreadable);
    }
    let mut bytes = vec![0; 4 + len as usize];
    bytes[..4].copy_from_slice(&count.to_le_bytes());
    reader.ReadBytes(&mut bytes[4..])?;
    Ok(bytes)
}
