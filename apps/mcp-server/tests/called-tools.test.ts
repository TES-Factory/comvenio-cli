import { expect, test } from "bun:test";

import { calledTools } from "../src/http/context.ts";

test("names the called tools only when the request holds nothing but tools/call", () => {
  const call = (name: string) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } });
  expect(calledTools(call("cv_turnier_12_play"))).toEqual(["cv_turnier_12_play"]);
  expect(calledTools([call("a"), call("cv_fn_x")])).toEqual(["a", "cv_fn_x"]);
  expect(calledTools({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })).toBeNull();
  expect(calledTools([call("a"), { jsonrpc: "2.0", id: 2, method: "tools/list" }])).toBeNull();
  expect(calledTools({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} })).toBeNull();
  expect(calledTools(null)).toBeNull();
});
