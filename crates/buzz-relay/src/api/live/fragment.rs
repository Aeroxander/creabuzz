//! A small check of what a live's parts are, before the server keeps them.
//!
//! A live has two kinds of file (docs/next-version/LIVE-VIDEO.md, 3.2): one opening part per track (`ftyp` then `moov`
//! of one track) and, a second apart, one piece per track (`moof` then `mdat`), exactly as the browser's muxer
//! (`packages/creaton-core/src/storage/video-mux.ts`) writes them. This reads box headers only, over bytes already in
//! memory and already bounded, and refuses anything that is not exactly one of the two shapes, or that carries a box that
//! could hold metadata. What is inside `mdat` stays opaque, like any media.
//!
//! It is the in-memory sibling of the stored-video pack validator (`buzz_media::video_pack`, which reads files); the
//! allowlists are the same.

/// The most an opening part may be: `ftyp` (1 KiB) and `moov` (64 KiB).
pub const MAX_INIT_BYTES: usize = 1024 + 64 * 1024;
/// The most a piece's `moof` may be.
const MAX_MOOF_BYTES: usize = 64 * 1024;
/// The most top-level boxes read: more is not a part.
const MAX_BOXES: usize = 4;

/// Which kind of track an opening part describes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Handler {
    /// A picture track (`vide`).
    Picture,
    /// A sound track (`soun`).
    Sound,
}

/// What a part is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// An opening part, and what its one track holds.
    Init(Handler),
    /// A piece, and the number its `mfhd` carries (counted from 1).
    Piece(u32),
}

/// Why a body is not a part. The sentence is shown to the page's owner, never to viewers.
pub type Why = &'static str;

type Child<'a> = ([u8; 4], &'a [u8]);

/// The boxes in `bytes`; every byte belongs to one, sizes are the short form (the muxer never writes the long one).
fn boxes(bytes: &[u8], limit: usize) -> Result<Vec<Child<'_>>, Why> {
    let mut found = Vec::new();
    let mut at = 0usize;
    while at < bytes.len() {
        if found.len() >= limit {
            return Err("it has too many boxes");
        }
        let rest = &bytes[at..];
        let head = rest.get(..8).ok_or("a box is cut short")?;
        let size = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        if size < 8 || size > rest.len() {
            return Err("a box has a size that does not fit");
        }
        found.push(([head[4], head[5], head[6], head[7]], &rest[8..size]));
        at += size;
    }
    Ok(found)
}

fn names(found: &[Child<'_>]) -> Vec<[u8; 4]> {
    found.iter().map(|(kind, _)| *kind).collect()
}

/// The one child called `kind`; a missing or repeated one is refused.
fn only<'a>(found: &[Child<'a>], kind: &[u8; 4]) -> Result<&'a [u8], Why> {
    let mut matching = found.iter().filter(|(name, _)| name == kind);
    match (matching.next(), matching.next()) {
        (Some((_, body)), None) => Ok(body),
        _ => Err("a box is missing or repeated"),
    }
}

/// The children of a box, each of which must be on the list.
fn allowed<'a>(bytes: &'a [u8], list: &[&[u8; 4]]) -> Result<Vec<Child<'a>>, Why> {
    let found = boxes(bytes, 32)?;
    if found.iter().any(|(kind, _)| !list.contains(&kind)) {
        return Err("it has a box that is not allowed");
    }
    Ok(found)
}

fn u32_at(bytes: &[u8], at: usize) -> Result<u32, Why> {
    bytes
        .get(at..at + 4)
        .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
        .ok_or("a box is cut short")
}

fn init(top: &[Child<'_>]) -> Result<Part, Why> {
    if names(top) != [*b"ftyp", *b"moov"] {
        return Err("an opening part is a file header and a movie header");
    }
    if top[0].1.len() + 8 > 1024 {
        return Err("the file header is too long");
    }
    let moov = allowed(top[1].1, &[b"mvhd", b"trak", b"mvex"])?;
    only(&moov, b"mvhd")?;
    only(&moov, b"mvex")?;
    let trak = allowed(only(&moov, b"trak")?, &[b"tkhd", b"mdia"])?;
    only(&trak, b"tkhd")?;
    let mdia = allowed(only(&trak, b"mdia")?, &[b"mdhd", b"hdlr", b"minf"])?;
    only(&mdia, b"mdhd")?;
    only(&mdia, b"minf")?;
    let handler = u32_at(only(&mdia, b"hdlr")?, 8)?.to_be_bytes();
    match &handler {
        b"vide" => Ok(Part::Init(Handler::Picture)),
        b"soun" => Ok(Part::Init(Handler::Sound)),
        _ => Err("the track is neither picture nor sound"),
    }
}

fn piece(top: &[Child<'_>]) -> Result<Part, Why> {
    if names(top) != [*b"moof", *b"mdat"] {
        return Err("a piece is one movie fragment and its data");
    }
    if top[0].1.len() + 8 > MAX_MOOF_BYTES {
        return Err("the fragment header is too long");
    }
    if top[1].1.is_empty() {
        return Err("the piece has no data");
    }
    let moof = allowed(top[0].1, &[b"mfhd", b"traf"])?;
    let number = u32_at(only(&moof, b"mfhd")?, 4)?;
    let traf = allowed(only(&moof, b"traf")?, &[b"tfhd", b"tfdt", b"trun"])?;
    only(&traf, b"trun")?;
    // The muxer writes every track as track 1 of its own file.
    if u32_at(only(&traf, b"tfhd")?, 4)? != 1 {
        return Err("the piece is not for track 1");
    }
    if number == 0 {
        return Err("a piece is counted from 1");
    }
    Ok(Part::Piece(number))
}

/// What `bytes` is, or why it is not an opening part or a piece.
pub fn classify(bytes: &[u8]) -> Result<Part, Why> {
    let top = boxes(bytes, MAX_BOXES)?;
    match top.first().map(|(kind, _)| *kind) {
        Some(kind) if kind == *b"ftyp" => {
            if bytes.len() > MAX_INIT_BYTES {
                return Err("the opening part is too long");
            }
            init(&top)
        }
        Some(kind) if kind == *b"moof" => piece(&top),
        _ => Err("it is not an opening part or a piece"),
    }
}

/// Test helpers: boxes built the way the muxer builds them.
#[cfg(test)]
pub(crate) mod build {
    pub fn boxed(kind: &[u8; 4], parts: &[&[u8]]) -> Vec<u8> {
        let body: Vec<u8> = parts.iter().flat_map(|p| p.iter().copied()).collect();
        let mut out = ((body.len() + 8) as u32).to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend(body);
        out
    }

    fn full(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        boxed(kind, &[&[0, 0, 0, 0], payload])
    }

    /// An opening part with one track of this handler.
    pub fn init(handler: &[u8; 4]) -> Vec<u8> {
        init_tagged(handler, 0)
    }

    /// An opening part like [`init`], made different from the others of `tag` (so its hash is its own).
    pub fn init_tagged(handler: &[u8; 4], tag: u8) -> Vec<u8> {
        let mut hdlr = vec![0; 8];
        hdlr.extend_from_slice(handler);
        hdlr.extend_from_slice(&[0; 12]);
        let minf = boxed(b"minf", &[]);
        let mdia = boxed(
            b"mdia",
            &[&full(b"mdhd", &[tag; 20]), &boxed(b"hdlr", &[&hdlr]), &minf],
        );
        let trak = boxed(b"trak", &[&full(b"tkhd", &[0; 80]), &mdia]);
        let moov = boxed(
            b"moov",
            &[&full(b"mvhd", &[0; 96]), &trak, &boxed(b"mvex", &[])],
        );
        [boxed(b"ftyp", &[b"isom\0\0\0\0isom"]), moov].concat()
    }

    /// A piece numbered `number`, for track `track`, with `data` as its frames.
    pub fn piece(number: u32, track: u32, data: &[u8]) -> Vec<u8> {
        let mfhd = full(b"mfhd", &number.to_be_bytes());
        let tfhd = full(b"tfhd", &track.to_be_bytes());
        let tfdt = full(b"tfdt", &[0; 8]);
        let trun = full(b"trun", &[0; 8]);
        let traf = boxed(b"traf", &[&tfhd, &tfdt, &trun]);
        [boxed(b"moof", &[&mfhd, &traf]), boxed(b"mdat", &[data])].concat()
    }
}

#[cfg(test)]
mod tests {
    use super::build::{boxed, init, piece};
    use super::*;

    #[test]
    fn an_opening_part_says_what_its_track_is() {
        assert_eq!(classify(&init(b"vide")), Ok(Part::Init(Handler::Picture)));
        assert_eq!(classify(&init(b"soun")), Ok(Part::Init(Handler::Sound)));
        assert!(classify(&init(b"text")).is_err());
    }

    #[test]
    fn a_piece_says_its_number() {
        assert_eq!(classify(&piece(7, 1, b"frames")), Ok(Part::Piece(7)));
    }

    #[test]
    fn a_piece_of_another_track_or_number_zero_is_refused() {
        assert!(classify(&piece(1, 2, b"x")).is_err());
        assert!(classify(&piece(0, 1, b"x")).is_err());
    }

    #[test]
    fn an_opening_part_is_exactly_a_file_header_then_a_movie_header() {
        let one = init(b"vide");
        // A third box after the movie header is not part of an opening part.
        assert!(classify(&[one.clone(), boxed(b"free", &[b"junk"])].concat()).is_err());
        // Nor is a movie header with no file header before it, or the two the other way round.
        let ftyp_len = u32::from_be_bytes([one[0], one[1], one[2], one[3]]) as usize;
        let (ftyp, moov) = one.split_at(ftyp_len);
        assert!(classify(&[moov, ftyp].concat()).is_err());
        assert!(classify(ftyp).is_err());
    }

    #[test]
    fn an_empty_piece_is_refused() {
        assert!(classify(&piece(1, 1, b"")).is_err());
    }

    #[test]
    fn anything_that_is_not_exactly_one_shape_is_refused() {
        let good = piece(1, 1, b"x");
        // Trailing bytes, a missing mdat, cut in the middle, junk, nothing.
        assert!(
            classify(&[good.clone(), vec![0, 0, 0, 8, b'f', b'r', b'e', b'e']].concat()).is_err()
        );
        assert!(classify(&good[..good.len() - 9]).is_err());
        assert!(classify(&good[..good.len() - 1]).is_err());
        assert!(classify(b"not a part at all").is_err());
        assert!(classify(&[]).is_err());
        // A piece followed by an opening part, or the other way round.
        assert!(classify(&[good.clone(), init(b"vide")].concat()).is_err());
        // A movie header with a second track.
        let two = {
            let one = init(b"vide");
            let ftyp_len = u32::from_be_bytes([one[0], one[1], one[2], one[3]]) as usize;
            let moov = &one[ftyp_len..];
            let trak = boxed(b"trak", &[]);
            let inner = [&moov[8..], &trak[..]].concat();
            [one[..ftyp_len].to_vec(), boxed(b"moov", &[&inner])].concat()
        };
        assert!(classify(&two).is_err());
    }

    #[test]
    fn a_box_that_could_hold_metadata_is_refused() {
        let meta = boxed(b"udta", &[b"where I live"]);
        let one = init(b"vide");
        let ftyp_len = u32::from_be_bytes([one[0], one[1], one[2], one[3]]) as usize;
        let inner = [&one[ftyp_len + 8..], &meta[..]].concat();
        let spoiled = [one[..ftyp_len].to_vec(), boxed(b"moov", &[&inner])].concat();
        assert!(classify(&spoiled).is_err());
        // The same in a fragment.
        let p = piece(1, 1, b"x");
        let moof_len = u32::from_be_bytes([p[0], p[1], p[2], p[3]]) as usize;
        let inner = [&p[8..moof_len], &meta[..]].concat();
        let spoiled = [boxed(b"moof", &[&inner]), p[moof_len..].to_vec()].concat();
        assert!(classify(&spoiled).is_err());
    }

    #[test]
    fn the_size_caps_hold() {
        let big = boxed(b"mdat", &[&vec![0u8; MAX_INIT_BYTES]]);
        let not_init = [boxed(b"ftyp", &[b"isom\0\0\0\0isom"]), big].concat();
        assert!(classify(&not_init).is_err());
    }
}
