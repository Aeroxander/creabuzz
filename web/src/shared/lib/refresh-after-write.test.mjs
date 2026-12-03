import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { refreshAfterWrite } from "./refresh-after-write.ts";

/**
 * A store the reads see, a write that lands while the first read is still under way, and a read that is slow to
 * answer, as Home's first load is when the server paces its reads.
 */
function slowStore() {
  const rows = ["older post"];
  const reads = [];
  const read = () => {
    const seen = [...rows];
    let answer;
    const done = new Promise((resolve) => {
      answer = () => resolve(seen);
    });
    reads.push(answer);
    return done;
  };
  return { rows, reads, read };
}

test("a write during a first load is shown: the refresh does not join the read that started before it", async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const store = slowStore();
  const observer = new QueryObserver(queryClient, {
    queryKey: ["social", "timeline"],
    queryFn: store.read,
  });
  const unsubscribe = observer.subscribe(() => {});
  assert.equal(store.reads.length, 1, "the first load is under way");

  store.rows.unshift("my new post");
  const refreshed = refreshAfterWrite(queryClient, [["social"]]);
  // The first read answers what it saw before the write.
  store.reads[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(store.reads.length, 2, "the refresh read again");
  store.reads[1]();
  await refreshed;
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(observer.getCurrentResult().data, [
    "my new post",
    "older post",
  ]);
  unsubscribe();
  queryClient.clear();
});

test("a write after the first load reads again too", async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const store = slowStore();
  const observer = new QueryObserver(queryClient, {
    queryKey: ["social", "timeline"],
    queryFn: store.read,
  });
  const unsubscribe = observer.subscribe(() => {});
  store.reads[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(observer.getCurrentResult().data, ["older post"]);

  store.rows.unshift("my new post");
  const refreshed = refreshAfterWrite(queryClient, [["social"]]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  store.reads[1]();
  await refreshed;
  assert.deepEqual(observer.getCurrentResult().data, [
    "my new post",
    "older post",
  ]);
  unsubscribe();
  queryClient.clear();
});
