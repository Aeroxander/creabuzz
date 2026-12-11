import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../shared/relay/relay.dart';
import '../../shared/sealed/evm_key_store.dart';
import '../../shared/sealed/sealed_post.dart';
import '../../shared/sealed/share_client.dart';
import '../../shared/theme/theme.dart';
import '../profile/user_cache_provider.dart';

/// What an unlocked post shows on a phone.
sealed class _Opened {
  const _Opened();
}

class _OpenedText extends _Opened {
  const _OpenedText(this.text);
  final String text;
}

class _OpenedImage extends _Opened {
  const _OpenedImage(this.bytes);
  final Uint8List bytes;
}

class _OpenedOther extends _Opened {
  const _OpenedOther(this.mime, this.length);
  final String mime;
  final int length;
}

_Opened _present(SealedPost post, Uint8List bytes) {
  final mime = post.mime ?? 'text/plain';
  if (mime.startsWith('image/')) return _OpenedImage(bytes);
  if (mime.startsWith('text/') || mime == 'application/json') {
    return _OpenedText(utf8.decode(bytes, allowMalformed: true));
  }
  return _OpenedOther(mime, bytes.length);
}

/// A paid post in Pulse: teaser and price while locked, the content once
/// the key servers release it. Buying happens on desktop; this device
/// unlocks with the account the desktop shared during pairing.
class SealedPostCard extends HookConsumerWidget {
  const SealedPostCard({super.key, required this.post});

  final SealedPost post;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final opened = useState<_Opened?>(null);
    final busy = useState(false);
    final error = useState<String?>(null);
    final signer = ref.watch(evmSignerProvider).asData?.value;
    final pubkey = post.pubkey.toLowerCase();
    final profile =
        ref.watch(userCacheProvider.select((cache) => cache[pubkey])) ??
        ref.read(userCacheProvider.notifier).get(pubkey);
    final author = profile?.label ?? '${pubkey.substring(0, 8)}…';

    Future<void> unlock() async {
      if (signer == null) return;
      busy.value = true;
      error.value = null;
      final client = ref.read(sealedHttpClientProvider)();
      try {
        final unlocker = SealedUnlocker(client: client, signer: signer);
        final bytes = await unlocker.unlock(
          post,
          blobHeaders: mediaGetHeadersFor(ref, post.url),
        );
        opened.value = _present(post, bytes);
      } on UnlockException catch (e) {
        error.value = e.notPaid
            ? 'Not bought by ${_short(signer.address)} yet. Buy it on desktop.'
            : e.message;
      } finally {
        client.close();
        busy.value = false;
      }
    }

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: Grid.twelve),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                opened.value == null ? LucideIcons.lock : LucideIcons.lockOpen,
                size: 14,
                color: context.colors.primary,
              ),
              const SizedBox(width: Grid.half),
              Expanded(
                child: Text(
                  author,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: context.textTheme.titleSmall,
                ),
              ),
              if (post.priceLabel != null)
                Text(
                  post.priceLabel!,
                  style: context.textTheme.labelMedium?.copyWith(
                    color: context.colors.primary,
                  ),
                ),
            ],
          ),
          if (post.teaser.isNotEmpty) ...[
            const SizedBox(height: Grid.xxs),
            Text(post.teaser, style: context.textTheme.bodyMedium),
          ],
          const SizedBox(height: Grid.xxs),
          switch (opened.value) {
            _OpenedText(:final text) => SelectableText(
              text,
              style: context.textTheme.bodyMedium,
            ),
            _OpenedImage(:final bytes) => ClipRRect(
              borderRadius: BorderRadius.circular(Radii.md),
              child: Image.memory(bytes, fit: BoxFit.cover),
            ),
            _OpenedOther(:final mime, :final length) => Text(
              'Unlocked $mime ($length bytes). Open it on desktop.',
              style: context.textTheme.bodySmall,
            ),
            null => _LockedFooter(
              hasAccount: signer != null,
              busy: busy.value,
              keyServers: post.keyServers.length,
              onUnlock: unlock,
            ),
          },
          if (error.value != null) ...[
            const SizedBox(height: Grid.half),
            Text(
              error.value!,
              style: context.textTheme.bodySmall?.copyWith(
                color: context.colors.error,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

String _short(String address) =>
    '${address.substring(0, 6)}…${address.substring(address.length - 4)}';

class _LockedFooter extends StatelessWidget {
  const _LockedFooter({
    required this.hasAccount,
    required this.busy,
    required this.keyServers,
    required this.onUnlock,
  });

  final bool hasAccount;
  final bool busy;
  final int keyServers;
  final VoidCallback onUnlock;

  @override
  Widget build(BuildContext context) {
    if (!hasAccount) {
      return Text(
        'Pair this phone with Buzz desktop to unlock paid posts you bought there.',
        style: context.textTheme.bodySmall?.copyWith(
          color: context.colors.onSurfaceVariant,
        ),
      );
    }
    return Row(
      children: [
        FilledButton.tonalIcon(
          onPressed: busy ? null : onUnlock,
          icon: busy
              ? const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(LucideIcons.keyRound, size: 16),
          label: Text(busy ? 'Unlocking…' : 'Unlock'),
        ),
        const SizedBox(width: Grid.xs),
        Expanded(
          child: Text(
            keyServers == 0
                ? 'No key servers listed'
                : 'Keys held by $keyServers servers',
            style: context.textTheme.bodySmall?.copyWith(
              color: context.colors.onSurfaceVariant,
            ),
          ),
        ),
      ],
    );
  }
}
