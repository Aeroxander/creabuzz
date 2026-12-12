// A stand-in for a node's `eth_call` against `AccessSales`: it decodes each call with the generated ABI, records it, and
// answers from a table of function name to values (or to a function of the decoded arguments). It holds no contract logic:
// a test says what the chain answers and checks what was asked, by name and by decoded argument, so a wrong argument order
// or a wrong function shows up here and a wrong answer is the test's to write.
import { encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, decodeCall, functionOf } from "../pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";

/**
 * @param {Record<string, unknown[] | ((...args: unknown[]) => unknown[])>} answers function name -> values to return
 * @returns {{read: (to: string, data: string) => Promise<string>, seen: {to: string, name: string, args: unknown[]}[]}}
 */
export function salesNode(answers) {
  const seen = [];
  const read = async (to, data) => {
    const call = decodeCall(ACCESS_SALES_ABI, data);
    if (!call) throw new Error("reverted: unknown call");
    seen.push({ to: to.toLowerCase(), name: call.name, args: call.args });
    const answer = answers[call.name];
    if (answer === undefined)
      throw new Error(`reverted: no answer for ${call.name}`);
    const values = typeof answer === "function" ? answer(...call.args) : answer;
    const fn = functionOf(ACCESS_SALES_ABI, call.name, call.args.length);
    return encodeParameters((fn.outputs ?? []).map(abiTypeOf), values);
  };
  return { read, seen };
}
