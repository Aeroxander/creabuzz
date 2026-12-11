import 'dart:convert';
import 'dart:typed_data';

import 'package:pointycastle/api.dart';
import 'package:pointycastle/block/aes.dart';
import 'package:pointycastle/block/modes/gcm.dart';
import 'package:pointycastle/digests/sha3.dart';

import 'seal_header.dart';

/// Seal's DEM key-derivation tag (`DST_DERIVE_KEY` in `crates/buzz-sealed`).
const _dstDeriveKey = 'SUI-SEAL-IBE-BLS12381-H3-00';

/// Seal's fixed AES-256-GCM IV (16 bytes; the key is never reused).
final _iv = Uint8List.fromList([
  138, 55, 153, 253, 198, 46, 121, 219, 160, 128, 89, 7, 214, 156, 148, 220, //
]);

/// One key server's opened share.
typedef KeyShare = ({int index, Uint8List share});

// GF(256) with the AES polynomial and generator 3, as in Seal's `gf256.rs`.
final Uint8List _exp = () {
  final t = Uint8List(510);
  var x = 1;
  for (var i = 0; i < 255; i++) {
    t[i] = x;
    t[i + 255] = x;
    // x *= 3
    var y = x << 1;
    if (y & 0x100 != 0) y ^= 0x11b;
    x = y ^ x;
  }
  return t;
}();

final Uint8List _log = () {
  final t = Uint8List(256);
  for (var i = 0; i < 255; i++) {
    t[_exp[i]] = i;
  }
  return t;
}();

int _mul(int a, int b) => (a == 0 || b == 0) ? 0 : _exp[_log[a] + _log[b]];

int _div(int a, int b) {
  if (b == 0) throw ArgumentError('division by zero');
  if (a == 0) return 0;
  return _exp[_log[a] + 255 - _log[b]];
}

/// Shamir reconstruction at x = 0 over GF(256), byte by byte.
Uint8List combineShares(List<KeyShare> shares) {
  final indices = shares.map((s) => s.index).toList();
  if (indices.isEmpty ||
      indices.toSet().length != indices.length ||
      indices.contains(0)) {
    throw ArgumentError('shares need distinct non-zero indices');
  }
  final length = shares.first.share.length;
  final out = Uint8List(length);
  for (var i = 0; i < shares.length; i++) {
    // Lagrange basis at 0: prod_{j != i} x_j / (x_j - x_i); minus is xor.
    var basis = 1;
    for (var j = 0; j < shares.length; j++) {
      if (j == i) continue;
      basis = _mul(basis, _div(indices[j], indices[j] ^ indices[i]));
    }
    for (var b = 0; b < length; b++) {
      out[b] ^= _mul(shares[i].share[b], basis);
    }
  }
  return out;
}

/// Seal's DEM key: SHA3-256(tag ‖ base key ‖ purpose ‖ threshold ‖
/// encrypted shares ‖ service ids).
Uint8List deriveDemKey(SealHeader header, Uint8List baseKey) {
  final d = SHA3Digest(256);
  void add(List<int> bytes) =>
      d.update(Uint8List.fromList(bytes), 0, bytes.length);
  add(utf8.encode(_dstDeriveKey));
  add(baseKey);
  add([1, header.threshold]);
  for (final s in header.encryptedShares) {
    add(s);
  }
  for (final s in header.services) {
    add(s.id);
  }
  final out = Uint8List(32);
  d.doFinal(out, 0);
  return out;
}

/// AES-256-GCM decryption with Seal's fixed IV and the content id as AAD.
/// Throws [InvalidCipherTextException] when the key or data is wrong.
Uint8List aesGcmOpen(Uint8List key, Uint8List ciphertext, Uint8List aad) {
  final cipher = GCMBlockCipher(AESEngine())
    ..init(false, AEADParameters(KeyParameter(key), 128, _iv, aad));
  return cipher.process(ciphertext);
}

/// Opens a post from at least `threshold` shares. Tries each combination of
/// `threshold` shares until one decrypts, so a single bad share (a wrong
/// hint URL or a misbehaving server) does not block the buyer.
Uint8List openWithShares(
  SealHeader header,
  List<KeyShare> shares,
  Uint8List ciphertext,
) {
  final t = header.threshold;
  if (shares.length < t) {
    throw StateError('got ${shares.length} of $t shares needed');
  }
  Object? lastError;
  for (final subset in _combinations(shares, t)) {
    try {
      final key = deriveDemKey(header, combineShares(subset));
      return aesGcmOpen(key, ciphertext, header.contentId);
    } on InvalidCipherTextException catch (e) {
      lastError = e;
    } on ArgumentError catch (e) {
      lastError = e;
    }
  }
  throw StateError('no set of shares opened the post: $lastError');
}

Iterable<List<T>> _combinations<T>(List<T> items, int k) sync* {
  if (k == 0) {
    yield <T>[];
    return;
  }
  for (var i = 0; i <= items.length - k; i++) {
    for (final rest in _combinations(items.sublist(i + 1), k - 1)) {
      yield [items[i], ...rest];
    }
  }
}
