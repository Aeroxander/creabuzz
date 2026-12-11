import 'dart:convert';
import 'dart:typed_data';

import 'package:pointycastle/api.dart';
import 'package:pointycastle/digests/keccak.dart';
import 'package:pointycastle/digests/sha256.dart';
import 'package:pointycastle/ecc/api.dart';
import 'package:pointycastle/ecc/curves/secp256k1.dart';
import 'package:pointycastle/macs/hmac.dart';
import 'package:pointycastle/signers/ecdsa_signer.dart';

import '../crypto/ecdh.dart' show bigIntTo32Bytes, bytesToHex, hexToBytes;

/// keccak256.
Uint8List keccak256(List<int> data) {
  final d = KeccakDigest(256);
  final out = Uint8List(32);
  d.update(Uint8List.fromList(data), 0, data.length);
  d.doFinal(out, 0);
  return out;
}

/// An EVM account key: signs EIP-191 `personal_sign` messages the way the
/// desktop app and the CLI do (RFC 6979, low-s, v = 27 or 28).
class EvmSigner {
  EvmSigner._(this._d, this.address);

  /// From a 32-byte private key in hex, with or without `0x`.
  factory EvmSigner.fromHex(String privateKeyHex) {
    final hex = privateKeyHex.trim().replaceFirst(RegExp('^0x'), '');
    if (!RegExp(r'^[0-9a-fA-F]{64}$').hasMatch(hex)) {
      throw const FormatException('EVM private key must be 32 bytes hex');
    }
    final d = BigInt.parse(hex, radix: 16);
    if (d == BigInt.zero || d >= _curve.n) {
      throw const FormatException('EVM private key out of range');
    }
    final q = (_curve.G * d)!;
    return EvmSigner._(d, _addressOf(q));
  }

  static final _curve = ECCurve_secp256k1();

  final BigInt _d;

  /// Lowercase `0x` address.
  final String address;

  static String _addressOf(ECPoint q) {
    final raw = q.getEncoded(false).sublist(1);
    return '0x${bytesToHex(keccak256(raw).sublist(12))}';
  }

  /// EIP-191 digest of a UTF-8 message.
  static Uint8List personalDigest(String message) {
    final body = utf8.encode(message);
    final prefix = utf8.encode('\x19Ethereum Signed Message:\n${body.length}');
    return keccak256([...prefix, ...body]);
  }

  /// `personal_sign`: 65 bytes `r ‖ s ‖ v` as `0x` hex.
  String personalSign(String message) {
    final digest = personalDigest(message);
    final signer = ECDSASigner(null, HMac(SHA256Digest(), 64))
      ..init(true, PrivateKeyParameter(ECPrivateKey(_d, _curve)));
    final sig = signer.generateSignature(digest) as ECSignature;
    var s = sig.s;
    final halfN = _curve.n >> 1;
    if (s > halfN) s = _curve.n - s;
    final r = sig.r;
    final recId = _recoveryId(digest, r, s);
    final bytes = Uint8List(65)
      ..setRange(0, 32, bigIntTo32Bytes(r))
      ..setRange(32, 64, bigIntTo32Bytes(s));
    bytes[64] = 27 + recId;
    return '0x${bytesToHex(bytes)}';
  }

  int _recoveryId(Uint8List digest, BigInt r, BigInt s) {
    final q = (_curve.G * _d)!;
    for (var recId = 0; recId < 2; recId++) {
      final recovered = _recover(digest, r, s, recId);
      if (recovered != null && recovered == q) return recId;
    }
    throw StateError('could not compute the recovery id');
  }

  static ECPoint? _recover(Uint8List digest, BigInt r, BigInt s, int recId) {
    final n = _curve.n;
    final compressed = Uint8List(33)
      ..[0] = recId == 0 ? 0x02 : 0x03
      ..setRange(1, 33, bigIntTo32Bytes(r));
    final rPoint = _curve.curve.decodePoint(compressed);
    if (rPoint == null) return null;
    final e = BigInt.parse(bytesToHex(digest), radix: 16) % n;
    final rInv = r.modInverse(n);
    final sR = (rPoint * s)!;
    final eG = (_curve.G * e)!;
    return ((sR - eG)! * rInv);
  }
}

/// Parses `0x` hex into bytes.
Uint8List hexToBytes0x(String hex) =>
    hexToBytes(hex.trim().replaceFirst(RegExp('^0x'), ''));
