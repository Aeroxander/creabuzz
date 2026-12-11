import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:buzz/features/profile/user_cache_provider.dart';
import 'package:buzz/features/profile/user_profile.dart';
import 'package:buzz/features/pulse/sealed_post_card.dart';
import 'package:buzz/shared/crypto/ecdh.dart';
import 'package:buzz/shared/crypto/nip44.dart';
import 'package:buzz/shared/relay/relay.dart';
import 'package:buzz/shared/sealed/evm_key_store.dart';
import 'package:buzz/shared/sealed/evm_signer.dart';
import 'package:buzz/shared/sealed/sealed_post.dart';
import 'package:buzz/shared/sealed/share_client.dart';
import 'package:buzz/shared/theme/theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nostr/nostr.dart' as nostr;
import 'package:pointycastle/digests/sha256.dart';

class _FakeUserCacheNotifier extends UserCacheNotifier {
  @override
  Map<String, UserProfile> build() => {
    'f' * 64: UserProfile(pubkey: 'f' * 64, displayName: 'Creator'),
  };
}

void main() {
  final fixture =
      jsonDecode(File('test/fixtures/sealed_vectors.json').readAsStringSync())
          as Map<String, dynamic>;
  final post = fixture['post'] as Map<String, dynamic>;
  final ciphertext = Uint8List.fromList(
    base64.decode(post['ciphertext'] as String),
  );
  final shares = post['shares'] as List;

  final sealed = SealedPost(
    eventId: 'e' * 64,
    pubkey: 'f' * 64,
    createdAt: 0,
    teaser: 'Behind the scenes',
    contentId: post['content_id'] as String,
    chainId: 84532,
    paywall: '0x${'22' * 20}',
    header: post['header'] as String,
    blobSha256: bytesToHex(SHA256Digest().process(ciphertext)),
    url: 'https://blossom.example/blob',
    keyServers: const ['https://ks0', 'https://ks1'],
    price: BigInt.from(5000000),
    tokenSymbol: 'USDC',
    mime: 'text/markdown',
  );

  http.Client fakeServers() => MockClient((req) async {
    if (req.url.host == 'blossom.example') {
      return http.Response.bytes(ciphertext, 200);
    }
    final i = int.parse(req.url.host.replaceFirst('ks', ''));
    final body = jsonDecode(req.body) as Map<String, dynamic>;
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

  Widget app({EvmSigner? signer}) => ProviderScope(
    overrides: [
      userCacheProvider.overrideWith(_FakeUserCacheNotifier.new),
      evmSignerProvider.overrideWith((ref) async => signer),
      sealedHttpClientProvider.overrideWithValue(fakeServers),
      mediaGetAuthServiceProvider.overrideWithValue(
        MediaGetAuthService(baseUrl: 'https://relay.example', nsec: null),
      ),
    ],
    child: MaterialApp(
      theme: AppTheme.light(),
      home: Scaffold(body: SealedPostCard(post: sealed)),
    ),
  );

  testWidgets('asks to pair when the phone has no account', (tester) async {
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(find.text('Creator'), findsOneWidget);
    expect(find.text('5 USDC'), findsOneWidget);
    expect(find.text('Behind the scenes'), findsOneWidget);
    expect(find.textContaining('Pair this phone'), findsOneWidget);
    expect(find.text('Unlock'), findsNothing);
  });

  testWidgets('unlocks and shows the paid text', (tester) async {
    await tester.pumpWidget(app(signer: EvmSigner.fromHex('11' * 32)));
    await tester.pumpAndSettle();
    expect(find.text('Keys held by 2 servers'), findsOneWidget);
    await tester.runAsync(() async {
      await tester.tap(find.text('Unlock'));
      // Let the fake network round trips and the decryption finish.
      for (var i = 0; i < 50; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 20));
        await tester.pump();
        if (find.text(post['plaintext'] as String).evaluate().isNotEmpty) {
          break;
        }
      }
    });
    expect(find.text(post['plaintext'] as String), findsOneWidget);
    expect(find.text('Unlock'), findsNothing);
  });
}
