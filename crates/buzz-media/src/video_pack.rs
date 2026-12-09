//! Stored-video packs: the one-track fragmented MP4 files a stored video is made of.
//!
//! A stored video (docs/next-version/CREATE-STAKING.md section 8.2) is prepared in the
//! uploader's browser: each size of the picture is encoded into its own *pack*, the sound
//! into one more pack, and a small signed JSON *list* names every pack, its index and the
//! poster by hash. A player fetches the list, picks a size for the screen and the measured
//! speed, and appends the pack's segments to the browser's media pipeline, checking each
//! piece's hash against the list first.
//!
//! A pack is written by `packages/creaton-core/src/storage/video-mux.ts`: `ftyp`, a `moov`
//! with exactly one track and an `mvex` (so its sample tables are empty and its duration is
//! zero), then one `moof` + `mdat` pair per segment. The ordinary video validator
//! ([`crate::validation::validate_video_file`]) refuses that shape on purpose (no duration,
//! maybe VP9 or AV1, maybe sound only), so packs get this validator instead. It is as
//! strict as the ordinary one where it matters: an exact top-level layout, an allowlist of
//! boxes inside `moov` and every `moof` (anything else, including `udta` and `meta`, is
//! refused as possible metadata), one sample entry of a known codec, the same resolution
//! envelope, the same size cap, and a bounded walk that reads box headers and a few small
//! boxes, never the whole file.
//!
//! What a pack carries is still opaque frame data, like any `mdat`; the length cap for
//! ordinary videos (600 s) is not checked here because a pack carries no duration. The web
//! app refuses longer sources before it encodes (`MAX_VIDEO_MS` in
//! `packages/creaton-core/src/storage/video-encode-plan.ts`), and `max_video_bytes` plus the
//! segment-count bound below cap what one file can hold.

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

use crate::config::MediaConfig;
use crate::error::MediaError;
use crate::validation::looks_like_mp4_iso_bmff;

/// The most segments one pack may hold (`MAX_SEGMENTS` in
/// `packages/creaton-core/src/storage/video-list.ts`).
const MAX_PACK_SEGMENTS: u64 = 21_600;

/// The most top-level boxes a pack may have: `ftyp`, `moov`, and a `moof` + `mdat` pair for
/// every segment. Bounds the walk over a hostile file.
pub const MAX_PACK_TOP_LEVEL_BOXES: u64 = 2 * MAX_PACK_SEGMENTS + 2;

/// Upper bounds for the few boxes read whole. The muxer writes an `ftyp` of 32 bytes, a
/// `moov` well under 2 KiB, and a `moof` of a few KiB for a four-second segment.
const MAX_FTYP_BYTES: u64 = 1024;
const MAX_MOOV_BYTES: u64 = 64 * 1024;
const MAX_MOOF_BYTES: u64 = 1024 * 1024;

/// How many top-level boxes [`is_fragmented_single_track`] looks through to find `moov`
/// (the same bound as the ordinary validator's moov-before-mdat scan).
const MAX_ROUTING_BOXES: u32 = 1024;

/// Bytes before the child boxes of a visual sample entry (`avc1`, `vp09`, `av01`).
const VISUAL_ENTRY_FIELDS: usize = 78;
/// Bytes before the child boxes of an audio sample entry (`Opus`, `mp4a`).
const AUDIO_ENTRY_FIELDS: usize = 28;

/// What one stored-video pack holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PackKind {
    /// One size of the picture, with its coded width and height in pixels.
    Picture {
        /// Width in pixels, from the sample entry.
        width: u32,
        /// Height in pixels, from the sample entry.
        height: u32,
    },
    /// The video's sound.
    Sound,
}

/// What [`validate_video_pack`] found in an accepted pack.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PackMeta {
    /// Whether the pack is a picture size or the sound.
    pub kind: PackKind,
}

/// One box header: its four-letter name, header length and whole length.
#[derive(Debug, Clone, Copy)]
struct BoxHeader {
    kind: [u8; 4],
    header: u64,
    size: u64,
}

/// Parse a box header from its first bytes. `available` is how many bytes remain in the
/// parent from the box's start; a box that does not fit in them is malformed. A size of 0
/// ("runs to the end") is refused: the muxer never writes it.
fn parse_header(head: &[u8], available: u64) -> Result<BoxHeader, MediaError> {
    if available < 8 || head.len() < 8 {
        return Err(MediaError::InvalidVideo);
    }
    let compact = u64::from(u32::from_be_bytes([head[0], head[1], head[2], head[3]]));
    let kind = [head[4], head[5], head[6], head[7]];
    let (size, header) = match compact {
        0 => return Err(MediaError::InvalidVideo),
        1 => {
            if available < 16 || head.len() < 16 {
                return Err(MediaError::InvalidVideo);
            }
            let mut large = [0u8; 8];
            large.copy_from_slice(&head[8..16]);
            (u64::from_be_bytes(large), 16)
        }
        n => (n, 8),
    };
    if size < header || size > available {
        return Err(MediaError::InvalidVideo);
    }
    Ok(BoxHeader { kind, header, size })
}

/// Read the header of the box at `offset` in a file of `len` bytes.
fn read_header<R: Read + Seek>(
    file: &mut R,
    offset: u64,
    len: u64,
) -> Result<BoxHeader, MediaError> {
    let available = len.saturating_sub(offset);
    let want = available.min(16) as usize;
    let mut head = [0u8; 16];
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| MediaError::Io(e.to_string()))?;
    file.read_exact(&mut head[..want])
        .map_err(|_| MediaError::InvalidVideo)?;
    parse_header(&head[..want], available)
}

/// Read a whole box (header included) that is at most `cap` bytes long.
fn read_box<R: Read + Seek>(
    file: &mut R,
    offset: u64,
    found: BoxHeader,
    cap: u64,
) -> Result<Vec<u8>, MediaError> {
    if found.size > cap {
        return Err(MediaError::InvalidVideo);
    }
    let mut bytes = vec![0u8; found.size as usize];
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| MediaError::Io(e.to_string()))?;
    file.read_exact(&mut bytes)
        .map_err(|_| MediaError::InvalidVideo)?;
    Ok(bytes)
}

/// A child box: its four-letter name and its body.
type Child<'a> = ([u8; 4], &'a [u8]);

/// The child boxes in `bytes`. Every byte must belong to a child.
fn children(bytes: &[u8]) -> Result<Vec<Child<'_>>, MediaError> {
    let mut found = Vec::new();
    let mut at = 0usize;
    while at < bytes.len() {
        let rest = &bytes[at..];
        let header = parse_header(&rest[..rest.len().min(16)], rest.len() as u64)?;
        // `size <= rest.len()` was checked, so these casts cannot truncate.
        let size = header.size as usize;
        found.push((header.kind, &rest[header.header as usize..size]));
        at += size;
    }
    Ok(found)
}

/// Check that every child of a box is on its allowlist and return the children. A child
/// that is not listed may carry metadata (location, names, private boxes), so it is
/// refused as such, the way the ordinary validator refuses unknown boxes.
fn allowed_children<'a>(
    bytes: &'a [u8],
    allowed: &[[u8; 4]],
) -> Result<Vec<Child<'a>>, MediaError> {
    let found = children(bytes)?;
    if found.iter().any(|(kind, _)| !allowed.contains(kind)) {
        return Err(MediaError::MetadataForbidden);
    }
    Ok(found)
}

/// The body of the one child named `kind`; refuses a missing or repeated one.
fn only<'a>(found: &[Child<'a>], kind: &[u8; 4]) -> Result<&'a [u8], MediaError> {
    let mut matching = found.iter().filter(|(name, _)| name == kind);
    match (matching.next(), matching.next()) {
        (Some((_, body)), None) => Ok(body),
        _ => Err(MediaError::InvalidVideo),
    }
}

fn u16_at(bytes: &[u8], at: usize) -> Result<u32, MediaError> {
    bytes
        .get(at..at + 2)
        .map(|b| u32::from(u16::from_be_bytes([b[0], b[1]])))
        .ok_or(MediaError::InvalidVideo)
}

fn u32_at(bytes: &[u8], at: usize) -> Result<u32, MediaError> {
    bytes
        .get(at..at + 4)
        .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
        .ok_or(MediaError::InvalidVideo)
}

/// Return whether the MP4 at `path` is in fragmented form: its `moov` holds an `mvex`.
///
/// This only routes an upload: a fragmented file goes to [`validate_video_pack`], anything
/// else to the ordinary [`crate::validation::validate_video_file`], unchanged. A file whose
/// boxes cannot be read gives `Ok(false)`, so the ordinary validator reports on it exactly
/// as before. Reads box headers only, over a bounded number of boxes.
pub fn is_fragmented_single_track(path: &Path) -> Result<bool, MediaError> {
    let file = File::open(path).map_err(|e| MediaError::Io(e.to_string()))?;
    let len = file
        .metadata()
        .map_err(|e| MediaError::Io(e.to_string()))?
        .len();
    let mut file = BufReader::new(file);
    let mut offset = 0u64;
    for _ in 0..MAX_ROUTING_BOXES {
        if offset >= len {
            return Ok(false);
        }
        let Ok(found) = read_header(&mut file, offset, len) else {
            return Ok(false);
        };
        if found.kind == *b"moov" {
            let end = offset + found.size;
            let mut child = offset + found.header;
            for _ in 0..MAX_ROUTING_BOXES {
                if child >= end {
                    return Ok(false);
                }
                let Ok(inner) = read_header(&mut file, child, end) else {
                    return Ok(false);
                };
                if inner.kind == *b"mvex" {
                    return Ok(true);
                }
                child += inner.size;
            }
            return Ok(false);
        }
        offset += found.size;
    }
    Ok(false)
}

/// Where the walk over a pack's top-level boxes is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Next {
    Ftyp,
    Moov,
    /// A segment must follow (just after `moov`).
    Moof,
    Mdat,
    /// A segment just ended: another may start, or the file may end.
    MoofOrEnd,
}

/// Validate one pack of a stored video on disk: a one-track fragmented MP4 as
/// `packages/creaton-core/src/storage/video-mux.ts` writes it (see the module docs).
///
/// The rules:
/// - at most `config.max_video_bytes` (else [`MediaError::FileTooLarge`]);
/// - top-level boxes are exactly `ftyp` (with an MP4 brand), `moov`, then one or more
///   `moof` + `mdat` pairs, and nothing else; every box fits inside the file; at most
///   [`MAX_PACK_TOP_LEVEL_BOXES`] of them (else [`MediaError::InvalidVideo`]);
/// - `moov` holds `mvhd`, exactly one `trak` and `mvex`, and each box inside it is on a
///   fixed allowlist, so `udta`, `meta` or any private box anywhere in it is
///   [`MediaError::MetadataForbidden`]; each `moof` is held to the same kind of allowlist;
/// - the track's `stsd` has exactly one sample entry: `avc1`, `vp09` or `av01` for a
///   picture (its width and height within 2160 x 3840 either way round, else
///   [`MediaError::ResolutionTooHigh`]), `Opus` or `mp4a` for sound, matching the track's
///   handler; any other codec is [`MediaError::WrongCodec`].
///
/// Reads box headers, the `ftyp`, the `moov` and each `moof` (each capped in size); the
/// frame data in `mdat` is never read.
pub fn validate_video_pack(path: &Path, config: &MediaConfig) -> Result<PackMeta, MediaError> {
    let file = File::open(path).map_err(|e| MediaError::Io(e.to_string()))?;
    let len = file
        .metadata()
        .map_err(|e| MediaError::Io(e.to_string()))?
        .len();
    if len > config.max_video_bytes {
        return Err(MediaError::FileTooLarge {
            size: len,
            max: config.max_video_bytes,
        });
    }
    let mut file = BufReader::new(file);

    let mut next = Next::Ftyp;
    let mut meta = None;
    let mut offset = 0u64;
    let mut boxes = 0u64;
    while offset < len {
        boxes += 1;
        if boxes > MAX_PACK_TOP_LEVEL_BOXES {
            return Err(MediaError::InvalidVideo);
        }
        let found = read_header(&mut file, offset, len)?;
        next = match (next, &found.kind) {
            (Next::Ftyp, b"ftyp") => {
                let ftyp = read_box(&mut file, offset, found, MAX_FTYP_BYTES)?;
                if !looks_like_mp4_iso_bmff(&ftyp) {
                    return Err(MediaError::UnsupportedContainer);
                }
                Next::Moov
            }
            (Next::Moov, b"moov") => {
                let moov = read_box(&mut file, offset, found, MAX_MOOV_BYTES)?;
                meta = Some(check_moov(&moov[found.header as usize..])?);
                Next::Moof
            }
            (Next::Moof | Next::MoofOrEnd, b"moof") => {
                let moof = read_box(&mut file, offset, found, MAX_MOOF_BYTES)?;
                check_moof(&moof[found.header as usize..])?;
                Next::Mdat
            }
            (Next::Mdat, b"mdat") => Next::MoofOrEnd,
            (_, b"udta" | b"meta" | b"uuid") => return Err(MediaError::MetadataForbidden),
            _ => return Err(MediaError::InvalidVideo),
        };
        offset += found.size;
    }
    if next != Next::MoofOrEnd {
        // No segment, or a `moof` without its `mdat`.
        return Err(MediaError::InvalidVideo);
    }
    meta.ok_or(MediaError::InvalidVideo)
}

/// Check a pack's `moov` body and say what its one track is.
fn check_moov(body: &[u8]) -> Result<PackMeta, MediaError> {
    let found = allowed_children(body, &[*b"mvhd", *b"trak", *b"mvex"])?;
    if found.iter().filter(|(kind, _)| kind == b"trak").count() > 1 {
        // A second track could carry anything alongside the one the player reads.
        return Err(MediaError::MetadataForbidden);
    }
    only(&found, b"mvhd")?;
    allowed_children(only(&found, b"mvex")?, &[*b"trex", *b"mehd"])?;

    let trak = allowed_children(only(&found, b"trak")?, &[*b"tkhd", *b"mdia"])?;
    only(&trak, b"tkhd")?;
    let mdia = allowed_children(only(&trak, b"mdia")?, &[*b"mdhd", *b"hdlr", *b"minf"])?;
    only(&mdia, b"mdhd")?;
    let handler = u32_at(only(&mdia, b"hdlr")?, 8)?.to_be_bytes();
    let minf = allowed_children(
        only(&mdia, b"minf")?,
        &[*b"vmhd", *b"smhd", *b"dinf", *b"stbl"],
    )?;
    check_dinf(only(&minf, b"dinf")?)?;
    let stbl = allowed_children(
        only(&minf, b"stbl")?,
        &[*b"stsd", *b"stts", *b"stsc", *b"stsz", *b"stco"],
    )?;
    let kind = check_stsd(only(&stbl, b"stsd")?)?;

    let expected = match kind {
        PackKind::Picture { .. } => *b"vide",
        PackKind::Sound => *b"soun",
    };
    if handler != expected {
        return Err(MediaError::InvalidVideo);
    }
    Ok(PackMeta { kind })
}

/// The data reference must say "the media is in this file" and nothing more: a `url ` entry
/// with the self-contained flag and no location text.
fn check_dinf(body: &[u8]) -> Result<(), MediaError> {
    let dinf = allowed_children(body, &[*b"dref"])?;
    let dref = only(&dinf, b"dref")?;
    // Version and flags, then the entry count.
    let entries = allowed_children(dref.get(8..).ok_or(MediaError::InvalidVideo)?, &[*b"url "])?;
    if entries.is_empty() || entries.iter().any(|(_, url)| *url != [0, 0, 0, 1]) {
        return Err(MediaError::MetadataForbidden);
    }
    Ok(())
}

/// Check the one sample entry and say what kind of pack it describes.
fn check_stsd(body: &[u8]) -> Result<PackKind, MediaError> {
    let count = u32_at(body, 4)?;
    let entries = children(body.get(8..).ok_or(MediaError::InvalidVideo)?)?;
    let [(fourcc, entry)] = entries.as_slice() else {
        return Err(MediaError::InvalidVideo);
    };
    if count != 1 {
        return Err(MediaError::InvalidVideo);
    }
    let (fields, setup, kind) = match fourcc {
        b"avc1" | b"vp09" | b"av01" => {
            let width = u16_at(entry, 24)?;
            let height = u16_at(entry, 26)?;
            if width == 0 || height == 0 {
                return Err(MediaError::InvalidVideo);
            }
            if width.min(height) > 2160 || width.max(height) > 3840 {
                return Err(MediaError::ResolutionTooHigh);
            }
            let setup = match fourcc {
                b"avc1" => *b"avcC",
                b"vp09" => *b"vpcC",
                _ => *b"av1C",
            };
            (
                VISUAL_ENTRY_FIELDS,
                setup,
                PackKind::Picture { width, height },
            )
        }
        b"Opus" => (AUDIO_ENTRY_FIELDS, *b"dOps", PackKind::Sound),
        b"mp4a" => (AUDIO_ENTRY_FIELDS, *b"esds", PackKind::Sound),
        _ => return Err(MediaError::WrongCodec),
    };
    let inside = allowed_children(
        entry.get(fields..).ok_or(MediaError::InvalidVideo)?,
        &[setup],
    )?;
    only(&inside, &setup)?;
    Ok(kind)
}

/// Check one segment's `moof` body: its header and one track fragment, nothing else.
fn check_moof(body: &[u8]) -> Result<(), MediaError> {
    let moof = allowed_children(body, &[*b"mfhd", *b"traf"])?;
    only(&moof, b"mfhd")?;
    let traf = allowed_children(only(&moof, b"traf")?, &[*b"tfhd", *b"tfdt", *b"trun"])?;
    only(&traf, b"tfhd")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    // Written by the web app's own muxer: scripts/make-pack-fixtures.mjs.
    const VP9: &[u8] = include_bytes!("../tests/fixtures/stored-pack-vp9.mp4");
    const AVC: &[u8] = include_bytes!("../tests/fixtures/stored-pack-avc.mp4");
    const OPUS: &[u8] = include_bytes!("../tests/fixtures/stored-pack-opus.m4a");

    const STSD: &[&[u8; 4]] = &[b"moov", b"trak", b"mdia", b"minf", b"stbl", b"stsd"];
    const ENTRY: &[&[u8; 4]] = &[
        b"moov", b"trak", b"mdia", b"minf", b"stbl", b"stsd", b"vp09",
    ];

    fn config() -> MediaConfig {
        MediaConfig {
            s3_endpoint: String::new(),
            s3_access_key: String::new(),
            s3_secret_key: String::new(),
            s3_bucket: String::new(),
            s3_region: "us-east-1".to_string(),
            s3_addressing_style: crate::config::S3AddressingStyle::Path,
            max_image_bytes: 50 * 1024 * 1024,
            max_gif_bytes: 10 * 1024 * 1024,
            max_video_bytes: 524_288_000,
            max_file_bytes: 104_857_600,
            public_base_url: String::new(),
            upload_records_enabled: false,
            upload_ip_header: None,
            upload_port_header: None,
        }
    }

    fn on_disk(bytes: &[u8]) -> tempfile::NamedTempFile {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        file.write_all(bytes).unwrap();
        file.flush().unwrap();
        file
    }

    fn check_with(bytes: &[u8], config: &MediaConfig) -> Result<PackMeta, MediaError> {
        validate_video_pack(on_disk(bytes).path(), config)
    }

    fn check(bytes: &[u8]) -> Result<PackMeta, MediaError> {
        check_with(bytes, &config())
    }

    fn routed(bytes: &[u8]) -> bool {
        is_fragmented_single_track(on_disk(bytes).path()).unwrap()
    }

    fn bx(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = ((8 + body.len()) as u32).to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(body);
        out
    }

    /// Where the child boxes of a box start, counted from the box's own start.
    fn children_offset(kind: &[u8; 4]) -> usize {
        match kind {
            b"stsd" | b"dref" => 16,
            b"avc1" | b"vp09" | b"av01" => 8 + VISUAL_ENTRY_FIELDS,
            b"Opus" | b"mp4a" => 8 + AUDIO_ENTRY_FIELDS,
            _ => 8,
        }
    }

    /// The (start, end) of every box along `path`, each the first of its name in its parent.
    fn locate(bytes: &[u8], path: &[&[u8; 4]]) -> Vec<(usize, usize)> {
        let mut found = Vec::new();
        let (mut at, mut end) = (0, bytes.len());
        for kind in path {
            loop {
                assert!(at + 8 <= end, "no {}", String::from_utf8_lossy(*kind));
                let size = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
                if &bytes[at + 4..at + 8] == *kind {
                    found.push((at, at + size));
                    end = at + size;
                    at += children_offset(kind);
                    break;
                }
                at += size;
            }
        }
        found
    }

    fn resize(out: &mut [u8], boxes: &[(usize, usize)], delta: i64) {
        for (start, _) in boxes {
            let size = u32::from_be_bytes(out[*start..start + 4].try_into().unwrap());
            let size = (i64::from(size) + delta) as u32;
            out[*start..start + 4].copy_from_slice(&size.to_be_bytes());
        }
    }

    /// Add `child` as the last child of the box at `path`, fixing every enclosing size.
    fn insert(bytes: &[u8], path: &[&[u8; 4]], child: &[u8]) -> Vec<u8> {
        let boxes = locate(bytes, path);
        let end = boxes.last().unwrap().1;
        let mut out = [&bytes[..end], child, &bytes[end..]].concat();
        resize(&mut out, &boxes, child.len() as i64);
        out
    }

    /// Remove the box at `path`, fixing every enclosing size.
    fn remove(bytes: &[u8], path: &[&[u8; 4]]) -> Vec<u8> {
        let boxes = locate(bytes, path);
        let (start, end) = *boxes.last().unwrap();
        let mut out = [&bytes[..start], &bytes[end..]].concat();
        resize(&mut out, &boxes[..boxes.len() - 1], -((end - start) as i64));
        out
    }

    /// The bytes of the box at `path`.
    fn copy_of(bytes: &[u8], path: &[&[u8; 4]]) -> Vec<u8> {
        let (start, end) = *locate(bytes, path).last().unwrap();
        bytes[start..end].to_vec()
    }

    /// Start of the last top-level box named `kind`.
    fn last_top_level(bytes: &[u8], kind: &[u8; 4]) -> usize {
        let (mut at, mut last) = (0, None);
        while at < bytes.len() {
            let size = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
            if &bytes[at + 4..at + 8] == kind {
                last = Some(at);
            }
            at += size;
        }
        last.unwrap()
    }

    fn with_size(bytes: &[u8], width: u16, height: u16) -> Vec<u8> {
        let entry = locate(bytes, ENTRY).last().unwrap().0;
        let mut out = bytes.to_vec();
        out[entry + 32..entry + 34].copy_from_slice(&width.to_be_bytes());
        out[entry + 34..entry + 36].copy_from_slice(&height.to_be_bytes());
        out
    }

    /// The VP9 pack's opening (ftyp + moov), then `segments` minimal segments.
    fn with_segments(segments: u64) -> Vec<u8> {
        let open = locate(VP9, &[b"moof"])[0].0;
        let moof = bx(
            b"moof",
            &[
                bx(b"mfhd", &[0; 8]),
                bx(b"traf", &bx(b"tfhd", &[0, 2, 0, 0, 0, 0, 0, 1])),
            ]
            .concat(),
        );
        let pair = [moof, bx(b"mdat", &[])].concat();
        let mut out = VP9[..open].to_vec();
        for _ in 0..segments {
            out.extend_from_slice(&pair);
        }
        out
    }

    #[test]
    fn accepts_the_packs_the_web_muxer_writes() {
        let picture = PackKind::Picture {
            width: 640,
            height: 360,
        };
        assert_eq!(check(VP9).unwrap().kind, picture);
        assert_eq!(check(AVC).unwrap().kind, picture);
        assert_eq!(check(OPUS).unwrap().kind, PackKind::Sound);
    }

    #[test]
    fn packs_are_routed_and_ordinary_videos_are_not() {
        assert!(routed(VP9));
        assert!(routed(AVC));
        assert!(routed(OPUS));
        // An ordinary fast-start MP4 keeps the ordinary validator.
        assert!(!routed(&crate::validation::minimal_valid_mp4()));
        // Unreadable boxes route to the ordinary validator, which reports on them as before.
        assert!(!routed(b"not a video at all"));
        assert!(!routed(&remove(VP9, &[b"moov", b"mvex"])));
    }

    #[test]
    fn refuses_a_second_track() {
        let trak = copy_of(VP9, &[b"moov", b"trak"]);
        let two = insert(VP9, &[b"moov"], &trak);
        assert!(matches!(check(&two), Err(MediaError::MetadataForbidden)));
    }

    #[test]
    fn refuses_udta_in_moov() {
        let udta = insert(VP9, &[b"moov"], &bx(b"udta", &[]));
        assert!(matches!(check(&udta), Err(MediaError::MetadataForbidden)));
    }

    #[test]
    fn refuses_meta_anywhere_in_moov() {
        let meta = bx(b"meta", &[0, 0, 0, 0]);
        let places: &[&[&[u8; 4]]] = &[
            &[b"moov"],
            &[b"moov", b"mvex"],
            &[b"moov", b"trak"],
            &[b"moov", b"trak", b"mdia"],
            &[b"moov", b"trak", b"mdia", b"minf"],
            &[b"moov", b"trak", b"mdia", b"minf", b"dinf"],
            &[b"moov", b"trak", b"mdia", b"minf", b"stbl"],
            ENTRY,
        ];
        for place in places {
            let bytes = insert(VP9, place, &meta);
            let result = check(&bytes);
            assert!(
                matches!(result, Err(MediaError::MetadataForbidden)),
                "meta in {place:?}: {result:?}"
            );
        }
    }

    #[test]
    fn refuses_metadata_in_a_segment_header() {
        for place in [&[b"moof"][..], &[b"moof", b"traf"][..]] {
            let bytes = insert(VP9, place, &bx(b"udta", &[]));
            assert!(matches!(check(&bytes), Err(MediaError::MetadataForbidden)));
        }
    }

    #[test]
    fn refuses_a_location_in_the_data_reference() {
        let url = bx(
            b"url ",
            &[&[0u8, 0, 0, 0][..], b"https://example.com/x"].concat(),
        );
        let dref = &[b"moov", b"trak", b"mdia", b"minf", b"dinf", b"dref"][..];
        let bytes = insert(VP9, dref, &url);
        assert!(matches!(check(&bytes), Err(MediaError::MetadataForbidden)));
    }

    #[test]
    fn refuses_an_unknown_codec() {
        let entry = locate(VP9, ENTRY).last().unwrap().0;
        let mut hevc = VP9.to_vec();
        hevc[entry + 4..entry + 8].copy_from_slice(b"hvc1");
        assert!(matches!(check(&hevc), Err(MediaError::WrongCodec)));
    }

    #[test]
    fn refuses_a_codec_that_does_not_match_the_track() {
        let hdlr = locate(VP9, &[b"moov", b"trak", b"mdia", b"hdlr"])
            .last()
            .unwrap()
            .0;
        let mut sound = VP9.to_vec();
        sound[hdlr + 16..hdlr + 20].copy_from_slice(b"soun");
        assert!(matches!(check(&sound), Err(MediaError::InvalidVideo)));
    }

    #[test]
    fn refuses_anything_but_one_sample_entry() {
        let entry = copy_of(VP9, ENTRY);
        let two = insert(VP9, STSD, &entry);
        assert!(matches!(check(&two), Err(MediaError::InvalidVideo)));
        let stsd = locate(VP9, STSD).last().unwrap().0;
        let mut counted_two = VP9.to_vec();
        counted_two[stsd + 12..stsd + 16].copy_from_slice(&2u32.to_be_bytes());
        assert!(matches!(check(&counted_two), Err(MediaError::InvalidVideo)));
    }

    #[test]
    fn refuses_a_missing_or_repeated_required_box() {
        let required: &[&[&[u8; 4]]] = &[
            &[b"moov", b"mvhd"],
            &[b"moov", b"trak"],
            &[b"moov", b"mvex"],
            &[b"moov", b"trak", b"tkhd"],
            &[b"moov", b"trak", b"mdia"],
            &[b"moov", b"trak", b"mdia", b"mdhd"],
            &[b"moov", b"trak", b"mdia", b"hdlr"],
            &[b"moov", b"trak", b"mdia", b"minf"],
            &[b"moov", b"trak", b"mdia", b"minf", b"dinf"],
            &[b"moov", b"trak", b"mdia", b"minf", b"dinf", b"dref"],
            &[
                b"moov", b"trak", b"mdia", b"minf", b"dinf", b"dref", b"url ",
            ],
            &[b"moov", b"trak", b"mdia", b"minf", b"stbl"],
            STSD,
            &[
                b"moov", b"trak", b"mdia", b"minf", b"stbl", b"stsd", b"vp09", b"vpcC",
            ],
            &[b"moof", b"mfhd"],
            &[b"moof", b"traf"],
            &[b"moof", b"traf", b"tfhd"],
        ];
        for path in required {
            let result = check(&remove(VP9, path));
            assert!(result.is_err(), "without {path:?}: {result:?}");
            let parent = &path[..path.len() - 1];
            if parent.is_empty() || path.last() == Some(&b"url ") || path.last() == Some(&b"trak") {
                continue;
            }
            let twice = insert(VP9, parent, &copy_of(VP9, path));
            let result = check(&twice);
            assert!(
                matches!(result, Err(MediaError::InvalidVideo)),
                "two of {path:?}: {result:?}"
            );
        }
    }

    #[test]
    fn refuses_other_top_level_boxes() {
        let free = bx(b"free", &[0; 4]);
        let first_moof = locate(VP9, &[b"moof"])[0].0;
        let between = [&VP9[..first_moof], &free, &VP9[first_moof..]].concat();
        assert!(matches!(check(&between), Err(MediaError::InvalidVideo)));
        let after = [VP9, &free].concat();
        assert!(matches!(check(&after), Err(MediaError::InvalidVideo)));
        let udta = [VP9, &bx(b"udta", &[])].concat();
        assert!(matches!(check(&udta), Err(MediaError::MetadataForbidden)));
        let moov_first = &VP9[locate(VP9, &[b"moov"])[0].0..];
        assert!(matches!(check(moov_first), Err(MediaError::InvalidVideo)));
    }

    #[test]
    fn refuses_a_segment_header_without_its_data() {
        let no_last_mdat = &VP9[..last_top_level(VP9, b"mdat")];
        assert!(matches!(check(no_last_mdat), Err(MediaError::InvalidVideo)));
        let (mdat, end) = locate(VP9, &[b"mdat"])[0];
        let moof_moof = [&VP9[..mdat], &VP9[end..]].concat();
        assert!(matches!(check(&moof_moof), Err(MediaError::InvalidVideo)));
        let no_segments = &VP9[..locate(VP9, &[b"moof"])[0].0];
        assert!(matches!(check(no_segments), Err(MediaError::InvalidVideo)));
    }

    #[test]
    fn refuses_a_truncated_last_box() {
        let cut = &VP9[..VP9.len() - 1];
        assert!(matches!(check(cut), Err(MediaError::InvalidVideo)));
        // Bytes after the last box that are too few for a box header.
        let tail = [VP9, &[0, 0, 0, 8]].concat();
        assert!(matches!(check(&tail), Err(MediaError::InvalidVideo)));
    }

    #[test]
    fn refuses_a_box_whose_size_runs_past_the_end() {
        let moov = locate(VP9, &[b"moov"])[0].0;
        let mut long = VP9.to_vec();
        long[moov..moov + 4].copy_from_slice(&(VP9.len() as u32 * 2).to_be_bytes());
        assert!(matches!(check(&long), Err(MediaError::InvalidVideo)));
        // Inside moov too: a child longer than its parent.
        let mvhd = locate(VP9, &[b"moov", b"mvhd"])[1].0;
        let mut child = VP9.to_vec();
        child[mvhd..mvhd + 4].copy_from_slice(&0x0010_0000u32.to_be_bytes());
        assert!(matches!(check(&child), Err(MediaError::InvalidVideo)));
        // A size of 0 ("to the end of the file") is never written by the muxer.
        let mdat = last_top_level(VP9, b"mdat");
        let mut open_ended = VP9.to_vec();
        open_ended[mdat..mdat + 4].copy_from_slice(&0u32.to_be_bytes());
        assert!(matches!(check(&open_ended), Err(MediaError::InvalidVideo)));
    }

    #[test]
    fn refuses_a_picture_above_the_resolution_envelope() {
        let too_wide = with_size(VP9, 3841, 2160);
        assert!(matches!(
            check(&too_wide),
            Err(MediaError::ResolutionTooHigh)
        ));
        let too_tall = with_size(VP9, 2161, 2161);
        assert!(matches!(
            check(&too_tall),
            Err(MediaError::ResolutionTooHigh)
        ));
        let none = with_size(VP9, 0, 360);
        assert!(matches!(check(&none), Err(MediaError::InvalidVideo)));
        for (width, height) in [(3840, 2160), (2160, 3840)] {
            let edge = check(&with_size(VP9, width, height)).unwrap();
            assert_eq!(
                edge.kind,
                PackKind::Picture {
                    width: u32::from(width),
                    height: u32::from(height)
                }
            );
        }
    }

    #[test]
    fn refuses_a_pack_over_the_video_size_cap() {
        let mut small = config();
        small.max_video_bytes = VP9.len() as u64 - 1;
        assert!(matches!(
            check_with(VP9, &small),
            Err(MediaError::FileTooLarge { .. })
        ));
        small.max_video_bytes = VP9.len() as u64;
        assert!(check_with(VP9, &small).is_ok());
    }

    #[test]
    fn refuses_a_brand_that_is_not_mp4() {
        let ftyp = locate(VP9, &[b"ftyp"])[0];
        let mut qt = VP9.to_vec();
        for brand in qt[ftyp.0 + 8..ftyp.1].chunks_exact_mut(4) {
            if brand != [0, 0, 0, 1] {
                brand.copy_from_slice(b"qt  ");
            }
        }
        assert!(matches!(check(&qt), Err(MediaError::UnsupportedContainer)));
    }

    #[test]
    fn caps_the_boxes_it_reads_whole() {
        let brands: Vec<u8> = b"mp41".repeat(300);
        let long_ftyp = insert(VP9, &[b"ftyp"], &brands);
        assert!(matches!(check(&long_ftyp), Err(MediaError::InvalidVideo)));

        let mehd = bx(b"mehd", &vec![0; 70 * 1024]);
        let long_moov = insert(VP9, &[b"moov", b"mvex"], &mehd);
        assert!(matches!(check(&long_moov), Err(MediaError::InvalidVideo)));

        let trun = bx(b"trun", &vec![0; 1024 * 1024]);
        let long_moof = insert(VP9, &[b"moof", b"traf"], &trun);
        assert!(matches!(check(&long_moof), Err(MediaError::InvalidVideo)));
    }

    #[test]
    fn bounds_the_number_of_segments() {
        assert!(check(&with_segments(MAX_PACK_SEGMENTS)).is_ok());
        assert!(matches!(
            check(&with_segments(MAX_PACK_SEGMENTS + 1)),
            Err(MediaError::InvalidVideo)
        ));
    }
}
