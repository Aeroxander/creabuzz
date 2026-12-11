import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:buzz/shared/crypto/ecdh.dart';
import 'package:buzz/shared/crypto/nip44.dart';
import 'package:buzz/shared/relay/nostr_models.dart';
import 'package:buzz/shared/sealed/evm_signer.dart';
import 'package:buzz/shared/sealed/sealed_post.dart';
import 'package:buzz/shared/sealed/share_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nostr/nostr.dart' as nostr;
import 'package:pointycastle/digests/sha256.dart';

Map<String, dynamic> _fixture() =>
    jsonDecode(File('test/fixtures/sealed_vectors.json').readAsStringSync())
        as Map<String, dynamic>;

void main() {
  final fixture = _fixture();
  final post = fixture['post'] as Map<String, dynamic>;
  final ciphertext = Uint8List.fromList(
    base64.decode(post['ciphertext'] as String),
  );
  final shares = post['shares'] as List;
  final signer = EvmSigner.fromHex('11' * 32);

  SealedPost sealedPost(List<String> keyServers) => SealedPost(
    eventId: 'e' * 64,
    pubkey: 'f' * 64,
    createdAt: 0,
    teaser: 'teaser',
    contentId: post['content_id'] as String,
    chainId: 84532,
    paywall: '0x${'22' * 20}',
    header: post['header'] as String,
    blobSha256: bytesToHex(SHA256Digest().process(ciphertext)),
    url: 'https://blossom.example/blob',
    keyServers: keyServers,
  );

  /// Fake key servers: ks0 and ks1 answer, ks2 says the buyer has not paid.
  MockClient servers({List<int> paid = const [0, 1]}) => MockClient((
    req,
  ) async {
    if (req.url.host == 'blossom.example') {
      return http.Response.bytes(ciphertext, 200);
    }
    final i = int.parse(req.url.host.replaceFirst('ks', ''));
    final body = jsonDecode(req.body) as Map<String, dynamic>;
    expect(req.url.path, '/v1/fetch_share');
    expect(body['buyer'], signer.address);
    if (!paid.contains(i)) {
      return http.Response('{"error":"no access"}', 403);
    }
    final s = shares[i] as Map<String, dynamic>;
    final eph = nostr.Keys.generate();
    final conv = getConversationKey(eph.secret, body['reply_key'] as String);
    return http.Response(
      jsonEncode({
        'service_id': s['service_id'],
        'index': s['index'],
        'ephemeral_key': eph.public,
        'share': nip44Encrypt(conv, s['share'] as String),
      }),
      200,
    );
  });

  test('signing message matches the Rust key server', () {
    final v = fixture['share_request'] as Map<String, dynamic>;
    final r = v['request'] as Map<String, dynamic>;
    expect(
      shareSigningMessage(
        chainId: r['chain_id'] as int,
        paywall: r['paywall'] as String,
        buyer: r['buyer'] as String,
        contentId: r['content_id'] as String,
        header: r['header'] as String,
        replyKey: r['reply_key'] as String,
        issuedAt: r['issued_at'] as int,
      ),
      v['signing_message'],
    );
  });

  test('unlocks with two of three servers answering', () async {
    final unlocker = SealedUnlocker(client: servers(), signer: signer);
    final plain = await unlocker.unlock(
      sealedPost(['https://ks0', 'https://ks1/', 'https://ks2']),
    );
    expect(utf8.decode(plain), post['plaintext']);
  });

  test('reports not paid when every server refuses', () async {
    final unlocker = SealedUnlocker(
      client: servers(paid: const []),
      signer: signer,
    );
    expect(
      () => unlocker.unlock(
        sealedPost(['https://ks0', 'https://ks1', 'https://ks2']),
      ),
      throwsA(
        isA<UnlockException>().having((e) => e.notPaid, 'notPaid', isTrue),
      ),
    );
  });

  test('refuses a post whose header names another paywall', () async {
    final p = sealedPost(['https://ks0']);
    final moved = SealedPost(
      eventId: p.eventId,
      pubkey: p.pubkey,
      createdAt: 0,
      teaser: '',
      contentId: p.contentId,
      chainId: p.chainId,
      paywall: '0x${'33' * 20}',
      header: p.header,
      blobSha256: p.blobSha256,
      url: p.url,
      keyServers: p.keyServers,
    );
    final unlocker = SealedUnlocker(client: servers(), signer: signer);
    expect(() => unlocker.unlock(moved), throwsA(isA<UnlockException>()));
  });

  test('parses a kind 30201 event', () {
    final cid = post['content_id'] as String;
    final event = NostrEvent(
      id: 'a' * 64,
      pubkey: 'b' * 64,
      createdAt: 1,
      kind: kindSealedContent,
      tags: [
        ['d', cid],
        ['paywall', '84532', '0x${'22' * 20}', cid],
        ['seal', post['header'] as String],
        ['x', 'c' * 64],
        ['url', 'https://blossom.example/blob'],
        ['price', '2500000', 'USDC'],
        ['ks', 'https://ks0'],
        ['ks', 'https://ks1'],
      ],
      content: 'A teaser',
      sig: 'd' * 128,
    );
    final parsed = SealedPost.fromEvent(event)!;
    expect(parsed.keyServers, ['https://ks0', 'https://ks1']);
    expect(parsed.priceLabel, '2.5 USDC');
    expect(parsed.teaser, 'A teaser');

    final bad = NostrEvent(
      id: event.id,
      pubkey: event.pubkey,
      createdAt: 1,
      kind: kindSealedContent,
      tags: [
        ...event.tags,
        ['d', cid],
      ],
      content: '',
      sig: event.sig,
    );
    expect(SealedPost.fromEvent(bad), isNull, reason: 'duplicate d tag');
  });
}
