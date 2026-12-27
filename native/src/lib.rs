//! Stateless tmux output codec. Control replies and all cross-read state stay in the host.
//! A single call processes one pipe read. No retained JS buffers or per-line JS callbacks.
use memchr::memchr;

fn octal(b: u8) -> bool {
    matches!(b, b'0'..=b'7')
}

fn unpack(data: &mut [u8], mut pos: usize, end: usize, mut dst: usize) -> usize {
    while pos < end {
        let next = memchr(b'\\', &data[pos..end]).map_or(end, |n| pos + n);
        data.copy_within(pos..next, dst);
        dst += next - pos;
        pos = next;
        if pos == end {
            break;
        }
        if end - pos >= 4 && data[pos + 1..pos + 4].iter().copied().all(octal) {
            data[dst] =
                (data[pos + 1] - b'0') << 6 | (data[pos + 2] - b'0') << 3 | (data[pos + 3] - b'0');
            pos += 4;
        } else {
            data[dst] = data[pos];
            pos += 1;
        }
        dst += 1;
    }
    dst
}

// A partial or stateful escape must reach the full parser. CSI colors, cursor jumps
// and cursor visibility are common in TUIs and need no mode/command bookkeeping.
fn may_change_mode(mut bytes: &[u8]) -> bool {
    while let Some(off) = memchr(27, bytes) {
        bytes = &bytes[off + 1..];
        match bytes {
            [] | [b'c' | b']', ..] | [b'['] => return true,
            [b'[', b'?', b'2', b'5', b'h' | b'l', ..] => (),
            [b'[', b'?' | b'<' | b'>' | b'=', ..] => return true,
            _ => (),
        }
    }
    false
}

// Each row contains pane number, exclusive end of original frames, decoded length, mode hint.
// Payloads are compacted at the start of each run. Never touch an incomplete/control line.
fn scan(data: &mut [u8], rows: &mut [u32]) -> u32 {
    const PREFIX: &[u8] = b"%output %";
    let mut n = 0;
    let mut pos = 0;
    let mut start = 0;
    let mut dst = 0;
    if data.len() > u32::MAX as usize {
        return 0;
    }
    'frame: while data[pos..].starts_with(PREFIX) {
        let from = pos + PREFIX.len();
        let mut end = from;
        let mut id = 0u32;
        while end < data.len() && data[end].is_ascii_digit() {
            let Some(next) = id
                .checked_mul(10)
                .and_then(|a| a.checked_add((data[end] - b'0') as u32))
            else {
                break 'frame;
            };
            id = next;
            end += 1;
        }
        if end == from || data.get(end) != Some(&b' ') || (end - from > 1 && data[from] == b'0') {
            break;
        }
        let from = end + 1;
        let Some(len) = memchr(b'\n', &data[from..]) else {
            break;
        };
        if n == 0 || rows[n - 4] != id {
            if n + 4 > rows.len() {
                break;
            }
            rows[n] = id;
            n += 4;
            start = pos;
            dst = pos;
        }
        dst = unpack(data, from, from + len, dst);
        pos = from + len + 1;
        rows[n - 3] = pos as u32;
        rows[n - 2] = (dst - start) as u32;
    }
    let mut off = 0;
    for row in rows[..n].chunks_exact_mut(4) {
        row[3] = may_change_mode(&data[off..off + row[2] as usize]) as u32;
        off = row[1] as usize;
    }
    (n / 4) as u32
}

#[cfg(not(test))]
#[napi_derive::napi]
pub fn decode(
    mut data: napi::bindgen_prelude::Buffer,
    mut rows: napi::bindgen_prelude::Uint32Array,
) -> u32 {
    scan(&mut data, &mut rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keep_partial_and_stateful_escapes() {
        for v in [
            b"\x1b".as_slice(),
            b"\x1b[",
            b"\x1b[?",
            b"\x1b[?1049h",
            b"\x1b[>1u",
            b"\x1b]133;C\x07",
            b"\x1bc",
        ] {
            assert!(may_change_mode(v));
        }
        assert!(!may_change_mode(b"\x1b[?25l\x1b[32mOK\x1b[0m\x1b[?25h"));
    }
    #[test]
    fn boundaries() {
        let first = b"%output %1 abc\\033\n%output %1 \\377\n";
        for tail in [
            b"%output %2 cut".as_slice(),
            b"%begin 1 1 1\n",
            b"%output %01 bad\n",
            b"%output %4294967296 overflow\n",
        ] {
            let mut input = [first.as_slice(), tail].concat();
            let mut rows = [0; 8];
            assert_eq!(scan(&mut input, &mut rows), 1);
            assert_eq!(&rows[..3], &[1, first.len() as u32, 5]);
            assert_eq!(&input[..5], b"abc\x1b\xff");
            assert_eq!(&input[first.len()..], tail);
        }
    }
    #[test]
    fn every_byte_and_short_descriptors() {
        let encoded: String = (0..=255).map(|n| format!("\\{n:03o}")).collect();
        let mut input = format!("%output %0 {encoded}\n%output %1 next\n").into_bytes();
        let mut rows = [0; 4];
        assert_eq!(scan(&mut input, &mut rows), 1);
        assert_eq!(&input[..256], (0..=255).collect::<Vec<u8>>());
        assert_eq!(&input[rows[1] as usize..], b"%output %1 next\n");
    }
}
