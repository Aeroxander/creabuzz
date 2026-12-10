// Copied from GRIFT's pq-accounts (github.com/keycho/grift-pq-accounts, src/model.js at the commit named in
// contracts/pq/THIRD-PARTY.md), used here only as a test reference for pay-rules.test.mjs. The lines of this licence
// header are the only change: everything after the line "// ---- end of header ----" is GRIFT's file, byte for byte.
// Unaudited, test networks only.
//
// MIT License
// Copyright (c) 2026 GRIFT contributors
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and
// this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS
// PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS
// BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
// (the full licence text is in contracts/pq/licenses/GRIFT-LICENSE)
// ---- end of header ----
// PQ ACCOUNTS: the account's rules as a pure function (docs/SPEC.md), written from the specification and
// independent of the Solidity. Used by the standalone verifier to replay an account's history, and by the tests to check
// the contract against a second statement of the same rules (a third, a Lean model, is not part of this package).
//
//   state.registered is the set of key hashes the key registry holds (register() adds one); a key hash is enrolled only if
//   it is there. Every signed call carries a deadline (args.deadline) and is refused after it.
//   apply(state, now, fn, args, key, sigOk) -> null if the call is accepted (state is updated), else the error's name
//     key     the key hash of the public key the caller presented (null for the two finalize calls)
//     sigOk   (kind, nonce, values) => boolean: does the presented signature verify, under the role's context, over the
//             message of that kind, nonce and values? The model decides WHICH message; the caller checks the signature.
export const MAX_RECIPIENTS = 16;
export const MIN_RECOVERY_DELAY = 60;
export const MAX_RECOVERY_DELAY = 90 * 86400;
const ZERO = '0x' + '0'.repeat(64);
const lc = (a) => String(a).toLowerCase();

export function create({ account, ownerKeyHash, recoveryKeyHash, recoveryDelay, registered = [] }) {
  const reg = new Set(registered);
  if (ownerKeyHash === ZERO || recoveryKeyHash === ZERO || ownerKeyHash === recoveryKeyHash) return null;
  if (recoveryDelay < MIN_RECOVERY_DELAY || recoveryDelay > MAX_RECOVERY_DELAY) return null;
  if (!reg.has(ownerKeyHash) || !reg.has(recoveryKeyHash)) return null;
  return { registered: reg, account: lc(account), epoch: 0, recoveryDelay: Number(recoveryDelay), ownerKeyHash, recoveryKeyHash, ownerNonce: 0n, recoveryNonce: 0n, pendingRecovery: null, pendingRecoveryKey: null, grants: new Map(), paid: [], withdrawn: [] };
}

/// The registry recorded a key hash (not a call of the account; it changes nothing else).
export function register(s, keyHash) { if (keyHash !== ZERO) s.registered.add(keyHash); }

export function apply(s, now, fn, a, key, sigOk) {
  const dl = { deadline: a.deadline };
  const owner = (kind, values) => (now > a.deadline ? 'Expired' : key !== s.ownerKeyHash ? 'WrongKey' : sigOk(kind, s.ownerNonce, { ...values, ...dl }) ? null : 'BadSignature');
  const recovery = (kind, values) => (now > a.deadline ? 'Expired' : key !== s.recoveryKeyHash ? 'WrongKey' : sigOk(kind, s.recoveryNonce, { ...values, ...dl }) ? null : 'BadSignature');
  const unregistered = (...hashes) => hashes.some((h) => !s.registered.has(h));
  let e;
  switch (fn) {
    case 'pay': {
      const g = s.grants.get(a.grantId);
      if (!g || g.revoked || g.epoch !== s.epoch) return 'GrantNotLive';
      if (now < g.validAfter || now > g.validUntil) return 'GrantNotLive';
      if (now > a.deadline) return 'Expired';
      if (!g.recipients.includes(lc(a.to))) return 'NotRecipient';
      if (a.amount === 0n || a.amount > g.maxPerPayment) return 'OverPaymentLimit';
      if (a.amount > g.totalAllowance - g.spent) return 'OverAllowance';
      if (key !== g.operatorKeyHash) return 'WrongKey';
      if (!sigOk('pay', g.nonce, { grantId: a.grantId, token: g.token, to: a.to, amount: a.amount, deadline: a.deadline })) return 'BadSignature';
      s.paid.push({ grantId: a.grantId, token: g.token, to: lc(a.to), amount: a.amount, nonce: g.nonce });
      g.spent += a.amount; g.nonce += 1n;
      return null;
    }
    case 'grant': {
      const p = a;
      if (p.grantId === ZERO || s.grants.has(p.grantId)) return 'GrantExists';
      const r = p.recipients.map(lc);
      if (p.operatorKeyHash === ZERO || p.operatorKeyHash === s.ownerKeyHash || p.operatorKeyHash === s.recoveryKeyHash) return 'BadGrant';
      if (/^0x0{40}$/.test(lc(p.token)) || lc(p.token) === s.account || r.length === 0 || r.length > MAX_RECIPIENTS) return 'BadGrant';
      if (p.maxPerPayment === 0n || p.maxPerPayment > p.totalAllowance || p.validUntil < p.validAfter) return 'BadGrant';
      if (unregistered(p.operatorKeyHash)) return 'KeyNotRegistered';
      if ((e = owner('grant', p))) return e;
      if (r.some((x, i) => /^0x0{40}$/.test(x) || x === s.account || r.indexOf(x) !== i)) return 'BadGrant';
      s.ownerNonce += 1n;
      s.grants.set(p.grantId, { operatorKeyHash: p.operatorKeyHash, token: lc(p.token), recipients: r, maxPerPayment: p.maxPerPayment, totalAllowance: p.totalAllowance, spent: 0n, nonce: 0n, epoch: s.epoch, revoked: false, validAfter: Number(p.validAfter), validUntil: Number(p.validUntil) });
      return null;
    }
    case 'revoke': {
      const g = s.grants.get(a.grantId);
      if (!g || g.revoked) return 'GrantNotLive';
      if ((e = owner('revoke', a))) return e;
      s.ownerNonce += 1n; g.revoked = true; return null;
    }
    case 'revokeAll':
      if ((e = owner('revokeAll', {}))) return e;
      s.ownerNonce += 1n; s.epoch += 1; return null;
    case 'rekeyGrant': {
      const g = s.grants.get(a.grantId);
      if (!g || g.revoked || g.epoch !== s.epoch) return 'GrantNotLive';
      const n = a.newOperatorKeyHash;
      if (n === ZERO || n === g.operatorKeyHash || n === s.ownerKeyHash || n === s.recoveryKeyHash) return 'BadGrant';
      if (unregistered(n)) return 'KeyNotRegistered';
      if ((e = owner('rekeyGrant', a))) return e;
      s.ownerNonce += 1n; g.operatorKeyHash = n; return null;
    }
    case 'rotateOwner': {
      const n = a.newOwnerKeyHash;
      if (n === ZERO || n === s.ownerKeyHash || n === s.recoveryKeyHash || (s.pendingRecoveryKey && n === s.pendingRecoveryKey.newRecoveryKeyHash)) return 'BadConfig';
      if (unregistered(n)) return 'KeyNotRegistered';
      if ((e = owner('rotateOwner', a))) return e;
      s.ownerNonce += 1n; s.ownerKeyHash = n; return null;
    }
    case 'withdraw':
      if (/^0x0{40}$/.test(lc(a.to)) || lc(a.to) === s.account || a.amount === 0n) return 'BadConfig';
      if ((e = owner('withdraw', a))) return e;
      s.ownerNonce += 1n; s.withdrawn.push({ token: lc(a.token), to: lc(a.to), amount: a.amount }); return null;
    case 'cancelRecovery':
      if (!s.pendingRecovery) return 'NothingPending';
      if ((e = owner('cancelRecovery', {}))) return e;
      s.ownerNonce += 1n; s.pendingRecovery = null; return null;
    case 'scheduleRecoveryKey': {
      const n = a.newRecoveryKeyHash;
      if (n === ZERO || n === s.ownerKeyHash || n === s.recoveryKeyHash) return 'BadConfig';
      if (unregistered(n)) return 'KeyNotRegistered';
      if ((e = owner('scheduleRecoveryKey', a))) return e;
      s.ownerNonce += 1n; s.pendingRecoveryKey = { newRecoveryKeyHash: n, readyAt: now + s.recoveryDelay }; return null;
    }
    case 'finalizeRecoveryKey':
      if (!s.pendingRecoveryKey) return 'NothingPending';
      if (now < s.pendingRecoveryKey.readyAt) return 'TooEarly';
      if (s.pendingRecoveryKey.newRecoveryKeyHash === s.ownerKeyHash) return 'BadConfig';
      s.recoveryKeyHash = s.pendingRecoveryKey.newRecoveryKeyHash; s.pendingRecoveryKey = null; s.pendingRecovery = null; return null;
    case 'initiateRecovery':
      if (s.pendingRecovery) return 'RecoveryPending';
      if (a.newOwnerKeyHash === ZERO || a.newRecoveryKeyHash === ZERO || a.newOwnerKeyHash === a.newRecoveryKeyHash) return 'BadConfig';
      if (unregistered(a.newOwnerKeyHash, a.newRecoveryKeyHash)) return 'KeyNotRegistered';
      if ((e = recovery('initiateRecovery', a))) return e;
      s.recoveryNonce += 1n; s.pendingRecovery = { newOwnerKeyHash: a.newOwnerKeyHash, newRecoveryKeyHash: a.newRecoveryKeyHash, readyAt: now + s.recoveryDelay }; return null;
    case 'finalizeRecovery':
      if (!s.pendingRecovery) return 'NothingPending';
      if (now < s.pendingRecovery.readyAt) return 'TooEarly';
      if (s.pendingRecoveryKey && now >= s.pendingRecoveryKey.readyAt) return 'RecoveryKeyChangeDue';
      s.ownerKeyHash = s.pendingRecovery.newOwnerKeyHash; s.recoveryKeyHash = s.pendingRecovery.newRecoveryKeyHash; s.epoch += 1; s.pendingRecovery = null; s.pendingRecoveryKey = null; return null;
    default:
      return 'UnknownFunction';
  }
}

/// The decoded arguments of a contract call, as apply() takes them.
export function argsOf(fn, args) {
  const n = (x) => Number(x);
  switch (fn) {
    case 'pay': return { values: { grantId: args[0], to: args[1], amount: args[2], deadline: n(args[3]) }, key: args[4], signature: args[5] };
    case 'grant': { const p = args[0]; return { values: { grantId: p.grantId, operatorKeyHash: p.operatorKeyHash, token: p.token, recipients: [...p.recipients], maxPerPayment: p.maxPerPayment, totalAllowance: p.totalAllowance, validAfter: n(p.validAfter), validUntil: n(p.validUntil), deadline: n(args[1]) }, key: args[2], signature: args[3] }; }
    case 'revoke': return { values: { grantId: args[0], deadline: n(args[1]) }, key: args[2], signature: args[3] };
    case 'revokeAll': case 'cancelRecovery': return { values: { deadline: n(args[0]) }, key: args[1], signature: args[2] };
    case 'rekeyGrant': return { values: { grantId: args[0], newOperatorKeyHash: args[1], deadline: n(args[2]) }, key: args[3], signature: args[4] };
    case 'rotateOwner': return { values: { newOwnerKeyHash: args[0], deadline: n(args[1]) }, key: args[2], signature: args[3] };
    case 'withdraw': return { values: { token: args[0], to: args[1], amount: args[2], deadline: n(args[3]) }, key: args[4], signature: args[5] };
    case 'scheduleRecoveryKey': return { values: { newRecoveryKeyHash: args[0], deadline: n(args[1]) }, key: args[2], signature: args[3] };
    case 'initiateRecovery': return { values: { newOwnerKeyHash: args[0], newRecoveryKeyHash: args[1], deadline: n(args[2]) }, key: args[3], signature: args[4] };
    case 'finalizeRecovery': case 'finalizeRecoveryKey': return { values: {}, key: null, signature: null };
    default: return null;
  }
}
