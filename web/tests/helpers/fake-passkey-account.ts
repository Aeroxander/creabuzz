import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";

import { kernel033AddressLocal } from "@creaton/core/aa/kernel033-address.ts";
import { hashUserOpV07 } from "@creaton/core/aa/kernel033.ts";
import { decodeExecuteCallData } from "@creaton/core/aa/sponsoredSender.ts";
import { functionSelector } from "@creaton/core/aa/userop-abi.ts";
import type { PackedUserOperation } from "@creaton/core/aa/userop.ts";
import type { Page } from "@playwright/test";

import type { FakePotChain, Reply } from "./fake-pot-chain";

/**
 * A person's passkey account on the stand-in pot network (`fake-pot-chain.ts`), for the web pot specs: the passkey in the
 * browser, the account's contracts on the node, and the hosted bundler and fee service (ZeroDev) in front of it.
 *
 * - The passkey: a real P-256 key held here. The page's `navigator.credentials.get` asks it through a binding and gets an
 *   ES256 assertion over the challenge, in the shape a browser gives (DER signature, `"challenge"` at byte 23 of the
 *   client data). `prompts` counts every time the passkey was asked.
 * - The node: the Kernel factory gives the account's address (by default the one the passkey's key makes, as the real
 *   factory does; `nodeAddress` makes it lie), the account has code, EntryPoint gives its sequence and the operation hash
 *   the real EntryPoint v0.7 gives.
 * - The bundler: sponsors any operation (fixed gas, a stand-in paymaster), and on `eth_sendUserOperation` lands the
 *   operation's calls on the stand-in chain through `chain.take`, from the account, in order: so `chain.sent`,
 *   `refuseSend`, `neverLands` and `onSend` hold for them as for a wallet's calls. The operation landed when every call
 *   did; it is still waiting while any is.
 *
 * It does not check the passkey's signature: the real contracts do (see `stand-in-bundler.ts` for a fork that does), and
 * what is checked here is what the page builds, asks and shows.
 */

const ENTRY_POINT = "0x0000000071727de22e5e9d8baf0edac6f37da032";
const PAYMASTER = `0x${"9a".repeat(20)}`;
const GET_ADDRESS = functionSelector("getAddress(bytes,bytes32)");
const GET_NONCE = functionSelector("getNonce(address,uint192)");
const GET_USER_OP_HASH = functionSelector(
  "getUserOpHash((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes))",
);

/** An operation the bundler took. */
export interface TakenOp {
  hash: string;
  sender: string;
  /** The hashes of its calls on the stand-in chain, in order. */
  calls: string[];
}

export interface FakePasskeyAccount {
  /** The passkey's public details, as web keeps them for a person (`buzz.passkey.account:<pubkey>`). */
  keys: { credentialId: string; publicKey: string };
  /** The account's address: the one the passkey's key makes. */
  account: string;
  /** How many times the passkey was asked. */
  prompts: number;
  /** Every operation the bundler took, in order. */
  ops: TakenOp[];
  /** Every bundler method asked, in order. */
  asked: string[];
  /** The address the node's factory gives for the account (default: `account`). */
  nodeAddress: string | null;
  /** The node does not answer the factory's address, as a node that is down does. */
  factoryDown: boolean;
  /**
   * The next operation is taken (its calls land as usual), but every answer to the send is lost, as when the connection
   * to the bundler times out: the page cannot know whether it went through. Once.
   */
  loseNextSendAnswer: () => void;
}

const b64url = (bytes: Buffer) => bytes.toString("base64url");

/** Unpack the ZeroDev wire operation into the packed form EntryPoint v0.7 hashes. */
function packed(op: Record<string, string | undefined>): PackedUserOperation {
  const word16 = (v: string | undefined) =>
    BigInt(v ?? "0x0")
      .toString(16)
      .padStart(32, "0");
  const body = (v: string | undefined) => (v ?? "0x").replace(/^0x/, "");
  return {
    sender: String(op.sender),
    nonce: String(op.nonce),
    initCode: op.factory
      ? `0x${body(op.factory)}${body(op.factoryData)}`
      : "0x",
    callData: String(op.callData),
    accountGasLimits: `0x${word16(op.verificationGasLimit)}${word16(op.callGasLimit)}`,
    preVerificationGas: String(op.preVerificationGas ?? "0x0"),
    gasFees: `0x${word16(op.maxPriorityFeePerGas)}${word16(op.maxFeePerGas)}`,
    paymasterAndData: op.paymaster
      ? `0x${body(op.paymaster)}${word16(op.paymasterVerificationGasLimit)}${word16(op.paymasterPostOpGasLimit)}${body(op.paymasterData)}`
      : "0x",
    signature: String(op.signature ?? "0x"),
  };
}

/** The packed operation inside `getUserOpHash(PackedUserOperation)` call data. */
function packedFromCall(data: string): PackedUserOperation {
  const args = Buffer.from(data.slice(10), "hex");
  const tuple = args.subarray(
    Number(BigInt(`0x${args.subarray(0, 32).toString("hex")}`)),
  );
  const word = (i: number) => tuple.subarray(i * 32, i * 32 + 32);
  const hexWord = (i: number) => `0x${word(i).toString("hex")}`;
  const dynamic = (i: number) => {
    const at = Number(BigInt(hexWord(i)));
    const size = Number(
      BigInt(`0x${tuple.subarray(at, at + 32).toString("hex")}`),
    );
    return `0x${tuple.subarray(at + 32, at + 32 + size).toString("hex")}`;
  };
  return {
    sender: `0x${word(0).subarray(12).toString("hex")}`,
    nonce: hexWord(1),
    initCode: dynamic(2),
    callData: dynamic(3),
    accountGasLimits: hexWord(4),
    preVerificationGas: hexWord(5),
    gasFees: hexWord(6),
    paymasterAndData: dynamic(7),
    signature: dynamic(8),
  };
}

const word = (n: bigint | number) =>
  `0x${BigInt(n).toString(16).padStart(64, "0")}`;

/**
 * Give the person on `page` a passkey account on `chain` (installed before the page loads). `chainId` is the pot's
 * network: the bundler and the hash use it.
 */
export async function installFakePasskeyAccount(
  page: Page,
  chain: FakePotChain,
  { chainId = 31337 }: { chainId?: number } = {},
): Promise<FakePasskeyAccount> {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  const account = kernel033AddressLocal({
    pubKeyX: BigInt(`0x${x.toString("hex")}`),
    pubKeyY: BigInt(`0x${y.toString("hex")}`),
  });
  let loseAnswer = false;
  const lost = new Set<string>();
  const fake: FakePasskeyAccount = {
    keys: {
      credentialId: b64url(randomBytes(16)),
      publicKey: `04${x.toString("hex")}${y.toString("hex")}`,
    },
    account,
    prompts: 0,
    ops: [],
    asked: [],
    nodeAddress: null,
    factoryDown: false,
    loseNextSendAnswer: () => {
      loseAnswer = true;
    },
  };
  const hashOf = (op: PackedUserOperation) =>
    hashUserOpV07(op, ENTRY_POINT, BigInt(chainId)).toLowerCase();

  // The account's contracts on the node.
  chain.nodeHook = (method, params): Reply | undefined => {
    if (method === "eth_getCode") return { result: "0x6080" };
    if (method !== "eth_call") return undefined;
    const tx = params[0] as { to: string; data: string };
    const data = tx.data.toLowerCase();
    if (data.startsWith(GET_ADDRESS)) {
      if (fake.factoryDown)
        return { error: { code: -32000, message: "header not found" } };
      const said = (fake.nodeAddress ?? account).slice(2);
      return { result: `0x${said.padStart(64, "0")}` };
    }
    if (tx.to.toLowerCase() !== ENTRY_POINT) return undefined;
    if (data.startsWith(GET_NONCE)) {
      const from = `0x${data.slice(10 + 24, 10 + 64)}`;
      return { result: word(fake.ops.filter((o) => o.sender === from).length) };
    }
    if (data.startsWith(GET_USER_OP_HASH))
      return { result: hashOf(packedFromCall(data)) };
    return undefined;
  };

  // The bundler and fee service.
  const receipt = (op: TakenOp) => {
    const statuses = op.calls.map((h) => chain.statusOf(h));
    if (statuses.some((s) => s === null || s === undefined)) return null;
    return {
      userOpHash: op.hash,
      sender: op.sender,
      nonce: "0x0",
      actualGasCost: "0x0",
      actualGasUsed: "0x1",
      paymaster: PAYMASTER,
      success: statuses.every((s) => s === "0x1"),
      logs: [],
      receipt: {
        transactionHash: op.calls.at(-1) ?? word(0),
        blockNumber: "0x3e8",
        status: "0x1",
        logs: [],
      },
    };
  };
  await page.route(/rpc\.zerodev\.app/, async (route) => {
    const request = JSON.parse(route.request().postData() ?? "{}") as {
      id?: number;
      method: string;
      params: unknown[];
    };
    fake.asked.push(request.method);
    const answer = (result: unknown) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ jsonrpc: "2.0", id: request.id ?? 1, result }),
      });
    switch (request.method) {
      case "zd_sponsorUserOperation":
        return answer({
          preVerificationGas: "0x30d40",
          verificationGasLimit: "0x2dc6c0",
          callGasLimit: "0x989680",
          paymaster: PAYMASTER,
          paymasterVerificationGasLimit: "0x186a0",
          paymasterPostOpGasLimit: "0x0",
          paymasterData: "0x",
        });
      case "eth_sendUserOperation": {
        const op = request.params[0] as Record<string, string>;
        const hash = hashOf(packed(op));
        if (!fake.ops.some((o) => o.hash === hash)) {
          const sender = String(op.sender).toLowerCase();
          const calls = decodeExecuteCallData(op.callData).map((call) =>
            chain.take({
              from: sender,
              to: call.to.toLowerCase(),
              data: call.data,
              value: String(call.value ?? "0x0"),
              chainId: `0x${chainId.toString(16)}`,
            }),
          );
          fake.ops.push({ hash, sender, calls });
          if (loseAnswer) {
            loseAnswer = false;
            lost.add(hash);
          }
        }
        // The answer never comes back: every try at sending it times out at the gateway.
        if (lost.has(hash)) return route.fulfill({ status: 504, body: "" });
        return answer(hash);
      }
      case "eth_getUserOperationReceipt": {
        const op = fake.ops.find(
          (o) => o.hash === String(request.params[0]).toLowerCase(),
        );
        return answer(op ? receipt(op) : null);
      }
      case "eth_getUserOperationByHash": {
        const op = fake.ops.find(
          (o) => o.hash === String(request.params[0]).toLowerCase(),
        );
        return answer(op ? { userOpHash: op.hash, sender: op.sender } : null);
      }
      default:
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: request.id ?? 1,
            error: { code: -32601, message: `not served: ${request.method}` },
          }),
        });
    }
  });

  // The passkey: asked through a binding, so every prompt is counted here and signed with the key held here.
  await page.exposeFunction(
    "__fakePasskeyGet",
    (challenge: string, credentialId: string, origin: string) => {
      fake.prompts += 1;
      if (credentialId !== fake.keys.credentialId) return null;
      const clientData = Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge,
          origin,
          crossOrigin: false,
        }),
      );
      const authenticatorData = Buffer.concat([
        createHash("sha256").update("localhost").digest(),
        Buffer.from([0x05, 0, 0, 0, 1]),
      ]);
      const signature = sign(
        "sha256",
        Buffer.concat([
          authenticatorData,
          createHash("sha256").update(clientData).digest(),
        ]),
        privateKey,
      );
      return {
        clientDataJSON: clientData.toString("base64"),
        authenticatorData: authenticatorData.toString("base64"),
        signature: signature.toString("base64"),
      };
    },
  );
  await page.addInitScript(() => {
    const bytes = (b64: string) =>
      Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    const url64 = (buffer: ArrayBuffer) =>
      btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    const ask = (
      window as unknown as {
        __fakePasskeyGet: (
          challenge: string,
          credentialId: string,
          origin: string,
        ) => Promise<{
          clientDataJSON: string;
          authenticatorData: string;
          signature: string;
        } | null>;
      }
    ).__fakePasskeyGet;
    navigator.credentials.get = async (options) => {
      const key = options?.publicKey;
      const id = key?.allowCredentials?.[0]?.id;
      if (!key || !id) throw new DOMException("no passkey", "NotAllowedError");
      const answer = await ask(
        url64(key.challenge as ArrayBuffer),
        url64(id as ArrayBuffer),
        location.origin,
      );
      if (!answer)
        throw new DOMException("not this passkey", "NotAllowedError");
      return {
        type: "public-key",
        id: url64(id as ArrayBuffer),
        rawId: id,
        response: {
          clientDataJSON: bytes(answer.clientDataJSON),
          authenticatorData: bytes(answer.authenticatorData),
          signature: bytes(answer.signature),
          userHandle: null,
        },
        getClientExtensionResults: () => ({}),
      } as unknown as Credential;
    };
  });
  return fake;
}
