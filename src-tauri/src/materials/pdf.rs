use super::Failure;
use objc2_core_foundation::{CGPoint, CGRect, CGSize, CFURL};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGColorSpace, CGContext, CGImageAlphaInfo, CGPDFBox, CGPDFDocument,
    CGPDFPage,
};
use std::path::Path;

// 仅解码当前页。返回 4 字节小端总页数，后接 PNG，界面和翻页都由流沙负责。
pub fn render(path: &Path, page_number: usize, peek: bool) -> Result<Vec<u8>, Failure> {
    std::fs::File::open(path)?;
    let url = CFURL::from_file_path(path).ok_or(Failure::Unreadable)?;
    let doc = CGPDFDocument::with_url(Some(&url)).ok_or(Failure::Unreadable)?;
    if !CGPDFDocument::is_unlocked(Some(&doc)) {
        return Err(Failure::Unsupported);
    }
    let count = CGPDFDocument::number_of_pages(Some(&doc));
    if !(1..=count).contains(&page_number) {
        return Err(Failure::Changed);
    }
    let page = CGPDFDocument::page(Some(&doc), page_number).ok_or(Failure::Unreadable)?;
    let bounds = CGPDFPage::box_rect(Some(&page), CGPDFBox::CropBox);
    let (mut w, mut h) = (bounds.size.width, bounds.size.height);
    if !(w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0) {
        return Err(Failure::Unreadable);
    }
    if CGPDFPage::rotation_angle(Some(&page)) % 180 != 0 {
        std::mem::swap(&mut w, &mut h);
    }
    let (max_w, max_h) = if peek { (800, 800) } else { (1600, 2200) };
    let scale = (max_w as f64 / w).min(max_h as f64 / h);
    let width = ((w * scale).round() as usize).clamp(1, max_w);
    let height = ((h * scale).round() as usize).clamp(1, max_h);
    let rect = CGRect::new(
        CGPoint::new(0.0, 0.0),
        CGSize::new(w, h),
    );
    let color = CGColorSpace::new_device_rgb().ok_or(Failure::Unreadable)?;
    let mut pixels = vec![255u8; width * height * 4];
    // SAFETY: RGBA 每行 width*4 字节，缓冲区固定且持有到 context 释放后。
    let ctx = unsafe {
        CGBitmapContextCreate(
            pixels.as_mut_ptr().cast(),
            width,
            height,
            8,
            width * 4,
            Some(&color),
            CGImageAlphaInfo::PremultipliedLast.0,
        )
    }
    .ok_or(Failure::Unreadable)?;
    // 先把页面点数映射到输出像素。drawing_transform 负责裁切框原点和旋转，
    // 直接传入大于纸张的像素框会让小页面以原始点数居中，正文四周留下大片空白。
    CGContext::scale_ctm(Some(&ctx), width as f64 / w, height as f64 / h);
    CGContext::concat_ctm(
        Some(&ctx),
        CGPDFPage::drawing_transform(Some(&page), CGPDFBox::CropBox, rect, 0, true),
    );
    CGContext::draw_pdf_page(Some(&ctx), Some(&page));
    drop(ctx);
    let mut bytes = (count as u32).to_le_bytes().to_vec();
    let mut encoder = png::Encoder::new(&mut bytes, width as u32, height as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_compression(png::Compression::Fast);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&pixels))
        .map_err(|_| Failure::Unreadable)?;
    Ok(bytes)
}
