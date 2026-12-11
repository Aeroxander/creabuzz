import 'package:hooks_riverpod/hooks_riverpod.dart';

import '../../shared/relay/relay.dart';
import '../../shared/sealed/sealed_post.dart';

/// Paid posts (kind 30201), newest first. Malformed events are dropped.
final sealedPostsProvider = FutureProvider<List<SealedPost>>((ref) async {
  final session = ref.watch(relaySessionProvider.notifier);
  final events = await session.fetchHistory(
    const NostrFilter(kinds: [kindSealedContent], limit: 50),
  );
  final posts =
      events.map(SealedPost.fromEvent).whereType<SealedPost>().toList()
        ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
  return posts;
});
