import 'dart:convert';
import 'dart:typed_data';

/// The parts of a Seal header (BCS) that a phone needs to open a post from
/// key-server shares. Mirrors `EncryptedObject` in `crates/buzz-sealed`.
class SealHeader {
  const SealHeader({
    required this.namespace,
    required this.contentId,
    required this.services,
    required this.threshold,
    required this.encryptedShares,
  });

  /// Paywall namespace (Seal package id), 32 bytes.
  final Uint8List namespace;

  /// Paywall content id, 32 bytes.
  final Uint8List contentId;

  /// Key servers in header order: service id (32 bytes) and Shamir index.
  final List<({Uint8List id, int index})> services;

  /// Shares needed to open the post.
  final int threshold;

  /// One 32-byte encrypted share per service, in header order.
  final List<Uint8List> encryptedShares;

  /// Parses the base64 `seal` tag. Throws [FormatException] on anything
  /// that is not a version-0, Boneh-Franklin, key-only (Plain) header.
  factory SealHeader.parse(String base64Header) {
    final r = _Reader(base64.decode(base64Header.trim()));
    if (r.byte() != 0) {
      throw const FormatException('unsupported header version');
    }
    final namespace = r.bytes(32);
    final idLen = r.uleb();
    if (idLen != 32) throw const FormatException('content id must be 32 bytes');
    final contentId = r.bytes(32);
    final serviceCount = r.uleb();
    final services = [
      for (var i = 0; i < serviceCount; i++) (id: r.bytes(32), index: r.byte()),
    ];
    final threshold = r.byte();
    if (r.uleb() != 0) throw const FormatException('unknown share encryption');
    r.bytes(96); // G2 nonce: only needed by the pairing path.
    final shareCount = r.uleb();
    if (shareCount != serviceCount) {
      throw const FormatException('one encrypted share per service expected');
    }
    final shares = [for (var i = 0; i < shareCount; i++) r.bytes(32)];
    r.bytes(32); // Encrypted randomness: only needed by the pairing path.
    if (r.uleb() != 2) {
      throw const FormatException('expected a key-only header');
    }
    if (!r.done) throw const FormatException('trailing bytes in header');
    if (threshold == 0 || threshold > serviceCount) {
      throw const FormatException('invalid threshold');
    }
    return SealHeader(
      namespace: namespace,
      contentId: contentId,
      services: services,
      threshold: threshold,
      encryptedShares: shares,
    );
  }
}

class _Reader {
  _Reader(List<int> data) : _data = Uint8List.fromList(data);

  final Uint8List _data;
  int _pos = 0;

  bool get done => _pos == _data.length;

  int byte() {
    if (_pos >= _data.length) throw const FormatException('header too short');
    return _data[_pos++];
  }

  Uint8List bytes(int n) {
    if (_pos + n > _data.length) {
      throw const FormatException('header too short');
    }
    final out = Uint8List.fromList(_data.sublist(_pos, _pos + n));
    _pos += n;
    return out;
  }

  int uleb() {
    var value = 0;
    var shift = 0;
    while (true) {
      final b = byte();
      value |= (b & 0x7f) << shift;
      if (b & 0x80 == 0) return value;
      shift += 7;
      if (shift > 28) throw const FormatException('length too large');
    }
  }
}
