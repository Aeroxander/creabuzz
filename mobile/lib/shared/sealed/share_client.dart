import 'dart:convert';
import 'dart:typed_data';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:nostr/nostr.dart' as nostr;
import 'package:pointycastle/digests/sha256.dart';

import '../crypto/ecdh.dart';
import '../crypto/nip44.dart';
import 'evm_signer.dart';
import 'seal_header.dart';
import 'seal_open.dart';
import 'sealed_post.dart';

/// Makes the HTTP client used to reach key servers and Blossom (tests
/// override it with a fake).
final sealedHttpClientProvider = Provider<http.Client Function()>(
  (ref) => http.Client.new,
);

/// Why a paid post could not be opened.
class UnlockException implements Exception {
  const UnlockException(this.message, {this.notPaid = false});

  final String message;

  /// True when the key servers said this account has not paid.
  final bool notPaid;

  @override
  String toString() => message;
}

/// The text a buyer signs for a share request. Must match
/// `ShareRequest::signing_message` in `crates/buzz-sealed/src/share.rs`.
String shareSigningMessage({
  required int chainId,
  required String paywall,
  required String buyer,
  required String contentId,
  required String header,
  required String replyKey,
  required int issuedAt,
}) {
  final headerHash = bytesToHex(keccak256(utf8.encode(header.trim())));
  return 'Creabuzz share request\n'
      'chain: $chainId\n'
      'paywall: ${paywall.toLowerCase()}\n'
      'buyer: ${buyer.toLowerCase()}\n'
      'content: ${contentId.replaceFirst('0x', '').toLowerCase()}\n'
      'header: $headerHash\n'
      'reply: ${replyKey.toLowerCase()}\n'
      'issued: $issuedAt';
}

/// `keccak256(abi.encode(uint256 chainId, address paywall))`: the Seal
/// namespace a post sold through `paywall` must be sealed under.
Uint8List paywallNamespace(int chainId, String paywall) {
  final encoded = Uint8List(64);
  var c = chainId;
  for (var i = 31; i >= 24 && c > 0; i--) {
    encoded[i] = c & 0xff;
    c >>= 8;
  }
  encoded.setRange(44, 64, hexToBytes0x(paywall));
  return keccak256(encoded);
}

bool _sameBytes(List<int> a, List<int> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

/// Opens paid posts on devices without a pairing library: each key server
/// opens its own share (`POST /v1/fetch_share`), and the phone combines them.
class SealedUnlocker {
  SealedUnlocker({
    required http.Client client,
    required EvmSigner signer,
    DateTime Function()? now,
  }) : _client = client,
       _signer = signer,
       _now = now ?? DateTime.now;

  final http.Client _client;
  final EvmSigner _signer;
  final DateTime Function() _now;

  /// The account the key servers check payment for.
  String get account => _signer.address;

  /// Fetches shares, downloads the blob and decrypts it.
  Future<Uint8List> unlock(
    SealedPost post, {
    Map<String, String> blobHeaders = const {},
  }) async {
    final header = _checkedHeader(post);
    final shares = await fetchShares(post, header);
    final blob = await _download(post, blobHeaders);
    try {
      return openWithShares(header, shares, blob);
    } on StateError catch (e) {
      throw UnlockException('Could not decrypt the post: ${e.message}');
    }
  }

  SealHeader _checkedHeader(SealedPost post) {
    final SealHeader header;
    try {
      header = SealHeader.parse(post.header);
    } on FormatException catch (e) {
      throw UnlockException('Malformed post: ${e.message}');
    }
    if (bytesToHex(header.contentId) != post.contentId ||
        !_sameBytes(
          header.namespace,
          paywallNamespace(post.chainId, post.paywall),
        )) {
      // Paying for this post would not unlock what the header encrypts.
      throw const UnlockException('Post is not bound to its paywall');
    }
    if (post.keyServers.isEmpty) {
      throw const UnlockException('Post names no key servers');
    }
    return header;
  }

  /// Asks every hinted key server for its share. Returns the shares that
  /// came back for servers named in the header.
  Future<List<KeyShare>> fetchShares(SealedPost post, SealHeader header) async {
    final reply = nostr.Keys.generate();
    final issuedAt = _now().millisecondsSinceEpoch ~/ 1000;
    final message = shareSigningMessage(
      chainId: post.chainId,
      paywall: post.paywall,
      buyer: account,
      contentId: post.contentId,
      header: post.header,
      replyKey: reply.public,
      issuedAt: issuedAt,
    );
    final body = jsonEncode({
      'chain_id': post.chainId,
      'paywall': post.paywall,
      'buyer': account,
      'content_id': post.contentId,
      'header': post.header,
      'reply_key': reply.public,
      'issued_at': issuedAt,
      'signature': _signer.personalSign(message),
    });
    final results = await Future.wait(
      post.keyServers.map((url) => _askOne(url, body, header, reply.secret)),
    );
    final shares = <KeyShare>[];
    final seen = <int>{};
    var refused = 0;
    final failures = <String>[];
    for (final r in results) {
      switch (r) {
        case _Share(:final share) when seen.add(share.index):
          shares.add(share);
        case _Share():
          break;
        case _Refused(:final reason):
          refused++;
          failures.add(reason);
        case _Failed(:final reason):
          failures.add(reason);
      }
    }
    if (shares.length < header.threshold) {
      throw UnlockException(
        'Got ${shares.length} of ${header.threshold} keys needed. '
        '${failures.join('; ')}',
        notPaid: refused > 0 && shares.isEmpty,
      );
    }
    return shares;
  }

  Future<_Result> _askOne(
    String baseUrl,
    String body,
    SealHeader header,
    String replySecret,
  ) async {
    final base = baseUrl.replaceFirst(RegExp(r'/+$'), '');
    try {
      final resp = await _client
          .post(
            Uri.parse('$base/v1/fetch_share'),
            headers: const {'content-type': 'application/json'},
            body: body,
          )
          .timeout(const Duration(seconds: 20));
      if (resp.statusCode == 403) {
        return _Refused('$base: no access yet');
      }
      if (resp.statusCode != 200) {
        return _Failed('$base: HTTP ${resp.statusCode}');
      }
      final json = jsonDecode(resp.body) as Map<String, dynamic>;
      final serviceId = (json['service_id'] as String).replaceFirst('0x', '');
      final index = json['index'] as int;
      final named = header.services.any(
        (s) => bytesToHex(s.id) == serviceId.toLowerCase() && s.index == index,
      );
      if (!named) return _Failed('$base: not one of this post\'s key servers');
      final conversation = getConversationKey(
        replySecret,
        json['ephemeral_key'] as String,
      );
      final shareHex = nip44Decrypt(conversation, json['share'] as String);
      final share = hexToBytes(shareHex);
      if (share.length != 32) return _Failed('$base: bad share');
      return _Share((index: index, share: share));
    } on Exception catch (e) {
      return _Failed('$base: $e');
    }
  }

  Future<Uint8List> _download(
    SealedPost post,
    Map<String, String> headers,
  ) async {
    final resp = await _client
        .get(Uri.parse(post.url), headers: headers)
        .timeout(const Duration(seconds: 60));
    if (resp.statusCode != 200) {
      throw UnlockException('Download failed: HTTP ${resp.statusCode}');
    }
    final bytes = resp.bodyBytes;
    final digest = SHA256Digest().process(bytes);
    if (bytesToHex(digest) != post.blobSha256) {
      throw const UnlockException('Downloaded file does not match the post');
    }
    return bytes;
  }
}

sealed class _Result {
  const _Result();
}

class _Share extends _Result {
  const _Share(this.share);
  final KeyShare share;
}

class _Refused extends _Result {
  const _Refused(this.reason);
  final String reason;
}

class _Failed extends _Result {
  const _Failed(this.reason);
  final String reason;
}
