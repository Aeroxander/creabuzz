import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:buzz/shared/crypto/ecdh.dart';
import 'package:buzz/shared/sealed/evm_signer.dart';
import 'package:buzz/shared/sealed/seal_header.dart';
import 'package:buzz/shared/sealed/seal_open.dart';
import 'package:flutter_test/flutter_test.dart';

/// Written and checked by
/// `crates/buzz-sealed-client/tests/mobile_vectors.rs`.
Map<String, dynamic> _fixture() =>
    jsonDecode(File('test/fixtures/sealed_vectors.json').readAsStringSync())
        as Map<String, dynamic>;

void main() {
  final fixture = _fixture();
  final post = fixture['post'] as Map<String, dynamic>;
  final shares = [
    for (final s in post['shares'] as List)
      (
        index: (s as Map<String, dynamic>)['index'] as int,
        share: hexToBytes(s['share'] as String),
      ),
  ];

  test('parses the Seal header', () {
    final header = SealHeader.parse(post['header'] as String);
    expect(header.threshold, 2);
    expect(header.services, hasLength(3));
    expect(bytesToHex(header.contentId), post['content_id']);
    expect(
      [for (final s in header.services) bytesToHex(s.id)],
      [
        for (final s in post['shares'] as List)
          ((s as Map<String, dynamic>)['service_id'] as String).replaceFirst(
            '0x',
            '',
          ),
      ],
    );
  });

  test('any two shares open the post', () {
    final header = SealHeader.parse(post['header'] as String);
    final ciphertext = base64.decode(post['ciphertext'] as String);
    for (final pair in [
      [0, 1],
      [1, 2],
      [0, 2],
    ]) {
      final plain = openWithShares(header, [
        for (final i in pair) shares[i],
      ], Uint8List.fromList(ciphertext));
      expect(utf8.decode(plain), post['plaintext']);
    }
  });

  test('a bad share is skipped when a good set exists', () {
    final header = SealHeader.parse(post['header'] as String);
    final ciphertext = Uint8List.fromList(
      base64.decode(post['ciphertext'] as String),
    );
    final bad = (index: shares[0].index, share: Uint8List(32));
    final plain = openWithShares(header, [
      bad,
      shares[1],
      shares[2],
    ], ciphertext);
    expect(utf8.decode(plain), post['plaintext']);
    expect(
      () => openWithShares(header, [bad, shares[1]], ciphertext),
      throwsStateError,
    );
  });

  test('rejects malformed headers', () {
    expect(
      () => SealHeader.parse(base64.encode([1, 2, 3])),
      throwsFormatException,
    );
    final bytes = base64.decode(post['header'] as String);
    expect(
      () => SealHeader.parse(base64.encode([...bytes, 0])),
      throwsFormatException,
    );
  });

  test('personal_sign matches the Rust signer', () {
    final v = fixture['personal_sign'] as Map<String, dynamic>;
    final signer = EvmSigner.fromHex(v['private_key'] as String);
    expect(signer.address, v['address']);
    for (final s in v['signatures'] as List) {
      final m = s as Map<String, dynamic>;
      expect(signer.personalSign(m['message'] as String), m['signature']);
    }
  });
}
