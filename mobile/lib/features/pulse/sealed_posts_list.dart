import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';

import '../../shared/theme/theme.dart';
import 'sealed_post_card.dart';
import 'sealed_posts_provider.dart';

/// The Pulse "Paid" tab: kind-30201 posts.
class SealedPostsList extends ConsumerWidget {
  const SealedPostsList({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final posts = ref.watch(sealedPostsProvider);
    Widget message(String text) => ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(Grid.gutter),
      children: [
        Text(
          text,
          textAlign: TextAlign.center,
          style: context.textTheme.bodyMedium?.copyWith(
            color: context.colors.onSurfaceVariant,
          ),
        ),
      ],
    );
    return posts.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, _) => message('Could not load paid posts. Pull to try again.'),
      data: (list) => list.isEmpty
          ? message('No paid posts yet.')
          : ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(
                Grid.gutter,
                Grid.xxs,
                Grid.gutter,
                Grid.xs,
              ),
              itemCount: list.length,
              separatorBuilder: (_, _) => const Divider(height: 1),
              itemBuilder: (_, i) =>
                  SealedPostCard(key: ValueKey(list[i].eventId), post: list[i]),
            ),
    );
  }
}
