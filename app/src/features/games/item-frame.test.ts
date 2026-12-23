import { describe, expect, it } from "vitest";
import { withItemFrameSettings } from "./item-frame";

const PACKAGE =
  "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
const STORE = "0x1111111111111111111111111111111111111111";
const ENV = {
  VITE_CREATON_ITEM_STORE: STORE,
  VITE_CREATON_ITEM_RPC_URL: "https://rpc.example",
};

describe("item frame settings", () => {
  it("adds store, RPC and package only when the build has them", () => {
    const url = withItemFrameSettings(
      "https://game.example/index.html?x=1",
      PACKAGE,
      ENV,
    );
    const params = new URL(url).searchParams;
    expect(params.get("x")).toBe("1");
    expect(params.get("creatonItemStore")).toBe(STORE);
    expect(params.get("creatonItemRpc")).toBe("https://rpc.example");
    expect(params.get("creatonItemPackage")).toBe(PACKAGE);
  });

  it("leaves the URL alone without a store, RPC or valid package", () => {
    expect(withItemFrameSettings("https://game.example/", PACKAGE, {})).toBe(
      "https://game.example/",
    );
    expect(
      withItemFrameSettings("https://game.example/", PACKAGE, {
        ...ENV,
        VITE_CREATON_ITEM_RPC_URL: "not a url",
      }),
    ).toBe("https://game.example/");
    expect(withItemFrameSettings("https://game.example/", undefined, ENV)).toBe(
      "https://game.example/",
    );
    expect(withItemFrameSettings("https://game.example/", "short", ENV)).toBe(
      "https://game.example/",
    );
    expect(
      withItemFrameSettings("https://game.example/", PACKAGE, {
        ...ENV,
        VITE_CREATON_ITEM_STORE: "nope",
      }),
    ).toBe("https://game.example/");
  });

  it("never hands the app's keyed RPC URL to a game frame", () => {
    expect(
      withItemFrameSettings("https://game.example/", PACKAGE, {
        VITE_CREATON_ITEM_STORE: STORE,
        VITE_CREATON_RPC_URL: "https://keyed-rpc.example/v2/secret",
      }),
    ).toBe("https://game.example/");
  });
});
