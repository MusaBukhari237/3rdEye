use std::io;

use serde::Deserialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Bounds {
    pub fn right(self) -> i32 {
        self.x.saturating_add(self.width)
    }
    pub fn bottom(self) -> i32 {
        self.y.saturating_add(self.height)
    }

    pub fn contains(self, (x, y): (i32, i32)) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }

    pub fn intersection(self, other: Self) -> Option<Self> {
        let x = self.x.max(other.x);
        let y = self.y.max(other.y);
        let width = self.right().min(other.right()).saturating_sub(x);
        let height = self.bottom().min(other.bottom()).saturating_sub(y);
        (width > 0 && height > 0).then_some(Self {
            x,
            y,
            width,
            height,
        })
    }

    pub fn bytes(self) -> io::Result<usize> {
        let size = i64::from(self.width) * i64::from(self.height);
        if self.width <= 0 || self.height <= 0 || size > 100_000_000 {
            return Err(io::Error::other("This screen image is too large."));
        }
        Ok(size as usize * 4)
    }
}

pub struct Image {
    pub bounds: Bounds,
    rgb: Vec<u8>,
}

impl Image {
    pub fn from_dib(bounds: Bounds, data: &[u8], bits: u16, top_down: bool) -> io::Result<Self> {
        bounds.bytes()?;
        let width = bounds.width as usize;
        let height = bounds.height as usize;
        let channels = usize::from(bits / 8);
        if ![3, 4].contains(&channels) || ![24, 32].contains(&bits) {
            return Err(io::Error::other(
                "This clipboard image format is unsupported.",
            ));
        }
        let stride = (width * channels).next_multiple_of(4);
        if data.len() < stride * height {
            return Err(io::Error::other("The clipboard image is incomplete."));
        }
        let mut rgb = Vec::with_capacity(width * height * 3);
        for y in 0..height {
            let offset = (if top_down { y } else { height - y - 1 }) * stride;
            for bgr in data[offset..offset + width * channels].chunks_exact(channels) {
                rgb.extend_from_slice(&[bgr[2], bgr[1], bgr[0]]);
            }
        }
        Ok(Self { bounds, rgb })
    }

    pub fn read_dib(bytes: &[u8]) -> io::Result<Self> {
        let invalid = || io::Error::other("Windows did not provide a usable clipboard image.");
        let u32_at = |i| {
            bytes
                .get(i..i + 4)
                .map(|part: &[u8]| u32::from_le_bytes(part.try_into().unwrap()))
                .ok_or_else(invalid)
        };
        let size = u32_at(0)? as usize;
        let width = u32_at(4)? as i32;
        let signed_height = u32_at(8)? as i32;
        let bits = u32_at(12)? >> 16;
        let compression = u32_at(16)?;
        let masks = match compression {
            0 => 0,
            3 if matches!(bits, 24 | 32)
                && u32_at(40)? == 0x00ff0000
                && u32_at(44)? == 0x0000ff00
                && u32_at(48)? == 0x000000ff =>
            {
                if size == 40 {
                    12
                } else {
                    0
                }
            }
            _ => return Err(invalid()),
        };
        if size < 40 || u32_at(32)? != 0 {
            return Err(invalid());
        }
        let rect = Bounds {
            x: 0,
            y: 0,
            width,
            height: signed_height.checked_abs().ok_or_else(invalid)?,
        };
        Self::from_dib(
            rect,
            bytes.get(size + masks..).ok_or_else(invalid)?,
            bits as u16,
            signed_height < 0,
        )
    }

    pub fn png(&self, region: Bounds) -> io::Result<Vec<u8>> {
        let region = self
            .bounds
            .intersection(region)
            .ok_or_else(|| io::Error::other("Select part of the screen first."))?;
        let pixel_offset = (region.x - self.bounds.x) as usize * 3;
        let row_bytes = self.bounds.width as usize * 3;
        let start = (region.y - self.bounds.y) as usize;
        let finish = start + region.height as usize;
        let width = region.width as usize * 3;
        let mut encoded = Vec::new();
        let mut encoder =
            png::Encoder::new(&mut encoded, region.width as u32, region.height as u32);
        encoder.set_color(png::ColorType::Rgb);
        let mut writer = encoder.write_header()?;
        {
            use std::io::Write;
            let mut stream = writer.stream_writer()?;
            for row in self.rgb.chunks_exact(row_bytes).take(finish).skip(start) {
                stream.write_all(&row[pixel_offset..pixel_offset + width])?;
            }
            stream.finish()?;
        }
        writer.finish()?;
        Ok(encoded)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crops_rgb_at_negative_desktop_coordinates() {
        let rect = Bounds {
            x: -2,
            y: -1,
            width: 2,
            height: 1,
        };
        let image = Image::from_dib(rect, &[0, 0, 255, 0, 0, 255, 0, 0], 32, true).unwrap();
        let data = image
            .png(Bounds {
                x: -1,
                y: -1,
                width: 9,
                height: 1,
            })
            .unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(&data))
            .read_info()
            .unwrap();
        let mut bytes = [0; 3];
        let info = reader.next_frame(&mut bytes).unwrap();
        assert_eq!((info.width, info.height, bytes), (1, 1, [0, 255, 0]));
        assert!(image.png(Bounds { x: 0, ..rect }).is_err());
    }
}
