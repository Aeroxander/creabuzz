// The sending part of the passkey account moved to `@creaton/core/aa/passkey-money-wallet.ts` so the web app and this app
// share one copy; this shim keeps the old imports compiling.
export * from "@creaton/core/aa/passkey-money-wallet.ts";
