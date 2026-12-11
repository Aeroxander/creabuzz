import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';

import 'evm_signer.dart';

/// Keeps the EVM account key that pays for and unlocks paid posts. The
/// desktop app sends its owner key during device pairing, so the phone
/// unlocks posts bought on the desktop.
class EvmKeyStore {
  EvmKeyStore({FlutterSecureStorage? secure})
    : _secure = secure ?? const FlutterSecureStorage();

  static const _key = 'creabuzz_evm_owner_key';

  final FlutterSecureStorage _secure;

  /// The stored key, or null if this device has none.
  Future<EvmSigner?> load() async {
    final hex = await _secure.read(key: _key);
    if (hex == null || hex.isEmpty) return null;
    try {
      return EvmSigner.fromHex(hex);
    } on FormatException {
      return null;
    }
  }

  /// Stores `privateKeyHex` after checking it is a valid key.
  Future<EvmSigner> save(String privateKeyHex) async {
    final signer = EvmSigner.fromHex(privateKeyHex);
    await _secure.write(
      key: _key,
      value: privateKeyHex.trim().replaceFirst(RegExp('^0x'), ''),
    );
    return signer;
  }

  /// Removes the key.
  Future<void> clear() => _secure.delete(key: _key);
}

final evmKeyStoreProvider = Provider<EvmKeyStore>((ref) => EvmKeyStore());

/// The paid-posts account on this device, or null before pairing sent one.
final evmSignerProvider = FutureProvider<EvmSigner?>(
  (ref) => ref.watch(evmKeyStoreProvider).load(),
);
