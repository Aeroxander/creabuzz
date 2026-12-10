// Signs for the Foundry tests, through vm.ffi, with the shared core code (packages/creaton-core/src/pq): the contract
// tests and the browser code are tested against each other. Test seeds only; this is not a key tool.
//
//   node sign.mjs keys <seed> ...                      -> abi.encode(bytes[] publicKeys, bytes[] expandedKeys)
//   node sign.mjs sign <seed> <role|-> <kind> <chainId> <account> <epoch> <nonce> [key=value ...]
//                                                     -> the 3,309-byte signature as hex
//   node sign.mjs message <kind> <chainId> <account> <epoch> <nonce> [key=value ...]
//                                                     -> the bytes that would be signed, as hex
//
// `role` names the signing context (owner, operator, recovery); `-` means the kind's own role. A wrong role is a way for a
// test to sign with another context. `key=value` are the message's values: deadline, grantId, token, to, amount,
// operatorKeyHash, recipients (comma separated), maxPerPayment, totalAllowance, validAfter, validUntil,
// newOperatorKeyHash, newOwnerKeyHash, newRecoveryKeyHash. Output goes to stdout with no newline, as forge's ffi reads it.
import { encodeParameters } from "../../../../packages/creaton-core/src/launchpad/evmAbi.ts";
import {
  expandKey,
  fromHex,
  hex,
  publicKeyOf,
  sign,
} from "../../../../packages/creaton-core/src/pq/mldsa.ts";
import {
  CTX,
  contextFor,
  message,
} from "../../../../packages/creaton-core/src/pq/protocol.ts";

const [command, ...args] = process.argv.slice(2);

function values(pairs) {
  const out = {};
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    const key = pair.slice(0, at);
    const value = pair.slice(at + 1);
    out[key] = key === "recipients" ? value.split(",") : value;
  }
  for (const key of ["validAfter", "validUntil", "deadline"])
    if (key in out) out[key] = Number(out[key]);
  return out;
}

function build(kind, chainId, account, epoch, nonce, pairs) {
  return message(
    { chainId: BigInt(chainId), account, epoch: Number(epoch) },
    kind,
    BigInt(nonce),
    values(pairs),
  );
}

if (command === "keys") {
  const pks = args.map((seed) => publicKeyOf(fromHex(seed)));
  const out = encodeParameters(
    [{ array: "bytes" }, { array: "bytes" }],
    [pks.map(hex), pks.map((pk) => hex(expandKey(pk)))],
  );
  process.stdout.write(out);
} else if (command === "sign") {
  const [seed, role, kind, chainId, account, epoch, nonce, ...pairs] = args;
  const ctx = role === "-" ? contextFor(kind) : CTX[role];
  if (!ctx) throw new Error(`no such role: ${role}`);
  const bytes = build(kind, chainId, account, epoch, nonce, pairs);
  process.stdout.write(hex(sign(fromHex(seed), bytes, ctx)));
} else if (command === "message") {
  const [kind, chainId, account, epoch, nonce, ...pairs] = args;
  process.stdout.write(hex(build(kind, chainId, account, epoch, nonce, pairs)));
} else {
  throw new Error("usage: sign.mjs keys|sign|message ...");
}
