import '../relay/nostr_models.dart';

/// Kind of a sealed (paid) post. Mirrors `KIND_SEALED_CONTENT` in buzz-core.
const kindSealedContent = 30201;

/// A kind-30201 paid post: a public teaser plus an encrypted blob whose key
/// is split across key servers. See `crates/buzz-core/src/sealed_content.rs`.
class SealedPost {
  const SealedPost({
    required this.eventId,
    required this.pubkey,
    required this.createdAt,
    required this.teaser,
    required this.contentId,
    required this.chainId,
    required this.paywall,
    required this.header,
    required this.blobSha256,
    required this.url,
    required this.keyServers,
    this.price,
    this.tokenSymbol,
    this.mime,
    this.size,
    this.thumb,
  });

  final String eventId;
  final String pubkey;
  final int createdAt;

  /// Public teaser (the event content).
  final String teaser;

  /// Paywall content id, 64 lowercase hex chars.
  final String contentId;
  final int chainId;

  /// Paywall contract, lowercase `0x` hex.
  final String paywall;

  /// Base64 Seal header.
  final String header;

  /// sha256 of the encrypted blob, lowercase hex.
  final String blobSha256;

  /// Blossom URL of the encrypted blob.
  final String url;

  /// Key server URLs from `ks` tags.
  final List<String> keyServers;

  /// Price in token base units.
  final BigInt? price;
  final String? tokenSymbol;
  final String? mime;
  final int? size;
  final String? thumb;

  static final _hex64 = RegExp(r'^[0-9a-f]{64}$');
  static final _address = RegExp(r'^0x[0-9a-f]{40}$');

  static bool _isHttpUrl(String s) =>
      s.startsWith('https://') || s.startsWith('http://');

  /// Parses and validates an event, or returns null if it is not a
  /// well-formed sealed post. Same rules as `parse_sealed_content`.
  static SealedPost? fromEvent(NostrEvent e) {
    if (e.kind != kindSealedContent) return null;
    final single = <String, List<String>>{};
    final keyServers = <String>[];
    for (final t in e.tags) {
      if (t.isEmpty) continue;
      if (t.first == 'ks') {
        if (t.length < 2 || !_isHttpUrl(t[1])) return null;
        keyServers.add(t[1]);
        continue;
      }
      if (single.containsKey(t.first)) return null;
      single[t.first] = t.sublist(1);
    }
    String? first(String name) {
      final v = single[name];
      return (v == null || v.isEmpty || v.first.isEmpty) ? null : v.first;
    }

    final d = first('d');
    final paywall = single['paywall'];
    final seal = first('seal');
    final x = first('x');
    final url = first('url');
    if (d == null || paywall == null || seal == null || x == null) return null;
    if (url == null || !_isHttpUrl(url)) return null;
    if (!_hex64.hasMatch(d) || !_hex64.hasMatch(x)) return null;
    if (paywall.length < 3 || paywall[2] != d) return null;
    final chainId = int.tryParse(paywall[0]);
    final address = paywall[1].toLowerCase();
    if (chainId == null || !_address.hasMatch(address)) return null;
    if (keyServers.length > 32) return null;

    final price = single['price'];
    final thumb = first('thumb');
    return SealedPost(
      eventId: e.id,
      pubkey: e.pubkey,
      createdAt: e.createdAt,
      teaser: e.content,
      contentId: d,
      chainId: chainId,
      paywall: address,
      header: seal,
      blobSha256: x,
      url: url,
      keyServers: keyServers,
      price: price == null || price.isEmpty ? null : BigInt.tryParse(price[0]),
      tokenSymbol: price != null && price.length > 1 ? price[1] : null,
      mime: first('m'),
      size: int.tryParse(first('size') ?? ''),
      thumb: thumb != null && _isHttpUrl(thumb) ? thumb : null,
    );
  }

  /// Price for display, e.g. "5 USDC" (USDC has 6 decimals).
  String? get priceLabel {
    final p = price;
    if (p == null) return null;
    final symbol = tokenSymbol ?? '';
    if (symbol.toUpperCase() != 'USDC') return '$p $symbol'.trim();
    final whole = p ~/ BigInt.from(1000000);
    final frac = (p % BigInt.from(1000000)).toString().padLeft(6, '0');
    final trimmed = frac.replaceFirst(RegExp(r'0+$'), '');
    return trimmed.isEmpty ? '$whole USDC' : '$whole.$trimmed USDC';
  }
}
